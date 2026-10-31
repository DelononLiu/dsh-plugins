/**
 * WSL filesystem UNC helpers, shared by the directory picker and the sidebar
 * terminal redirect.
 *
 * Windows exposes every installed distribution at
 * `\\wsl.localhost\<distro>\<linux path>` (the legacy share spelling
 * `\\wsl$\<distro>` still works). This module is the single place that knows
 * both spellings and the Linux/Windows mapping between them.
 *
 * @module dsh-wsl-bridge/unc
 */

/** Share name the current Windows builds answer on. */
export const UNC_HOST = 'wsl.localhost'

/** Synthetic parent of every distribution — never a real directory on disk. */
export const UNC_ROOT = '\\\\' + UNC_HOST

/** A distribution name WSL itself would accept (mirrors the Lxss registry rows). */
export const DISTRO_NAME = /^[A-Za-z0-9._-]{1,128}$/u

/**
 * Parse a distribution UNC path (`\\wsl.localhost\Ubuntu\home\me`).
 *
 * @param {unknown} value - candidate path; either slash style, either share spelling.
 * @returns {{distro: string, path: string}|undefined} the distribution name and
 *   the Linux path it names (`/` for the distribution root); undefined when the
 *   value is not a distribution path.
 */
export function parseWslUnc(value) {
  if (typeof value !== 'string') return undefined
  const match = /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/]([^\\/]+)(?:[\\/](.*))?$/iu.exec(value)
  if (match === null || !DISTRO_NAME.test(match[1])) return undefined
  const rest = (match[2] ?? '').split(/[\\/]+/u).filter(Boolean)
  return { distro: match[1], path: '/' + rest.join('/') }
}

/**
 * Whether a value names the synthetic parent of all distributions.
 *
 * @param {unknown} value - candidate path.
 * @returns {boolean}
 */
export function isUncRoot(value) {
  if (typeof value !== 'string') return false
  return /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/]*$/iu.test(value.trim())
}

/**
 * UNC path of one distribution's root.
 *
 * @param {string} distro - distribution name.
 * @returns {string} `\\wsl.localhost\<distro>`.
 */
export function distroUnc(distro) {
  return UNC_ROOT + '\\' + distro
}

/**
 * Whether a path lives inside any distribution (the root included).
 *
 * @param {unknown} value - candidate path.
 * @returns {boolean}
 */
export function isDistributionPath(value) {
  return parseWslUnc(value) !== undefined
}
