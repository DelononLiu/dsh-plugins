/**
 * File operations on a remote device, implemented over one-shot shell scripts.
 *
 * Why not the fs seam: the fs service on this DSH line has no cross-device
 * provider route that works from a Windows host into an SSH target, and the
 * search tools are backed by a local binary. Running `head`/`base64`/`sha256sum`
 * on the far side is the smallest honest implementation, and it keeps the
 * policy story explicit: these calls are remote operations.
 *
 * Payloads travel as base64 (stdin for writes), so quotes, newlines and
 * non-UTF-8 bytes can never change the meaning of a path or of file content.
 *
 * @module dsh-remote-dev/fsops
 */
import { createHash } from 'node:crypto'
import { buildReadScript, parseRead } from './scripts.js'

/** Default upper bound for one read (bytes). */
export const DEFAULT_MAX_FILE_BYTES = 2 * 1024 * 1024

/**
 * Quote one value for a POSIX shell.
 *
 * @param {string} value
 * @returns {string}
 */
export function shellQuote(value) {
  return "'" + String(value ?? '').replace(/'/gu, `'\\''`) + "'"
}

/**
 * @param {string} value
 * @returns {string}
 */
function base64Word(value) {
  return Buffer.from(String(value ?? ''), 'utf8').toString('base64')
}

/**
 * Read one text file.
 *
 * @param {(script: string, options: object) => Promise<object>} run - executor
 * @param {{path: string, maxBytes?: number, timeoutMs?: number}} request
 * @returns {Promise<{text: string, truncated: boolean, bytes: number, sha256: string}>}
 */
export async function readText(run, { path, maxBytes = DEFAULT_MAX_FILE_BYTES, timeoutMs = 30_000 }) {
  const cap = Math.max(1_024, Number(maxBytes) || DEFAULT_MAX_FILE_BYTES)
  const result = await run(buildReadScript(path, cap), { timeoutMs })
  if (result?.ok !== true) {
    throw new Error('cannot read ' + path + ': ' + (detailOf(result) || 'exit code ' + String(result?.code ?? '?')))
  }
  const parsed = parseRead(result.stdout)
  if (parsed === null) throw new Error('cannot read ' + path + ': unrecognized remote output')
  const bytes = Buffer.from(parsed.base64, 'base64')
  const truncated = parsed.size > cap
  return {
    text: bytes.toString('utf8'),
    truncated,
    bytes: bytes.length,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

/**
 * Atomically write one text file.
 *
 * Writes a sibling temp file, then renames it over the target, so a reader never
 * observes a half-written file. With `expectedSha256`, the write is refused when
 * the file changed since it was read (exit 73 on the far side).
 *
 * @param {(script: string, options: object) => Promise<object>} run
 * @param {{path: string, text: string, expectedSha256?: string, timeoutMs?: number}} request
 * @returns {Promise<{ok: boolean, code?: string, current?: string, bytes: number, sha256: string}>}
 */
export async function writeText(run, { path, text, expectedSha256 = '', timeoutMs = 30_000, createParents = false }) {
  const target = base64Word(path)
  const expected = String(expectedSha256 ?? '')
  if (expected !== '' && !/^[0-9a-f]{64}$/u.test(expected)) {
    throw new Error('expectedSha256 must be 64 lowercase hex characters')
  }
  const lines = [
    'target="$(printf %s ' + shellQuote(target) + ' | base64 -d)"',
    'case "$target" in /*) ;; *) exit 2 ;; esac',
    'dir=$(dirname -- "$target") || exit 1',
    ...(createParents === true ? ['mkdir -p -- "$dir" || exit 1'] : []),
    '[ -d "$dir" ] || exit 3',
    't=$(mktemp "$dir/.dsh-remote-dev.XXXXXX") || exit 1',
    "trap 'rm -f -- \"$t\"' EXIT",
    'base64 -d > "$t" || exit 1',
    'if [ -e "$target" ]; then chmod --reference="$target" -- "$t" 2>/dev/null || true; fi',
  ]
  if (expected !== '') {
    lines.push(
      'current=$(sha256sum -- "$target" 2>/dev/null | cut -d" " -f1)',
      'if [ "$current" != ' + shellQuote(expected) + ' ]; then printf "%s\\n" "$current"; exit 73; fi',
    )
  }
  lines.push('mv -fT -- "$t" "$target" || exit 1', 'sha256sum -- "$target" | cut -d" " -f1')
  const result = await run(lines.join('\n'), { timeoutMs, input: Buffer.from(String(text), 'utf8').toString('base64') })
  if (result?.code === 73) {
    const current = String(result.stdout ?? '').trim()
    return { ok: false, code: 'stale', current, bytes: 0, sha256: current }
  }
  if (result?.ok !== true) {
    throw new Error('cannot write ' + path + ': ' + (detailOf(result) || 'exit code ' + String(result?.code ?? '?')))
  }
  return {
    ok: true,
    bytes: Buffer.byteLength(String(text), 'utf8'),
    sha256: String(result.stdout ?? '').trim(),
  }
}

/**
 * Replace a string in a remote file under a best-effort sha256 fence.
 *
 * @param {(script: string, options: object) => Promise<object>} run
 * @param {{path: string, oldString: string, newString: string, replaceAll?: boolean,
 *          maxBytes?: number, timeoutMs?: number}} request
 * @returns {Promise<{ok: boolean, code?: string, current?: string, bytes: number,
 *          sha256: string, replacements: number}>}
 */
export async function editText(run, {
  path, oldString, newString, replaceAll = false,
  maxBytes = DEFAULT_MAX_FILE_BYTES, timeoutMs = 30_000,
}) {
  if (typeof oldString !== 'string' || oldString === '') throw new Error('oldString must not be empty')
  const original = await readText(run, { path, maxBytes, timeoutMs })
  if (original.truncated) {
    throw new Error('file is larger than the configured maxFileBytes; edit it on the remote host instead')
  }
  const occurrences = original.text.split(oldString).length - 1
  if (occurrences === 0) throw new Error('oldString was not found in ' + path)
  if (occurrences > 1 && !replaceAll) {
    throw new Error('oldString appears ' + String(occurrences) + ' times in ' + path
      + '; pass replaceAll: true or use a unique string')
  }
  if (createHash('sha256').update(original.text, 'utf8').digest('hex') !== original.sha256) {
    throw new Error('file is not valid UTF-8; edit it on the remote host instead')
  }
  const updated = replaceAll
    ? original.text.split(oldString).join(newString)
    : original.text.replace(oldString, () => newString)
  const written = await writeText(run, { path, text: updated, expectedSha256: original.sha256, timeoutMs })
  return { ...written, replacements: replaceAll ? occurrences : 1 }
}

/**
 * First useful line of a failed executor result.
 *
 * @param {object} result
 * @returns {string}
 */
function detailOf(result) {
  return String(result?.stderr ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .slice(0, 3)
    .join(' · ')
}
