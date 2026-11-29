/**
 * Remote POSIX scripts and their parsers.
 *
 * Every user-supplied path reaches the remote shell base64-encoded inside the
 * script, so a folder name can never change the command that runs. The scripts
 * emit `__RD_*__` marker lines carrying base64 payloads; parsers only accept
 * that shape.
 *
 * The scripts are POSIX/GNU (`find` is not used; `date -r`, `head -c` and
 * `base64` are coreutils). They never require write access and never follow a
 * path outside what the device operator asked for.
 *
 * @module dsh-remote-dev/scripts
 */

/** Marker prefix every payload line starts with. */
const MARKER = '__RD_'

/** Longest remote path accepted. */
export const MAX_PATH_LENGTH = 4096

/**
 * Encode one value as a single shell-safe base64 word body.
 *
 * @param {string} value
 * @returns {string}
 */
export function base64Word(value) {
  return Buffer.from(String(value ?? ''), 'utf8').toString('base64')
}

/**
 * Quote one base64 word for the shell (the alphabet carries no quote).
 *
 * @param {string} value
 * @returns {string}
 */
function bs64(value) {
  return "'" + base64Word(value) + "'"
}

/**
 * Whether a value is an accepted POSIX path: absolute, no NUL, no line breaks.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isRemotePath(value) {
  return typeof value === 'string'
    && value.startsWith('/')
    && value.length <= MAX_PATH_LENGTH
    && !value.includes('\0')
    && !/[\r\n]/u.test(value)
}

/**
 * Normalize a requested remote path; empty means "the device home directory".
 *
 * @param {unknown} value
 * @returns {string|null} normalized path, `''` for home, or null when rejected.
 */
export function normalizeRemotePath(value) {
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') return null
  if (value.length > MAX_PATH_LENGTH) return null
  if (value.includes('\0') || /[\r\n]/u.test(value)) return null
  if (value === '' || value === '.') return ''
  if (!value.startsWith('/')) return null
  const collapsed = value.replace(/\/{2,}/gu, '/').replace(/\/+$/u, '')
  return collapsed === '' ? '/' : collapsed
}

/**
 * Join one entry name to a listed directory.
 *
 * @param {string} dir - absolute directory.
 * @param {string} name - entry basename.
 * @returns {string}
 */
export function remoteJoin(dir, name) {
  return dir === '/' ? '/' + name : dir + '/' + name
}

/**
 * Parent of one absolute remote path, or null at the root.
 *
 * @param {string} path
 * @returns {string|null}
 */
export function remoteParent(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return null
  const normalized = path.replace(/\/+$/u, '')
  if (normalized === '' || normalized === '/') return null
  const index = normalized.lastIndexOf('/')
  return index <= 0 ? '/' : normalized.slice(0, index)
}

/**
 * Build the directory-listing script.
 *
 * @param {string} path - absolute directory, `''` for `$HOME`.
 * @param {number} maxEntries - entries emitted before a truncation marker.
 * @returns {string}
 */
export function buildListScript(path, maxEntries) {
  const dir = path === '' ? '$HOME' : '"$(printf %s ' + bs64(path) + ' | base64 -d)"'
  const limit = Math.max(1, Math.trunc(Number(maxEntries) || 500))
  return [
    'dir=' + dir,
    'case "$dir" in /*) ;; *) exit 2 ;; esac',
    'dir=${dir%/}; [ -n "$dir" ] || dir=/',
    '[ -d "$dir" ] || exit 3',
    "printf '__RD_PATH__%s\\n' \"$(printf %s \"$dir\" | base64 | tr -d '\\n')\"",
    "printf '__RD_HOME__%s\\n' \"$(printf %s \"$HOME\" | base64 | tr -d '\\n')\"",
    "printf '__RD_USER__%s\\n' \"$(printf %s \"$(id -un 2>/dev/null)\" | base64 | tr -d '\\n')\"",
    'n=0',
    'for entry in "$dir"/* "$dir"/.[!.]* "$dir"/..?*; do',
    '  [ -e "$entry" ] || [ -L "$entry" ] || continue',
    '  name=${entry##*/}',
    '  if [ -L "$entry" ]; then',
    '    if [ -d "$entry" ]; then kind=dir; else kind=link; fi',
    '  elif [ -d "$entry" ]; then kind=dir',
    '  elif [ -f "$entry" ]; then kind=file',
    '  else kind=other; fi',
    '  if [ "$kind" = "dir" ]; then size=0; else',
    "    size=$(wc -c < \"$entry\" 2>/dev/null | tr -d ' \\n'); [ -n \"$size\" ] || size=0",
    '  fi',
    "  mtime=$(date -r \"$entry\" +%s 2>/dev/null | tr -d ' \\n'); [ -n \"$mtime\" ] || mtime=0",
    '  n=$((n + 1))',
    '  if [ "$n" -gt ' + String(limit) + ' ]; then',
    "    printf '__RD_TRUNCATED__1\\n'",
    '    break',
    '  fi',
    "  printf '__RD_ENTRY__%s\\t%s\\t%s\\t%s\\n' \"$kind\" \"$size\" \"$mtime\" \"$(printf %s \"$name\" | base64 | tr -d '\\n')\"",
    'done',
  ].join('\n')
}

/**
 * Build the file-read script. At most `maxBytes` bytes are emitted, base64.
 *
 * @param {string} path - absolute file path.
 * @param {number} maxBytes - byte budget of the returned payload.
 * @returns {string}
 */
export function buildReadScript(path, maxBytes) {
  const limit = Math.max(1, Math.trunc(Number(maxBytes) || 65_536))
  return [
    'file="$(printf %s ' + bs64(path) + ' | base64 -d)"',
    'case "$file" in /*) ;; *) exit 2 ;; esac',
    '[ -f "$file" ] || exit 3',
    '[ -r "$file" ] || exit 4',
    "size=$(wc -c < \"$file\" 2>/dev/null | tr -d ' \\n'); [ -n \"$size\" ] || size=0",
    "printf '__RD_SIZE__%s\\n' \"$size\"",
    "head -c " + String(limit) + " -- \"$file\" 2>/dev/null | base64 | tr -d '\\n'",
    "printf '\\n'",
  ].join('\n')
}

/**
 * Build the stat script: size, mtime and whether the target is a directory.
 *
 * @param {string} path - absolute remote path.
 * @returns {string}
 */
export function buildStatScript(path) {
  return [
    'file="$(printf %s ' + bs64(path) + ' | base64 -d)"',
    'case "$file" in /*) ;; *) exit 2 ;; esac',
    '[ -e "$file" ] || [ -L "$file" ] || exit 3',
    'if [ -d "$file" ]; then printf "__RD_DIR__1\\n"; fi',
    "size=$(stat -Lc '%s' -- \"$file\" 2>/dev/null); [ -n \"$size\" ] || size=0",
    "mtime=$(stat -Lc '%Y' -- \"$file\" 2>/dev/null); [ -n \"$mtime\" ] || mtime=0",
    "printf '__RD_STAT__%s\\t%s\\n' \"$size\" \"$mtime\"",
  ].join('\n')
}

/**
 * Parse {@link buildStatScript}'s output.
 *
 * @param {string} stdout
 * @returns {{size: number, mtime: number, directory: boolean}|null}
 */
export function parseStat(stdout) {
  const text = String(stdout)
  const match = /__RD_STAT__(\d+)\t(\d+)/u.exec(text)
  if (match === null) return null
  return {
    size: Number.parseInt(match[1], 10),
    mtime: Number.parseInt(match[2], 10),
    directory: text.includes('__RD_DIR__1'),
  }
}

/**
 * Build the connection probe script.
 *
 * @returns {string}
 */
export function buildProbeScript() {
  return [
    "printf '__RD_USER__%s\\n' \"$(printf %s \"$(id -un 2>/dev/null)\" | base64 | tr -d '\\n')\"",
    "printf '__RD_HOST__%s\\n' \"$(printf %s \"$(uname -n 2>/dev/null)\" | base64 | tr -d '\\n')\"",
    "printf '__RD_HOME__%s\\n' \"$(printf %s \"$HOME\" | base64 | tr -d '\\n')\"",
    "printf '__RD_UNAME__%s\\n' \"$(printf %s \"$(uname -srm 2>/dev/null)\" | base64 | tr -d '\\n')\"",
    "printf '__RD_SHELL__%s\\n' \"$(printf %s \"$SHELL\" | base64 | tr -d '\\n')\"",
  ].join('\n')
}

/**
 * Decode the base64 payload of one marker line.
 *
 * @param {string} stdout
 * @param {string} name - marker name without the prefix, e.g. `PATH`.
 * @returns {string}
 */
function decodeMarker(stdout, name) {
  const prefix = MARKER + name + '__'
  for (const line of String(stdout).split('\n')) {
    if (!line.startsWith(prefix)) continue
    const payload = line.slice(prefix.length)
    try {
      return Buffer.from(payload, 'base64').toString('utf8')
    } catch {
      return ''
    }
  }
  return ''
}

/**
 * Parse one directory listing.
 *
 * @param {string} stdout
 * @returns {{path: string, home: string, user: string, truncated: boolean, entries: object[]}|null}
 */
export function parseListing(stdout) {
  const text = String(stdout)
  const path = decodeMarker(text, 'PATH')
  if (!isRemotePath(path)) return null
  const entries = []
  let truncated = false
  for (const line of text.split('\n')) {
    if (line === MARKER + 'TRUNCATED__1') {
      truncated = true
      continue
    }
    if (!line.startsWith(MARKER + 'ENTRY__')) continue
    const payload = line.slice((MARKER + 'ENTRY__').length)
    const parts = payload.split('\t')
    if (parts.length !== 4) continue
    const [kind, sizeRaw, mtimeRaw, nameB64] = parts
    if (!['dir', 'file', 'link', 'other'].includes(kind)) continue
    let name
    try {
      name = Buffer.from(nameB64, 'base64').toString('utf8')
    } catch {
      continue
    }
    if (name === '' || name.includes('\0')) continue
    const size = Number.parseInt(sizeRaw, 10)
    const mtime = Number.parseInt(mtimeRaw, 10)
    entries.push({
      name,
      kind,
      size: Number.isSafeInteger(size) && size >= 0 ? size : 0,
      mtime: Number.isSafeInteger(mtime) && mtime >= 0 ? mtime : 0,
      path: remoteJoin(path, name),
    })
  }
  entries.sort((left, right) => {
    const rank = { dir: 0, file: 1, link: 2, other: 3 }
    const byKind = (rank[left.kind] ?? 9) - (rank[right.kind] ?? 9)
    if (byKind !== 0) return byKind
    const leftName = left.name.toLowerCase()
    const rightName = right.name.toLowerCase()
    if (leftName !== rightName) return leftName < rightName ? -1 : 1
    return left.name < right.name ? -1 : left.name > right.name ? 1 : 0
  })
  return {
    path,
    home: decodeMarker(text, 'HOME'),
    user: decodeMarker(text, 'USER'),
    truncated,
    entries,
  }
}

/**
 * Parse one file read.
 *
 * @param {string} stdout
 * @returns {{size: number, base64: string}|null}
 */
export function parseRead(stdout) {
  const text = String(stdout)
  let size = -1
  const lines = text.split('\n')
  let sizeIndex = -1
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (!line.startsWith(MARKER + 'SIZE__')) continue
    const parsed = Number.parseInt(line.slice((MARKER + 'SIZE__').length), 10)
    if (Number.isSafeInteger(parsed) && parsed >= 0) {
      size = parsed
      sizeIndex = index
    }
    break
  }
  if (size < 0 || sizeIndex < 0) return null
  const payload = lines.slice(sizeIndex + 1).join('').replace(/\s+/gu, '')
  return { size, base64: payload }
}

/**
 * Parse one connection probe.
 *
 * @param {string} stdout
 * @returns {{user: string, host: string, home: string, uname: string, shell: string}|null}
 */
export function parseProbe(stdout) {
  const text = String(stdout)
  const user = decodeMarker(text, 'USER')
  const host = decodeMarker(text, 'HOST')
  if (host === '' && user === '') return null
  return {
    user,
    host,
    home: decodeMarker(text, 'HOME'),
    uname: decodeMarker(text, 'UNAME'),
    shell: decodeMarker(text, 'SHELL'),
  }
}

/**
 * First stderr line of a failed command, trimmed for display.
 *
 * @param {string} stderr
 * @returns {string}
 */
export function failureDetail(stderr) {
  const lines = String(stderr ?? '').split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return lines.length === 0 ? '' : lines.slice(0, 3).join(' · ')
}

/**
 * Explain one failed command in operator terms.
 *
 * @param {object} result - executor result.
 * @param {string} action - human-readable action, e.g. "list".
 * @returns {string}
 */
export function describeFailure(result, action) {
  if (result?.missing === true) return 'command not found: ' + (result.stderr ?? '')
  if (result?.timedOut === true) return action + ' timed out'
  const detail = failureDetail(result?.stderr)
  if (detail !== '') return detail
  return action + ' failed with exit code ' + String(result?.code ?? '?')
}
