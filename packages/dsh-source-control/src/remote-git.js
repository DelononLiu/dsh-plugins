/**
 * Git over remote-dev devices for the Source Control panel.
 *
 * A session that runs in a remote-dev mount uses a local mirror directory as its
 * cwd, so a local git command sees an empty folder. This module recognizes such
 * paths, maps them back to the remote tree, and runs git through the device
 * protocol instead: `ssh` for an SSH device, `wsl.exe` for a WSL device.
 *
 * Device profiles are read from `$DSH_HOME/remote-dev/devices.json` (the file
 * dsh-remote-dev owns), so the two plugins agree without a shared API.
 *
 * @module dsh-source-control/remote-git
 */
import { spawn } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const OUTPUT_CAP = 8 * 1024 * 1024
const DEFAULT_ROOT_NAME = '.dsh-remote-dev'

/** Mount-tree settings from the plugin row (`mountHome`, `mountRootName`). */
let mountSettings = { home: '', rootName: '' }

/** Cached device profiles, keyed by the device file's mtime. */
let deviceCache = { file: '', mtimeMs: 0, devices: [] }

/**
 * Apply the row's mount settings and forget cached device profiles.
 *
 * @param {{mountHome?: string, mountRootName?: string}} [settings]
 */
export function configureRemoteGit(settings) {
  mountSettings = {
    home: typeof settings?.mountHome === 'string' ? settings.mountHome.trim() : '',
    rootName: typeof settings?.mountRootName === 'string' ? settings.mountRootName.trim() : '',
  }
  deviceCache = { file: '', mtimeMs: 0, devices: [] }
}

/**
 * The mount tree root (`~/.dsh-remote-dev` by default).
 *
 * @returns {string}
 */
export function mountRootPath() {
  const home = mountSettings.home !== '' ? mountSettings.home : homedir()
  const name = mountSettings.rootName !== '' ? mountSettings.rootName : DEFAULT_ROOT_NAME
  return join(home, name)
}

/**
 * Read the remote-dev device profiles, cached by file mtime.
 *
 * @returns {object[]}
 */
export function readRemoteDevices() {
  const home = process.env.DSH_HOME !== undefined && process.env.DSH_HOME !== ''
    ? process.env.DSH_HOME
    : join(homedir(), '.dsh')
  const file = join(home, 'remote-dev', 'devices.json')
  let info
  try {
    info = statSync(file)
  } catch {
    return []
  }
  if (deviceCache.file === file && deviceCache.mtimeMs === info.mtimeMs) return deviceCache.devices
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const devices = Array.isArray(parsed?.devices) ? parsed.devices : []
    deviceCache = { file, mtimeMs: info.mtimeMs, devices }
    return devices
  } catch {
    return []
  }
}

/**
 * Decode one percent-encoded mount segment (remote-dev's segment rule).
 *
 * @param {string} encoded
 * @returns {string}
 */
function decodeSegment(encoded) {
  return String(encoded ?? '').replace(/%([0-9A-F]{2})/gu, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
}

/**
 * Encode one remote path segment the way remote-dev names mirror directories.
 *
 * @param {string} segment
 * @returns {string}
 */
function encodeSegment(segment) {
  return String(segment ?? '').replace(/[<>:"/\\|?*\u0000-\u001f%]/gu, (character) => '%' + character.codePointAt(0).toString(16).toUpperCase().padStart(2, '0'))
}

/**
 * Recognise a remote-dev mount path and resolve its device.
 *
 * @param {string} cwd
 * @returns {{deviceId: string, remotePath: string, device: object|undefined} | undefined}
 */
export function remoteDevMountOf(cwd) {
  const value = String(cwd ?? '')
  if (value === '') return undefined
  const root = mountRootPath().replace(/[\\/]+$/u, '')
  const normalized = value.replace(/[\\/]+$/u, '')
  const prefix = root + (root.includes('\\') ? '\\' : '/')
  const inside = process.platform === 'win32'
    ? normalized.toLowerCase().startsWith(prefix.toLowerCase())
    : normalized.startsWith(prefix)
  if (!inside) return undefined
  const parts = normalized.slice(prefix.length).split(/[\\/]+/u).filter((part) => part !== '')
  if (parts.length === 0) return undefined
  const deviceId = parts[0]
  const decoded = parts.slice(1).map(decodeSegment)
  const remotePath = decoded.length === 0 ? '/' : '/' + decoded.join('/')
  const device = readRemoteDevices().find((entry) => entry?.id === deviceId)
  return { deviceId, remotePath, device }
}

/**
 * The host mount path for one remote directory (`…/.dsh-remote-dev/<id>/…`).
 *
 * @param {string} deviceId
 * @param {string} remotePath
 * @returns {string}
 */
export function hostMountPath(deviceId, remotePath) {
  const segments = String(remotePath ?? '/').split('/').filter((part) => part !== '').map(encodeSegment)
  return join(mountRootPath(), deviceId, ...segments)
}

/**
 * Join one repository-relative path onto an absolute remote POSIX path.
 *
 * @param {string} dir
 * @param {string} relPath
 * @returns {string}
 */
export function joinRemote(dir, relPath) {
  const base = String(dir ?? '/').replace(/\/+$/u, '')
  const rest = String(relPath ?? '').replace(/^\/+/u, '')
  return (base === '' ? '' : base) + '/' + rest
}

/**
 * Build the OS argument vector that runs one remote command on one device.
 *
 * @param {object} device
 * @param {string} command
 * @param {string[]} args
 * @returns {{command: string, args: string[]}}
 */
export function buildRemoteArgv(device, command, args) {
  if (device?.protocol === 'ssh') {
    const host = String(device.ssh?.host ?? '')
    if (host === '') throw new Error('device "' + String(device.name ?? device.id) + '" has no SSH host')
    const argv = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new']
    if (device.ssh?.port !== undefined && String(device.ssh.port) !== '') argv.push('-p', String(device.ssh.port))
    if (device.ssh?.identity !== undefined && String(device.ssh.identity) !== '') argv.push('-i', String(device.ssh.identity))
    if (device.ssh?.proxyJump !== undefined && String(device.ssh.proxyJump) !== '') argv.push('-o', 'ProxyJump=' + String(device.ssh.proxyJump))
    // OpenSSH joins everything after the host with spaces and hands it to the
    // remote shell, so one pre-quoted command string keeps spaces, quotes and
    // paths intact (git commit messages are the common case).
    argv.push(host, '--', [command, ...args].map(shellQuote).join(' '))
    return { command: 'ssh', args: argv }
  }
  if (device?.protocol === 'wsl') {
    const argv = []
    if (device.wsl?.distro !== undefined && String(device.wsl.distro) !== '') argv.push('-d', String(device.wsl.distro))
    if (device.wsl?.user !== undefined && String(device.wsl.user) !== '') argv.push('-u', String(device.wsl.user))
    argv.push('-e', command, ...args)
    const wsl = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe')
    return { command: wsl, args: argv }
  }
  throw new Error('device "' + String(device?.name ?? device?.id) + '" has an unsupported protocol')
}

/**
 * The argument vector for one git invocation on a device.
 *
 * @param {object} device
 * @param {string} remotePath remote working directory (`git -C`).
 * @param {string[]} args git arguments.
 * @returns {{command: string, args: string[]}}
 */
export function buildRemoteGitArgv(device, remotePath, args) {
  return buildRemoteArgv(device, 'git', ['-C', remotePath, ...args])
}

/**
 * Run one local command and collect its output.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{timeoutMs?: number, cwd?: string}} [options]
 * @returns {Promise<{code: number, stdout: string, stderr: string, timedOut: boolean, failed: boolean}>}
 */
export function runCommand(command, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? 30000
  const spawnCwd = options.cwd ?? process.env.SystemRoot ?? 'C:\\Windows'
  return new Promise((resolvePromise) => {
    let child
    try {
      child = spawn(command, args, {
        cwd: spawnCwd,
        windowsHide: true,
        env: { ...process.env },
      })
    } catch (error) {
      resolvePromise({ code: -1, stdout: '', stderr: messageOf(error), timedOut: false, failed: true })
      return
    }
    let stdout = ''
    let stderr = ''
    let bytes = 0
    let timedOut = false
    let settled = false
    const finish = (result) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolvePromise(result)
    }
    const timer = setTimeout(() => {
      timedOut = true
      try {
        child.kill()
      } catch {
        // already exited
      }
    }, timeoutMs)
    child.stdout.on('data', (chunk) => {
      bytes += chunk.length
      if (bytes <= OUTPUT_CAP) stdout += chunk.toString('utf8')
    })
    child.stderr.on('data', (chunk) => {
      if (stderr.length < OUTPUT_CAP) stderr += chunk.toString('utf8')
    })
    child.on('error', (error) => {
      finish({ code: -1, stdout, stderr: stderr + messageOf(error), timedOut, failed: true })
    })
    child.on('close', (code) => {
      finish({ code: code ?? -1, stdout, stderr, timedOut, failed: false })
    })
  })
}

/**
 * Run one command on a remote device.
 *
 * @param {object} device
 * @param {string} command
 * @param {string[]} args
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<object>}
 */
export function runRemoteCommand(device, command, args, options = {}) {
  let invocation
  try {
    invocation = buildRemoteArgv(device, command, args)
  } catch (error) {
    return Promise.resolve({ code: -1, stdout: '', stderr: messageOf(error), timedOut: false, failed: true })
  }
  return runCommand(invocation.command, invocation.args, { timeoutMs: options.timeoutMs })
}

/**
 * Read a remote file as text (bounded), for the untracked-file diff.
 *
 * @param {object} device
 * @param {string} remotePath
 * @param {number} maxBytes
 * @param {{timeoutMs?: number}} [options]
 * @returns {Promise<string|null>}
 */
export async function readRemoteFile(device, remotePath, maxBytes, options = {}) {
  const result = await runRemoteCommand(device, 'cat', ['--', remotePath], { timeoutMs: options.timeoutMs })
  if (result.failed === true || result.code !== 0 || result.timedOut === true) return null
  let text = String(result.stdout ?? '')
  if (text.includes('\u0000')) return null
  if (text.length > maxBytes) text = text.slice(0, maxBytes)
  return text
}

/** POSIX single-quote one token for the remote shell. */
function shellQuote(value) {
  const text = String(value ?? '')
  return "'" + text.replace(/'/gu, "'\\''") + "'"
}

/** @param {unknown} error @returns {string} */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}