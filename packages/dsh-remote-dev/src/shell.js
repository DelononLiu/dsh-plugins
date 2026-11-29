/**
 * Persistent shell pool, one shell per (agent, device).
 *
 * A remote shell is the only honest way to give a session a real `cd`/`export`
 * experience; a one-shot command cannot. Each shell is a `bash -l -s` on the far
 * side driven over a transport channel with the framed protocol in ./frame.js:
 * commands are serialized, output boundaries are exact, and stderr travels on
 * its own stream.
 *
 * The channel comes from a transport (`openShell`) so the same pool serves the
 * ssh2 connection, an `ssh … bash -l -s` child process, or a fake in tests.
 *
 * Failure policy: a shell that exits, times out or cannot open is torn down;
 * the current call reports what it saw and the next call starts a fresh shell
 * with `shellRestarted: true`, so the model learns that earlier `cd`/exports are
 * gone instead of silently running in the wrong directory.
 *
 * @module dsh-remote-dev/shell
 */
import { spawn as spawnProcess } from 'node:child_process'
import { buildFrame, createFrameParser } from './frame.js'
import { quote } from './ssh.js'
import { buildDeviceShellArgv } from './exec.js'

/** Default per-call deadline (ms). */
export const DEFAULT_TIMEOUT_MS = 120_000

/** Maximum bytes of unframed stdout retained while waiting for a frame end. */
const WATCH_BYTES = 4 * 1024 * 1024

/**
 * Compose one frame body: an explicit `cd` prologue (so a failed cd stops the
 * command from running in the wrong directory) then the model's command.
 *
 * @param {{command?: string, workdir?: string}} request
 * @returns {string}
 */
export function composeCommand(request) {
  const body = request?.command === undefined || request?.command === null ? '' : String(request.command)
  const workdir = typeof request?.workdir === 'string' ? request.workdir : ''
  if (workdir === '') return body
  const prologue = 'cd -- ' + quote(workdir) + ' || return $?'
  return body.trim() === '' ? prologue : prologue + '\n' + body
}

/**
 * Create one device's shell pool.
 *
 * @param {{
 *   spawn?: Function,
 *   openShell?: (device: object) => Promise<object>,
 *   logger?: object,
 * }} [options]
 */
export function createShellPool(options = {}) {
  const spawn = options.spawn ?? spawnProcess
  const openShell = options.openShell
  const logger = options.logger
  /** @type {Map<string, object>} */
  const shells = new Map()

  const shellFor = (agentId, device) => {
    const key = String(agentId) + '\u0000' + device.id
    let shell = shells.get(key)
    if (shell === undefined) {
      shell = createShell({ spawn, openShell, logger, agentId, device })
      shells.set(key, shell)
    } else {
      shell.useDevice(device)
    }
    return shell
  }

  return {
    /**
     * Run one command in the agent's persistent shell for one device.
     *
     * @param {string} agentId - owning session/agent identity.
     * @param {object} device - normalized device profile.
     * @param {{command: string, workdir?: string, timeoutMs?: number, signal?: AbortSignal}} request
     * @returns {Promise<object>}
     */
    run(agentId, device, request) {
      if (typeof agentId !== 'string' || agentId === '') {
        return Promise.resolve({
          stdout: '', stderr: 'the rd tools need an owning agent session', exitCode: -1, failed: true,
        })
      }
      return shellFor(agentId, device).run(request)
    },
    has(agentId, device) {
      return shells.has(String(agentId) + '\u0000' + device.id)
    },
    disposeAgent(agentId) {
      const prefix = String(agentId) + '\u0000'
      for (const [key, shell] of shells) {
        if (!key.startsWith(prefix)) continue
        shell.dispose('agent disposed')
        shells.delete(key)
      }
    },
    disposeAll() {
      for (const shell of shells.values()) shell.dispose('plugin unloading')
      shells.clear()
    },
  }
}

/**
 * One persistent shell channel.
 *
 * @param {{spawn: Function, openShell?: Function, logger?: object, agentId: string, device: object}} options
 */
function createShell({ spawn, openShell, logger, agentId, device }) {
  let current = device
  let fingerprint = deviceKey(device)
  let channel = null
  let parser = null
  let pending = null
  let chain = Promise.resolve()
  let started = false
  let exitedLast = false
  let opening = null
  /** Incremented on every stderr chunk so a settle can wait for that pipe. */
  let stderrSeen = 0

  function useDevice(next) {
    const nextKey = deviceKey(next)
    if (nextKey === fingerprint) return
    // Connection facts changed under the same device id: start fresh rather than
    // running the next command against a host the caller no longer selected.
    fingerprint = nextKey
    current = next
    stop('device configuration changed')
  }

  function closeChannel() {
    if (channel === null) return
    try {
      channel.close()
    } catch {
      // already gone
    }
    channel = null
  }

  function stop(reason) {
    if (pending !== null) {
      const waiter = pending
      pending = null
      finish(waiter, {
        stdout: '',
        stderr: reason,
        exitCode: -1,
        failed: true,
        shellRestarted: false,
      })
    }
    closeChannel()
    parser = null
    exitedLast = true
    log('debug', 'remote-dev shell stopped: ' + reason)
  }

  function finish(waiter, result) {
    if (waiter.timer !== null) clearTimeout(waiter.timer)
    try {
      waiter.cleanup?.()
    } catch {
      // ignore
    }
    waiter.resolve(result)
  }

  function onStdout(chunk) {
    if (parser === null) return
    const result = parser.feed(String(chunk))
    if (!result.matched || pending === null) return
    // stderr and stdout are separate streams: the shell may have written its
    // stderr before the frame ended, but the transport can deliver that chunk
    // after the stdout match. Settle once stderr has been quiet for a moment, so
    // the call returns the command's full stderr instead of racing it.
    const waiter = pending
    pending = null
    const quietFrom = Date.now()
    let seen = stderrSeen
    let lastChange = quietFrom
    const waitStderr = () => {
      if (stderrSeen !== seen) {
        seen = stderrSeen
        lastChange = Date.now()
      }
      const quiet = Date.now() - lastChange
      // Settle after a short quiet window. The ceiling only matters when stderr
      // keeps arriving; a slow first chunk (loaded machine, login shell) must
      // still be caught, so the cap is generous rather than 200 ms.
      if (quiet < 15 && Date.now() - quietFrom < 1500) {
        setTimeout(waitStderr, 5)
        return
      }
      finish(waiter, {
        stdout: result.stdout ?? '',
        stderr: parser?.partial?.()?.stderr ?? result.stderr ?? '',
        exitCode: typeof result.exitCode === 'number' ? result.exitCode : -1,
        timedOut: false,
        aborted: false,
        shellRestarted: waiter.restarted,
        lostHead: parser?.lostHead?.() === true,
      })
    }
    setTimeout(waitStderr, 5)
  }

  function onStderr(chunk) {
    stderrSeen += 1
    if (parser === null) return
    parser.feed(String(chunk), 'stderr')
  }

  function fail(error) {
    if (pending === null) {
      teardown()
      return
    }
    const waiter = pending
    pending = null
    finish(waiter, {
      stdout: partialStdout(),
      stderr: (error instanceof Error ? error.message : String(error)),
      exitCode: -1,
      timedOut: false,
      aborted: false,
      shellRestarted: waiter.restarted,
      failed: true,
    })
    teardown()
  }

  function partialStdout() {
    try {
      return parser?.partial?.()?.stdout ?? ''
    } catch {
      return ''
    }
  }

  function teardown() {
    parser = null
    closeChannel()
    exitedLast = true
  }

  /**
   * Open the shell through the transport (or a raw spawn for tests).
   *
   * @returns {Promise<object>} channel
   */
  function openChannel() {
    if (opening !== null) return opening
    opening = (async () => {
      const next = typeof openShell === 'function'
        ? await openShell(current)
        : await spawnChannel()
      channel = next
      next.onData(onStdout)
      next.onStderr?.(onStderr)
      next.onExit((code, signal) => {
        if (pending === null) {
          teardown()
          return
        }
        fail(new Error('the remote shell exited (code ' + String(code)
          + (signal !== null && signal !== undefined ? ', signal ' + String(signal) : '')
          + '); the next call starts a fresh shell'))
      })
      return next
    })().finally(() => {
      opening = null
    })
    return opening
  }

  /**
   * Fallback channel over a local child process (kept for the WSL protocol and
   * for tests that inject a spawn function).
   *
   * @returns {object}
   */
  function spawnChannel() {
    const argv = buildDeviceShellArgv(current)
    let proc
    try {
      proc = spawn(argv[0], argv.slice(1), {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
    } catch (error) {
      throw new Error('cannot start ' + argv[0] + ': ' + messageOf(error))
    }
    if (proc === undefined || proc === null) {
      throw new Error('the process seam returned no handle for ' + argv[0])
    }
    proc.stdin?.on('error', () => {})
    return {
      write: (payload) => {
        proc.stdin?.write(payload)
      },
      onData: (listener) => proc.stdout?.on('data', (chunk) => listener(String(chunk))),
      onStderr: (listener) => proc.stderr?.on('data', (chunk) => listener(String(chunk))),
      onExit: (listener) => proc.on('close', (code, signal) => listener(code, signal)),
      close: () => {
        try {
          proc.kill()
        } catch {
          // already gone
        }
      },
    }
  }

  function run(request) {
    const task = chain.then(() => execute(request))
    chain = task.then(() => undefined, () => undefined)
    return task
  }

  async function execute(request) {
    let restarted = false
    if (channel === null) {
      if (started && exitedLast) restarted = true
      try {
        await openChannel()
      } catch (error) {
        return {
          stdout: '',
          stderr: messageOf(error),
          exitCode: -1,
          failed: true,
          shellRestarted: restarted,
        }
      }
      started = true
      exitedLast = false
    } else if (parser === null) {
      restarted = started
    }

    return new Promise((resolve) => {
      parser = createFrameParser({ watchBytes: WATCH_BYTES })
      const timeoutMs = Number.isSafeInteger(request?.timeoutMs) && request.timeoutMs !== undefined
        ? Math.max(1_000, request.timeoutMs)
        : DEFAULT_TIMEOUT_MS
      const timer = setTimeout(() => {
        const waiter = pending
        pending = null
        const partial = partialStdout()
        const stderr = 'command timed out after ' + String(timeoutMs) + 'ms; the shell was killed'
        stop('timeout')
        if (waiter !== null) {
          finish(waiter, {
            stdout: partial,
            stderr,
            exitCode: 124,
            timedOut: true,
            aborted: false,
            shellRestarted: false,
          })
        }
      }, timeoutMs)

      const abort = () => {
        const waiter = pending
        pending = null
        const partial = partialStdout()
        stop('aborted')
        if (waiter !== null) {
          finish(waiter, {
            stdout: partial,
            stderr: '',
            exitCode: -1,
            timedOut: false,
            aborted: true,
            shellRestarted: false,
          })
        }
      }
      if (request?.signal !== undefined && request.signal !== null) {
        if (request.signal.aborted === true) {
          clearTimeout(timer)
          resolve({ stdout: '', stderr: '', exitCode: -1, aborted: true, shellRestarted: false })
          return
        }
        try {
          request.signal.addEventListener('abort', abort, { once: true })
        } catch {
          // an unusable signal is ignored
        }
      }

      pending = { resolve, timer, restarted, cleanup: () => {
        try {
          request?.signal?.removeEventListener?.('abort', abort)
        } catch {
          // ignore
        }
      } }

      const { payload } = buildFrame(composeCommand(request))
      try {
        channel?.write(payload)
      } catch (error) {
        fail(new Error('cannot write to the remote shell: ' + messageOf(error)))
      }
    })
  }

  function dispose(reason) {
    stop(reason ?? 'disposed')
  }

  function log(level, text) {
    try {
      logger?.[level]?.(text)
    } catch {
      // logging only
    }
  }

  return { run, dispose, useDevice }
}

/**
 * Connection facts that decide whether the current shell still matches.
 *
 * @param {object} device
 * @returns {string}
 */
function deviceKey(device) {
  return JSON.stringify([device?.protocol, device?.ssh ?? null, device?.wsl ?? null, device?.transport ?? 'auto'])
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
