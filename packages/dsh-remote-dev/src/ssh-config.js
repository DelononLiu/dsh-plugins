/**
 * `~/.ssh/config` discovery.
 *
 * The settings page can import the operator's existing SSH aliases instead of
 * asking them to retype host/user/port/keys. Parsing follows OpenSSH's shape
 * closely enough for import: `Host` blocks (multiple aliases, wildcards and
 * negations excluded from the list), the first obtained value per keyword, and
 * global directives applying to every host. `Include` is followed for literal
 * paths; a wildcarded include is skipped and reported.
 *
 * Secrets are never read: only host connection facts.
 *
 * @module dsh-remote-dev/ssh-config
 */
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

/** Hosts offered for import, capped to keep the settings list light. */
export const MAX_IMPORTED_HOSTS = 200

/** Keywords this module reads. */
const KEYS = Object.freeze({
  hostname: 'hostname',
  user: 'user',
  port: 'port',
  identityfile: 'identityFile',
  proxyjump: 'proxyJump',
  proxycommand: 'proxyCommand',
})

/**
 * Default path of the user's SSH config.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {string} [home]
 * @returns {string}
 */
export function sshConfigPath(env = process.env, home = homedir()) {
  const configured = typeof env?.DSH_SSH_CONFIG === 'string' ? env.DSH_SSH_CONFIG.trim() : ''
  return configured !== '' ? configured : join(home, '.ssh', 'config')
}

/**
 * Strip surrounding quotes from one value.
 *
 * @param {string} value
 * @returns {string}
 */
function unquote(value) {
  const text = String(value ?? '').trim()
  if (text.length >= 2 && ((text.startsWith('"') && text.endsWith('"')) || (text.startsWith("'") && text.endsWith("'")))) {
    return text.slice(1, -1)
  }
  return text
}

/**
 * Split one config line into a keyword and a value.
 *
 * @param {string} line
 * @returns {{keyword: string, value: string}|null}
 */
function parseLine(line) {
  const text = line.trim()
  if (text === '' || text.startsWith('#')) return null
  const match = /^([A-Za-z]+)(?:\s*=\s*|\s+)(.*)$/u.exec(text)
  if (match === null) {
    const keywordOnly = /^([A-Za-z]+)$/u.exec(text)
    return keywordOnly === null ? null : { keyword: keywordOnly[1].toLowerCase(), value: '' }
  }
  return { keyword: match[1].toLowerCase(), value: unquote(match[2]) }
}

/**
 * Parse one SSH config text.
 *
 * @param {string} text
 * @returns {{hosts: object[], skippedIncludes: string[], warnings: string[]}}
 */
export function parseSshConfig(text) {
  const hosts = []
  const skippedIncludes = []
  const warnings = []
  /** @type {{patterns: string[], values: object}|null} */
  let block = { patterns: [], values: {} }
  const blocks = [block]

  const applyValue = (target, keyword, value) => {
    const field = KEYS[keyword]
    if (field === undefined) return
    if (Object.prototype.hasOwnProperty.call(target, field)) return
    target[field] = value
  }

  for (const rawLine of String(text).split('\n')) {
    const parsed = parseLine(rawLine.replace(/\r$/u, ''))
    if (parsed === null) continue
    if (parsed.keyword === 'host') {
      const patterns = parsed.value.split(/\s+/u).filter((part) => part !== '')
      block = { patterns, values: {} }
      blocks.push(block)
      continue
    }
    if (parsed.keyword === 'match') {
      // `Match` blocks are conditional; importing them as unconditional hosts
      // would misstate the connection, so they are dropped with a warning.
      warnings.push('Match block skipped')
      block = { patterns: [], values: {} }
      blocks.push(block)
      continue
    }
    if (parsed.keyword === 'include') continue
    applyValue(block.values, parsed.keyword, parsed.value)
  }

  // Build each concrete alias. A value is taken from the first block (in file
  // order) whose patterns match the alias, which mirrors OpenSSH's first-match.
  const seen = new Set()
  for (const candidate of blocks) {
    for (const alias of candidate.patterns) {
      if (alias === '' || alias.includes('*') || alias.includes('?') || alias.startsWith('!')) continue
      if (seen.has(alias)) continue
      seen.add(alias)
      const values = {}
      for (const current of blocks) {
        if (!matchesAlias(current.patterns, alias)) continue
        for (const [field, value] of Object.entries(current.values)) {
          if (!Object.prototype.hasOwnProperty.call(values, field)) values[field] = value
        }
      }
      hosts.push({
        alias,
        hostname: values.hostname ?? alias,
        user: values.user ?? '',
        port: values.port ?? '',
        identityFile: values.identityFile ?? '',
        proxyJump: values.proxyJump ?? '',
        proxyCommand: values.proxyCommand ?? '',
      })
      if (hosts.length >= MAX_IMPORTED_HOSTS) return { hosts, skippedIncludes, warnings }
    }
  }
  return { hosts, skippedIncludes, warnings }
}

/**
 * Whether one Host-pattern list matches an alias (exact names only here).
 *
 * @param {string[]} patterns
 * @param {string} alias
 * @returns {boolean}
 */
function matchesAlias(patterns, alias) {
  if (patterns.length === 0) return true
  let matched = false
  for (const pattern of patterns) {
    if (pattern.startsWith('!')) {
      if (globMatch(pattern.slice(1), alias)) return false
      continue
    }
    if (globMatch(pattern, alias)) matched = true
  }
  return matched
}

/**
 * Minimal glob (`*`, `?`) match.
 *
 * @param {string} pattern
 * @param {string} value
 * @returns {boolean}
 */
function globMatch(pattern, value) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/gu, '\\$&').replace(/\*/gu, '.*').replace(/\?/gu, '.')
  return new RegExp('^' + escaped + '$', 'u').test(value)
}

/**
 * Read and parse the SSH config file.
 *
 * @param {{file?: string, env?: NodeJS.ProcessEnv, home?: string}} [options]
 * @returns {Promise<{file: string, exists: boolean, hosts: object[], warnings: string[], skippedIncludes: string[]}>}
 */
export async function readSshConfigHosts(options = {}) {
  const file = options.file ?? sshConfigPath(options.env, options.home)
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { file, exists: false, hosts: [], warnings: [], skippedIncludes: [] }
    }
    throw error
  }
  const skippedIncludes = []
  const expanded = await expandIncludes(file, text, 0, skippedIncludes)
  const parsed = parseSshConfig(expanded)
  return { file, exists: true, ...parsed, skippedIncludes }
}

/**
 * Inline literal `Include` files so `Host` order stays faithful.
 *
 * @param {string} file - current config path.
 * @param {string} text - its text.
 * @param {number} depth
 * @param {string[]} skipped - wildcard/short includes that were not expanded.
 * @returns {Promise<string>}
 */
async function expandIncludes(file, text, depth, skipped) {
  if (depth > 5) return text
  const out = []
  for (const rawLine of String(text).split('\n')) {
    const parsed = parseLine(rawLine.replace(/\r$/u, ''))
    if (parsed !== null && parsed.keyword === 'include') {
      const target = resolveInclude(file, parsed.value)
      if (target === undefined) {
        skipped.push(parsed.value)
        continue
      }
      try {
        const included = await readFile(target, 'utf8')
        out.push(await expandIncludes(target, included, depth + 1, skipped))
      } catch {
        skipped.push(parsed.value)
      }
      continue
    }
    out.push(rawLine)
  }
  return out.join('\n')
}

/**
 * Resolve an include target relative to the config file's directory.
 *
 * @param {string} file - the config path.
 * @param {string} include - the raw include value.
 * @returns {string|undefined} absolute path, or undefined when it cannot be read safely.
 */
export function resolveInclude(file, include) {
  const text = String(include ?? '').trim()
  if (text === '' || /[*?[]/u.test(text)) return undefined
  if (text.startsWith('~/')) return join(homedir(), text.slice(2))
  if (isAbsolute(text)) return text
  return join(dirname(file), text)
}
