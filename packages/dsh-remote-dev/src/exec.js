/**
 * One-shot executor for remote devices.
 *
 * Two protocols share one command shape: a POSIX shell script runs on the far
 * side with `bash -lc`. SSH reaches it through the system `ssh` client; WSL
 * reaches it through `wsl.exe` and the device's distribution (and optional
 * remote user). Nothing is installed on the remote host.
 *
 * Commands may carry stdin (`input`), which is how file writes ship their
 * base64 payload without putting it on the command line.
 *
 * @module dsh-remote-dev/exec
 */
import { spawn as spawnProcess } from 'node:child_process'
import {
  buildOneShotArgv as buildSshOneShotArgv,
  buildShellArgv as buildSshShellArgv,
  buildTerminalArgv as buildSshTerminalArgv,
} from './ssh.js'

/** Bytes of stdout/stderr one command may buffer. */
export const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024

/** Grace before a timed-out child is force-killed. */
const KILL_GRACE_MS = 2_000

/**
 * The argv of one one-shot WSL command.
 *
 * @param {{distro?: string, user?: string, command: string}} options
 * @returns {string[]}
 */
export function buildWslArgv(options) {
  const distro = typeof options?.distro === 'string' ? options.distro : ''
  const user = typeof options?.user === 'string' ? options.user : ''
  return [
    'wsl.exe',
    ...(distro === '' ? [] : ['-d', distro]),
    ...(user === '' ? [] : ['-u', user]),
    '-e',
    'bash',
    '-lc',
    String(options?.command ?? ''),
  ]
}

/**
 * The argv of one one-shot command for one device.
 *
 * @param {object} device - normalized device profile.
 * @param {string} command - POSIX shell script.
 * @returns {string[]}
 * @throws {Error} on an unknown protocol or a missing SSH target.
 */
export function buildDeviceArgv(device, command) {
  if (device?.protocol === 'ssh') {
    return buildSshOneShotArgv({ endpoint: device.ssh, command })
  }
  if (device?.protocol === 'wsl') {
    return buildWslArgv({ distro: device.wsl?.distro, user: device.wsl?.user, command })
  }
  throw new Error('unsupported protocol: ' + String(device?.protocol))
}

/**
 * The argv of one persistent shell for one device.
 *
 * @param {object} device - normalized device profile.
 * @returns {string[]}
 */
export function buildDeviceShellArgv(device) {
  if (device?.protocol === 'ssh') return buildSshShellArgv(device.ssh)
  if (device?.protocol === 'wsl') {
    return [
      'wsl.exe',
      ...(device.wsl?.distro === '' || device.wsl?.distro === undefined ? [] : ['-d', device.wsl.distro]),
      ...(device.wsl?.user === '' || device.wsl?.user === undefined ? [] : ['-u', device.wsl.user]),
      '-e',
      'bash',
      '-l',
      '-s',
    ]
  }
  throw new Error('unsupported protocol: ' + String(device?.protocol))
}

/**
 * The argv of one interactive terminal for one device.
 *
 * @param {object} device - normalized device profile.
 * @param {string} [workdir] - remote directory to start in.
 * @returns {string[]}
 */
export function buildDeviceTerminalArgv(device, workdir) {
  if (device?.protocol === 'ssh') return buildSshTerminalArgv({ endpoint: device.ssh, workdir })
  if (device?.protocol === 'wsl') {
    return [
      'wsl.exe',
      ...(device.wsl?.distro === '' || device.wsl?.distro === undefined ? [] : ['-d', device.wsl.distro]),
      ...(device.wsl?.user === '' || device.wsl?.user === undefined ? [] : ['-u', device.wsl.user]),
      ...(typeof workdir === 'string' && workdir !== '' ? ['--cd', workdir] : []),
      '-e',
      'bash',
      '-l',
    ]
  }
  throw new Error('unsupported protocol: ' + String(device?.protocol))
}

/**
 * Create the executor.
 *
 * @param {{
 *   spawnImpl?: Function,
 *   env?: NodeJS.ProcessEnv,
 *   platform?: string,
 *   maxBuffer?: number,
 * }} [options]
 */
export function createRunner(options = {}) {
  const spawnImpl = options.spawnImpl ?? spawnProcess
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const maxBuffer = options.maxBuffer ?? DEFAULT_MAX_BUFFER
  let sshProbe
  let wslProbe

  const runArgv = (argv, { timeoutMs, input } = {}) => new Promise((resolve) => {
    if (!Array.isArray(argv) || argv.length === 0 || typeof argv[0] !== 'string') {
      resolve({ ok: false, code: -1, stdout: '', stderr: 'empty command', timedOut: false, missing: false })
      return
    }
    let settled = false
    let timedOut = false
    let missing = false
    let stdout = ''
    let stderr = ''
    let child
    let timer = null
    let killTimer = null

    const finish = (code, extra = {}) => {
      if (settled) return
      settled = true
      if (timer !== null) clearTimeout(timer)
      if (killTimer !== null) clearTimeout(killTimer)
      resolve({
        ok: code === 0 && !timedOut && !missing,
        code: missing ? -1 : code,
        stdout,
        stderr,
        timedOut,
        missing,
        ...extra,
      })
    }

    try {
      child = spawnImpl(argv[0], argv.slice(1), {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        env,
      })
    } catch (error) {
      missing = error?.code === 'ENOENT'
      finish(-1, { stderr: missing ? 'command not found: ' + argv[0] : messageOf(error) })
      return
    }
    if (child === undefined || child === null) {
      finish(-1, { stderr: 'the process seam returned no handle for ' + argv[0] })
      return
    }

    const limit = Math.max(1_000, Number(timeoutMs) || 20_000)
    timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill('SIGTERM')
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
    }, limit)

    child.stdout?.on('data', (chunk) => {
      stdout += String(chunk)
      if (stdout.length > maxBuffer) stdout = stdout.slice(stdout.length - maxBuffer)
    })
    child.stderr?.on('data', (chunk) => {
      stderr += String(chunk)
      if (stderr.length > maxBuffer) stderr = stderr.slice(stderr.length - maxBuffer)
    })
    child.on('error', (error) => {
      missing = error?.code === 'ENOENT'
      finish(-1, { stderr: missing ? 'command not found: ' + argv[0] : messageOf(error) })
    })
    child.on('close', (code, signal) => {
      finish(typeof code === 'number' ? code : -1, timedOut
        ? { stderr: stderr === '' ? 'command timed out' : stderr }
        : signal === null || signal === undefined
          ? {}
          : { signal })
    })
    try {
      child.stdin?.on('error', () => {})
      child.stdin?.end(input === undefined ? '' : String(input))
    } catch {
      // A closed stdin is a command failure the close handler reports.
    }
  })

  const runDevice = (device, command, request = {}) => runArgv(
    buildDeviceArgv(device, command),
    { timeoutMs: request.timeoutMs, input: request.input },
  )

  const availability = async () => {
    if (sshProbe === undefined) {
      sshProbe = runArgv(['ssh', '-V'], { timeoutMs: 10_000 }).then((result) => !result.missing)
    }
    if (wslProbe === undefined) {
      if (platform !== 'win32') {
        wslProbe = Promise.resolve(false)
      } else {
        wslProbe = runArgv(['wsl.exe', '--status'], { timeoutMs: 10_000 }).then((result) => !result.missing)
      }
    }
    const [ssh, wsl] = await Promise.all([sshProbe, wslProbe])
    return { ssh, wsl, platform }
  }

  return { runArgv, runDevice, availability }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
