/**
 * One command on the **host** machine, from inside a remote-world session.
 *
 * The `remote-ssh` preset binds `bash/read/write/edit/grep/glob` to the device,
 * which leaves no way to touch the machine that runs DSH itself (a Windows
 * desktop driving a WSL/SSH device). `host_exec` is that escape hatch: a plain
 * shell on the host, with an explicit `workdir` because the session's mount
 * path is an empty mirror rather than the remote tree.
 *
 * @module dsh-remote-dev/host-exec
 */
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { isAbsolute, normalize } from 'node:path'

/** Bytes of combined output kept for the model; the rest is drained and dropped. */
export const HOST_EXEC_MAX_BYTES = 256 * 1024

/** Grace before a timed-out command is force-killed. */
const KILL_GRACE_MS = 2_000

/**
 * Resolve the directory one host command starts in.
 *
 * @param {unknown} workdir - requested directory; empty/absent means the host home.
 * @returns {string}
 * @throws {Error} when a supplied directory is not absolute.
 */
export function hostWorkdir(workdir) {
  const value = typeof workdir === 'string' ? workdir.trim() : ''
  if (value === '') return homedir()
  if (!isAbsolute(value)) throw new Error('host_exec workdir must be an absolute host path, got "' + value + '"')
  return normalize(value)
}

/**
 * Run one shell command on the host.
 *
 * @param {{
 *   command: string,
 *   workdir?: string,
 *   timeoutMs: number,
 *   signal?: AbortSignal,
 *   maxBytes?: number,
 *   spawnImpl?: Function,
 * }} request
 * @returns {Promise<{stdout: string, stderr: string, exitCode: number, timedOut: boolean,
 *   aborted: boolean, truncated: boolean}>}
 */
export function runHostCommand(request) {
  const command = String(request?.command ?? '')
  const timeoutMs = Number(request?.timeoutMs) || 20_000
  const maxBytes = Math.max(1_024, Math.trunc(Number(request?.maxBytes) || HOST_EXEC_MAX_BYTES))
  const spawnImpl = request?.spawnImpl ?? spawn
  const cwd = hostWorkdir(request?.workdir)
  const signal = request?.signal

  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let kept = 0
    let truncated = false
    let settled = false
    let timedOut = false
    let aborted = false
    let killTimer = null

    let child
    try {
      child = spawnImpl(command, {
        shell: true,
        cwd,
        env: process.env,
        windowsHide: true,
      })
    } catch (error) {
      resolve({ stdout: '', stderr: String(error?.message ?? error), exitCode: -1, timedOut: false, aborted: false, truncated: false })
      return
    }

    const keep = (chunk, intoStdout) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      if (kept >= maxBytes) {
        truncated = true
        return
      }
      const room = maxBytes - kept
      const slice = text.length > room ? text.slice(0, room) : text
      if (slice.length < text.length) truncated = true
      kept += slice.length
      if (intoStdout) stdout += slice
      else stderr += slice
    }

    const finish = (code, signalName) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (killTimer !== null) clearTimeout(killTimer)
      resolve({
        stdout,
        stderr,
        exitCode: typeof code === 'number' ? code : -1,
        timedOut,
        aborted,
        truncated: truncated || signalName !== null,
      })
    }

    const kill = () => {
      try {
        child.kill()
      } catch {
        // already gone
      }
      killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL')
        } catch {
          // already gone
        }
      }, KILL_GRACE_MS)
      if (typeof killTimer?.unref === 'function') killTimer.unref()
    }

    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, timeoutMs)
    if (typeof timer?.unref === 'function') timer.unref()

    if (signal !== undefined && signal !== null) {
      if (signal.aborted === true) {
        aborted = true
        kill()
      } else if (typeof signal.addEventListener === 'function') {
        signal.addEventListener('abort', () => {
          aborted = true
          kill()
        }, { once: true })
      }
    }

    child.stdout?.on('data', (chunk) => keep(chunk, true))
    child.stderr?.on('data', (chunk) => keep(chunk, false))
    child.on('error', (error) => {
      stderr += (stderr === '' ? '' : '\n') + String(error?.message ?? error)
      finish(-1, null)
    })
    child.on('close', (code, signalName) => finish(code, signalName))
  })
}
