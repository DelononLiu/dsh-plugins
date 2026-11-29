/**
 * One-shot executor for remote devices.
 *
 * Two protocols share one command shape: a POSIX shell script runs on the far
 * side with `bash -lc`. SSH reaches it through the system `ssh` client; WSL
 * reaches it through `wsl.exe` and the device's distribution (and optional
 * remote user). Nothing is installed on the remote host.
 *
 * The module owns no persistent connection: listing a folder, reading a file
 * and probing a device are short commands. A future execution surface can layer
 * a persistent shell on top without changing this executor.
 *
 * @module dsh-remote-dev/exec
 */
import { execFile as execFileCallback } from 'node:child_process'
import { buildOneShotArgv as buildSshOneShotArgv } from './ssh.js'

/** Bytes of stdout one command may buffer (listings and base64 previews are small). */
export const DEFAULT_MAX_BUFFER = 16 * 1024 * 1024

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
 * Create the executor.
 *
 * @param {{
 *   execFileImpl?: Function,
 *   env?: NodeJS.ProcessEnv,
 *   platform?: string,
 * }} [options]
 * @returns {{
 *   runArgv: (argv: string[], options: {timeoutMs: number}) => Promise<object>,
 *   runDevice: (device: object, command: string, options: {timeoutMs: number}) => Promise<object>,
 *   availability: () => Promise<{ssh: boolean, wsl: boolean, platform: string}>,
 * }}
 */
export function createRunner(options = {}) {
  const execFileImpl = options.execFileImpl ?? execFileCallback
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  let sshProbe
  let wslProbe

  const runArgv = (argv, { timeoutMs }) => new Promise((resolve) => {
    if (!Array.isArray(argv) || argv.length === 0 || typeof argv[0] !== 'string') {
      resolve({ ok: false, code: -1, stdout: '', stderr: 'empty command', timedOut: false, missing: false })
      return
    }
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      resolve(result)
    }
    try {
      execFileImpl(argv[0], argv.slice(1), {
        timeout: Math.max(1_000, Number(timeoutMs) || 20_000),
        maxBuffer: DEFAULT_MAX_BUFFER,
        windowsHide: true,
        env,
        encoding: 'utf8',
      }, (error, stdout, stderr) => {
        const out = typeof stdout === 'string' ? stdout : String(stdout ?? '')
        const err = typeof stderr === 'string' ? stderr : String(stderr ?? '')
        if (error === null || error === undefined) {
          finish({ ok: true, code: 0, stdout: out, stderr: err, timedOut: false, missing: false })
          return
        }
        const code = typeof error.code === 'number' ? error.code : -1
        const missing = error.code === 'ENOENT'
        const timedOut = error.killed === true || error.signal === 'SIGTERM'
        const detail = missing
          ? 'command not found: ' + argv[0]
          : (error.message ?? 'command failed')
        finish({
          ok: false,
          code,
          stdout: out,
          stderr: err === '' ? detail : err,
          timedOut,
          missing,
          message: detail,
        })
      })
    } catch (error) {
      finish({
        ok: false,
        code: -1,
        stdout: '',
        stderr: error instanceof Error ? error.message : String(error),
        timedOut: false,
        missing: false,
        message: error instanceof Error ? error.message : String(error),
      })
    }
  })

  const runDevice = (device, command, { timeoutMs }) => runArgv(buildDeviceArgv(device, command), { timeoutMs })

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
