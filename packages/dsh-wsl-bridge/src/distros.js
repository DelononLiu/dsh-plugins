/**
 * Installed WSL distributions, for the synthetic root row of the directory
 * picker.
 *
 * The registry (`HKCU\...\Lxss`) is the fast path — no `wsl.exe` spawn, which
 * costs 1–3 s on a cold distribution. `wsl.exe -l -q` stays as the fallback for
 * hosts where the registry read is blocked. One short-lived cache keeps a
 * browser session from re-reading either on every level.
 *
 * @module dsh-wsl-bridge/distros
 */

import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { DISTRO_NAME } from './unc.js'

/** Registry key holding one subkey per distribution. */
const LXSS_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss'

/** How long one enumeration is reused (ms). */
const CACHE_MS = 30_000

/** @type {{at: number, value: {name: string, default: boolean}[]}} */
let cache = { at: 0, value: [] }

/**
 * Path of the WSL launcher.
 *
 * @returns {string}
 */
export function wslExe() {
  return join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'wsl.exe')
}

/**
 * Decode a child-process buffer: `wsl.exe` prints UTF-16LE, `reg.exe` UTF-8.
 *
 * @param {Buffer|undefined} buffer - raw output.
 * @returns {string}
 */
export function decode(buffer) {
  if (buffer === undefined || buffer === null || buffer.length === 0) return ''
  const text = buffer.includes(0) ? buffer.toString('utf16le') : buffer.toString('utf8')
  return text.replace(/^\uFEFF/u, '')
}

/**
 * Run one probe command.
 *
 * @param {string} file - executable.
 * @param {string[]} args - arguments.
 * @param {number} timeoutMs - deadline.
 * @returns {Promise<string>} decoded stdout.
 */
function run(file, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    execFile(file, args, {
      encoding: 'buffer',
      timeout: timeoutMs,
      windowsHide: true,
      env: { ...process.env, WSL_UTF8: '1' },
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error((decode(stderr) || decode(stdout) || error.message).trim()))
        return
      }
      resolve(decode(stdout))
    })
  })
}

/**
 * Parse `reg query <Lxss> /s`: one block per distribution, plus the default GUID.
 *
 * @param {string} text - registry query output.
 * @returns {{name: string, default: boolean}[]}
 */
export function parseLxss(text) {
  const defaultGuid = /DefaultDistribution\s+REG_SZ\s+(\{[^}]+\})/iu.exec(text)?.[1]?.toLowerCase()
  const distros = []
  for (const block of String(text ?? '').split(/\r?\n(?=HKEY_)/u)) {
    const guid = /\\Lxss\\(\{[^}]+\})/iu.exec(block)?.[1]?.toLowerCase()
    const name = /DistributionName\s+REG_SZ\s+(\S+)/iu.exec(block)?.[1]
    if (guid === undefined || name === undefined || !DISTRO_NAME.test(name)) continue
    distros.push({ name, default: guid === defaultGuid })
  }
  return distros
}

/**
 * Parse `wsl.exe -l -q` output.
 *
 * @param {string} text - launcher output.
 * @returns {{name: string, default: boolean}[]}
 */
export function parseWslList(text) {
  const seen = new Set()
  const distros = []
  for (const line of String(text ?? '').split(/\r?\n/u)) {
    const name = line.replace(/\0/gu, '').trim()
    if (!DISTRO_NAME.test(name) || seen.has(name)) continue
    seen.add(name)
    distros.push({ name, default: false })
  }
  return distros
}

/**
 * Installed distributions (default first when the registry answered).
 *
 * @param {{timeoutMs?: number, refresh?: boolean}} [options] - probe options.
 * @returns {Promise<{name: string, default: boolean}[]>}
 */
export async function listDistributions(options = {}) {
  const timeoutMs = options.timeoutMs ?? 3_000
  const now = Date.now()
  if (options.refresh !== true && cache.value.length > 0 && now - cache.at < CACHE_MS) return cache.value
  let distros = []
  try {
    distros = parseLxss(await run('reg.exe', ['query', LXSS_KEY, '/s'], timeoutMs))
  } catch {
    distros = []
  }
  if (distros.length === 0) {
    try {
      distros = parseWslList(await run(wslExe(), ['-l', '-q'], timeoutMs))
    } catch {
      distros = []
    }
  }
  if (distros.length > 0) cache = { at: now, value: distros }
  return distros
}

/**
 * Forget the cached enumeration (test hook).
 */
export function resetDistroCache() {
  cache = { at: 0, value: [] }
}
