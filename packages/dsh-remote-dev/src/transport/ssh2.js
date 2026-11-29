/**
 * The ssh2 transport: one connection per device, many channels.
 *
 * Chosen over spawning the system client because a channel is a real remote
 * stream: terminals get a genuine PTY (`exec … { pty }`) instead of a ConPTY
 * wrapping an `ssh -t` child, errors arrive as structured objects, and the
 * connection survives keepalive misses that would kill a one-shot process.
 *
 * Host keys are verified against the operator's `known_hosts`; an unknown host
 * is accepted only under OpenSSH's own policy (`accept-new` records it, `no`
 * skips the check) so the transport never trusts a host on first sight.
 *
 * @module dsh-remote-dev/transport/ssh2
 */
import { appendFileSync, readFileSync } from 'node:fs'
import { PassThrough } from 'node:stream'
import { knownHostLine, verifyKnownHost } from './known-hosts.js'

/** Bytes of stdout/stderr one exec may buffer. */
const MAX_BUFFER = 16 * 1024 * 1024

/** Grace before a timed-out channel is force-closed. */
const KILL_GRACE_MS = 2_000

/** ssh2's ready timeout. */
const READY_TIMEOUT_MS = 20_000

/**
 * Create one device's ssh2 transport.
 *
 * @param {{
 *   device: object,
 *   endpoint: object,
 *   logger?: object,
 *   loadClient?: () => Promise<object>,
 * }} options
 * @returns {object} transport
 */
export function createSsh2Transport(options) {
  const { device, endpoint, logger } = options
  const loadClient = options.loadClient ?? (() => import('ssh2'))
  /** @type {Promise<object>|undefined} */
  let connecting
  /** @type {object|undefined} */
  let client
  let closed = false

  const log = (level, text) => {
    try {
      logger?.[level]?.('dsh-remote-dev: ' + text)
    } catch {
      // logging only
    }
  }

  async function connect() {
    if (closed) throw new Error('the ssh2 transport for ' + device.id + ' is closed')
    if (client !== undefined) return client
    if (connecting !== undefined) return connecting
    connecting = open().then((opened) => {
      client = opened
      connecting = undefined
      opened.on('close', () => {
        if (client === opened) client = undefined
      })
      opened.on('error', (error) => {
        log('warn', 'connection error for ' + device.name + ': ' + messageOf(error))
      })
      return opened
    }, (error) => {
      connecting = undefined
      throw error
    })
    return connecting
  }

  async function open() {
    const module = await loadClient()
    const Client = module.Client ?? module.default?.Client
    if (typeof Client !== 'function') throw new Error('ssh2 is installed but exposes no Client')
    const knownHosts = readKnownHosts(endpoint)
    const conn = new Client()
    const hostVerifier = (key, verify) => {
      const verdict = verifyKnownHost({
        text: knownHosts.text,
        host: endpoint.host,
        port: endpoint.port,
        key,
      })
      if (verdict === 'match') {
        if (typeof verify === 'function') verify(true)
        return true
      }
      if (verdict === 'unknown' && endpoint.strictHostKeyChecking === 'accept-new') {
        try {
          appendFileSync(knownHosts.primary, '\n' + knownHostLine(endpoint.host, endpoint.port, key) + '\n')
          log('info', 'trusted a new host key for ' + endpoint.host + ' (accept-new)')
        } catch (error) {
          log('warn', 'could not record the host key for ' + endpoint.host + ': ' + messageOf(error))
        }
        if (typeof verify === 'function') verify(true)
        return true
      }
      if (verdict === 'unknown' && endpoint.strictHostKeyChecking === 'no') {
        if (typeof verify === 'function') verify(true)
        return true
      }
      if (typeof verify === 'function') verify(false)
      return false
    }
    const authHandler = createAuthHandler(endpoint)
    await new Promise((resolve, reject) => {
      let settled = false
      const settle = (fn, value) => {
        if (settled) return
        settled = true
        fn(value)
      }
      // A fatal handshake error can fire more than once; keep a permanent
      // listener so a post-settle error cannot become an uncaught EventEmitter
      // 'error' throw.
      conn.on('error', () => {})
      conn.once('ready', () => settle(resolve))
      conn.once('error', (error) => settle(reject, describeError(error, endpoint)))
      conn.once('close', () => settle(reject, new Error(
        'the SSH connection to ' + endpoint.host + ' closed before it was ready',
      )))
      try {
        conn.connect({
          host: endpoint.host,
          port: endpoint.port,
          username: endpoint.user === '' ? undefined : endpoint.user,
          readyTimeout: READY_TIMEOUT_MS,
          keepaliveInterval: 10_000,
          keepaliveCountMax: 3,
          hostVerifier,
          ...(authHandler === undefined ? {} : { authHandler }),
          ...(authHandler === undefined && endpoint.agent !== undefined && !endpoint.identitiesOnly
            ? { agent: endpoint.agent }
            : {}),
        })
      } catch (error) {
        settle(reject, describeError(error, endpoint))
      }
    })
    log('info', 'connected to ' + endpoint.host + ':' + String(endpoint.port)
      + ' as ' + (endpoint.user === '' ? '(default user)' : endpoint.user)
      + ' via ssh2')
    return conn
  }

  /**
   * Run one remote command to completion.
   *
   * @param {string} command
   * @param {{timeoutMs?: number, input?: string, signal?: AbortSignal}} [request]
   * @returns {Promise<object>}
   */
  async function exec(command, request = {}) {
    let conn
    try {
      conn = await connect()
    } catch (error) {
      return failure(describeError(error, endpoint))
    }
    return new Promise((resolve) => {
      let settled = false
      let stdout = ''
      let stderr = ''
      let timedOut = false
      let timer = null
      let killTimer = null
      let stream
      const finish = (code) => {
        if (settled) return
        settled = true
        if (timer !== null) clearTimeout(timer)
        if (killTimer !== null) clearTimeout(killTimer)
        try {
          request.signal?.removeEventListener?.('abort', abort)
        } catch {
          // ignore
        }
        resolve({
          ok: code === 0 && !timedOut,
          code,
          stdout,
          stderr: timedOut && stderr === '' ? 'command timed out' : stderr,
          timedOut,
          missing: false,
          signal: null,
        })
      }
      const abort = () => {
        try {
          stream?.close()
        } catch {
          // already gone
        }
        stderr = stderr === '' ? 'command aborted' : stderr
        finish(-1)
      }
      const timeoutMs = Math.max(1_000, Number(request.timeoutMs) || 20_000)
      timer = setTimeout(() => {
        timedOut = true
        try {
          stream?.signal('TERM')
          stream?.close()
        } catch {
          // already gone
        }
        killTimer = setTimeout(() => finish(124), KILL_GRACE_MS)
      }, timeoutMs)
      if (request.signal?.aborted === true) {
        abort()
        return
      }
      try {
        request.signal?.addEventListener?.('abort', abort, { once: true })
      } catch {
        // ignore
      }
      try {
        conn.exec(command, (error, opened) => {
          if (error) {
            stderr = describeError(error, endpoint).message
            finish(-1)
            return
          }
          stream = opened
          opened.on('data', (chunk) => {
            stdout += String(chunk)
            if (stdout.length > MAX_BUFFER) stdout = stdout.slice(stdout.length - MAX_BUFFER)
          })
          opened.stderr?.on('data', (chunk) => {
            stderr += String(chunk)
            if (stderr.length > MAX_BUFFER) stderr = stderr.slice(stderr.length - MAX_BUFFER)
          })
          opened.on('close', (code) => finish(typeof code === 'number' ? code : -1))
          opened.on('error', (streamError) => {
            stderr = stderr === '' ? messageOf(streamError) : stderr
          })
          try {
            opened.end(request.input === undefined ? '' : String(request.input))
          } catch {
            // a closed stdin is reported by close
          }
        })
      } catch (error) {
        stderr = messageOf(error)
        finish(-1)
      }
    })
  }

  /**
   * Open one persistent `bash -l -s` channel for the frame protocol.
   *
   * @returns {Promise<object>} channel: write/onData/onStderr/onExit/close
   */
  async function openShell() {
    const conn = await connect()
    return new Promise((resolve, reject) => {
      conn.exec('bash -l -s', (error, stream) => {
        if (error) {
          reject(describeError(error, endpoint))
          return
        }
        resolve(wrapChannel(stream, { stderr: true }))
      })
    })
  }

  /**
   * Open one interactive terminal on the remote host.
   *
   * @param {{cols?: number, rows?: number, term?: string, workdir?: string}} [request]
   * @returns {Promise<object>} a `SubprocessTerminalHandle`-shaped object
   */
  async function openTerminal(request = {}) {
    const conn = await connect()
    const cols = positive(request.cols, 80)
    const rows = positive(request.rows, 24)
    const term = typeof request.term === 'string' && request.term !== '' ? request.term : 'xterm-256color'
    const workdir = typeof request.workdir === 'string' ? request.workdir : ''
    const command = workdir === ''
      ? 'exec bash -l'
      : 'cd -- ' + shellQuote(workdir) + ' 2>/dev/null || true; exec bash -l'
    const stream = await new Promise((resolve, reject) => {
      conn.exec(command, { pty: { term, cols, rows, width: cols, height: rows } }, (error, opened) => {
        if (error) reject(describeError(error, endpoint))
        else resolve(opened)
      })
    })
    return createTerminalHandle(stream, { cols, rows })
  }

  function close() {
    closed = true
    try {
      client?.end()
    } catch {
      // already gone
    }
    client = undefined
  }

  return { kind: 'ssh2', exec, openShell, openTerminal, close, endpoint }
}

/**
 * Wrap one ssh2 channel in the small surface the shell pool needs.
 *
 * @param {object} stream
 * @param {{stderr?: boolean}} [options]
 * @returns {object}
 */
export function wrapChannel(stream, options = {}) {
  return {
    write: (payload) => {
      stream.write(payload)
    },
    onData: (listener) => stream.on('data', (chunk) => listener(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk))),
    onStderr: (listener) => {
      if (options.stderr === true && stream.stderr !== undefined) {
        stream.stderr.on('data', (chunk) => listener(Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk)))
      }
    },
    onExit: (listener) => stream.on('close', (code, signal) => listener(typeof code === 'number' ? code : null, signal ?? null)),
    close: () => {
      try {
        stream.close()
      } catch {
        // already gone
      }
    },
  }
}

/**
 * Build a `SubprocessTerminalHandle` over one PTY-backed channel.
 *
 * The host wraps this in its own PTY session, which needs `pid`, `output`,
 * `write`, `resize`, `inspectForeground`, `signalForeground` and `terminate`.
 * A remote channel has no local pid and no local process group, so those two
 * probes report "unknown" rather than lying.
 *
 * @param {object} stream
 * @param {{cols: number, rows: number}} size
 * @returns {object}
 */
export function createTerminalHandle(stream, size) {
  const output = new PassThrough()
  let revision = 0
  let exitCode = null
  let exitSignal = null
  const done = new Promise((resolve, reject) => {
    stream.on('close', (code, signal) => {
      exitCode = typeof code === 'number' ? code : null
      exitSignal = signal ?? null
      output.end()
      resolve({ exitCode, signal: exitSignal })
    })
    stream.on('error', (error) => {
      output.destroy(error)
      reject(error)
    })
  })
  // The PTY stream carries both halves; `stderr` is merged by the terminal.
  stream.on('data', (chunk) => {
    if (!output.destroyed) output.write(chunk)
  })
  let cols = size.cols
  let rows = size.rows
  return {
    pid: 0,
    output,
    done,
    async write(data) {
      if (typeof data !== 'string' || data === '') return
      stream.write(data)
    },
    async resize(nextCols, nextRows) {
      cols = positive(nextCols, cols)
      rows = positive(nextRows, rows)
      try {
        stream.setWindow(rows, cols, 0, 0)
      } catch {
        // a closed channel is reported by done
      }
    },
    async inspectForeground() {
      return undefined
    },
    async inspectActivity() {
      revision += 1
      return { state: 'unknown', revision }
    },
    async signalForeground(signal) {
      // A remote PTY has no addressable process group from here; the control
      // characters the terminal would send are the portable equivalent.
      const control = signal === 'SIGINT' ? '\u0003'
        : signal === 'SIGTSTP' ? '\u001a'
          : signal === 'SIGHUP' ? '\u0004'
            : undefined
      if (control !== undefined) stream.write(control)
      else stream.signal?.(signal === 'SIGKILL' ? 'KILL' : 'TERM')
      return 0
    },
    async terminate() {
      try {
        stream.end()
        stream.close()
      } catch {
        // already gone
      }
      try {
        await done
      } catch {
        // termination is best effort
      }
    },
  }
}

/**
 * Build the ssh2 auth ladder: agent first unless `IdentitiesOnly` forbids it,
 * then each readable identity file in the order `ssh -G` reported.
 *
 * @param {object} endpoint
 * @returns {((methodsLeft: string[]|null, partialSuccess: boolean, next: Function) => void)|undefined}
 */
export function createAuthHandler(endpoint) {
  const keys = (endpoint.keys ?? []).filter((key) => key.encrypted !== true)
  const useAgent = endpoint.agent !== undefined && endpoint.identitiesOnly !== true
  if (!useAgent && keys.length === 0) return undefined
  let step = 0
  return (_methodsLeft, _partialSuccess, next) => {
    if (useAgent && step === 0) {
      step = 1
      next({ type: 'agent', username: endpoint.user })
      return
    }
    const index = step - (useAgent ? 1 : 0)
    if (index < keys.length) {
      step += 1
      next({ type: 'publickey', username: endpoint.user, key: readFileSync(keys[index].path) })
      return
    }
    next(null)
  }
}

/**
 * Read every known_hosts file OpenSSH would consult for this endpoint.
 *
 * @param {object} endpoint
 * @returns {{text: string, primary: string}}
 */
export function readKnownHosts(endpoint) {
  const files = endpoint.knownHostsFiles ?? []
  const primary = files[0] ?? ''
  const parts = []
  for (const file of files) {
    try {
      parts.push(readFileSync(file, 'utf8'))
    } catch {
      // a missing file simply contributes nothing
    }
  }
  return { text: parts.join('\n'), primary }
}

/**
 * Turn a low-level ssh2 error into something a person can act on.
 *
 * @param {unknown} error
 * @param {object} endpoint
 * @returns {Error}
 */
export function describeError(error, endpoint) {
  const message = messageOf(error)
  const where = endpoint?.host === undefined ? '' : ' to ' + endpoint.host + ':' + String(endpoint.port)
  if (/host denied|host (key )?verification failed|HostVerifier/iu.test(message)) {
    return new Error('host key verification failed' + where
      + ': run `ssh ' + (endpoint?.host ?? '') + '` once to trust it, or set transport: system')
  }
  if (/authentication|All configured authentication methods failed/iu.test(message)) {
    return new Error('SSH authentication failed' + where
      + ' (agent and key files were tried; encrypted keys are left to the system client)')
  }
  if (/ECONNREFUSED|EHOSTUNREACH|ENOTFOUND|ETIMEDOUT/iu.test(message)) {
    return new Error('cannot reach ' + (endpoint?.host ?? 'the host') + ':' + String(endpoint?.port ?? '')
      + ' — ' + message)
  }
  if (endpoint !== undefined && endpoint !== null && endpoint.host !== undefined) {
    return new Error('SSH ' + message + ' (' + endpoint.host + ')')
  }
  return new Error(message)
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * @param {string} message
 * @returns {object}
 */
function failure(error) {
  return {
    ok: false,
    code: -1,
    stdout: '',
    stderr: error instanceof Error ? error.message : String(error),
    timedOut: false,
    missing: false,
    signal: null,
  }
}

/**
 * @param {unknown} value
 * @param {number} fallback
 * @returns {number}
 */
function positive(value, fallback) {
  const number = Number(value)
  return Number.isSafeInteger(number) && number > 0 ? number : fallback
}

/**
 * Quote one path for a POSIX shell single argument.
 *
 * @param {string} value
 * @returns {string}
 */
export function shellQuote(value) {
  return "'" + String(value).replace(/'/gu, "'\\''") + "'"
}
