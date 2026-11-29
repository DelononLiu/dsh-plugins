/**
 * Minimal, lossless frontmatter editing for Task files.
 *
 * The Task file is the contract, so this module never re-serializes a whole
 * frontmatter block: it parses the leading `---` block into ordered fields and
 * edits only the line it means to change. Unknown keys, comments, ordering and
 * line endings survive round trips.
 *
 * Supported YAML subset: `key: scalar`, single/double-quoted scalars, and
 * inline lists (`[a, b]`). Block scalars, anchors and multi-line values are
 * intentionally out of scope for v0; unsupported lines are preserved verbatim.
 *
 * All functions are pure (string in, string out).
 *
 * @module dsh-ai-project/src/frontmatter
 */

/** UTF-8 BOM accepted at byte 0 without being treated as content. */
const BOM = '\uFEFF'

/** Split into lines that keep their own EOL, so edits never rewrite untouched lines. */
function toLines(text) {
  return text.match(/[^\n]*\n|[^\n]+$/gu) ?? []
}

/** The line's text without its EOL. */
function lineText(line) {
  return line.replace(/\r?\n$/u, '')
}

/** The dominant EOL of a text, used only for inserted lines. */
function detectEol(text) {
  return text.includes('\r\n') ? '\r\n' : '\n'
}

/** Strip one matching pair of single or double quotes from a scalar. */
function unquote(value) {
  const trimmed = value.trim()
  if (trimmed.length < 2) return trimmed
  const first = trimmed[0]
  const last = trimmed.at(-1)
  if ((first === '"' || first === "'") && first === last) {
    const pattern = first === '"' ? /\\"/gu : /\\'/gu
    return trimmed.slice(1, -1).replace(pattern, first)
  }
  return trimmed
}

/**
 * Parse the leading frontmatter block.
 *
 * @param {string} text - complete Task file text.
 * @returns {{
 *   present: boolean,
 *   fields: Map<string, string>,
 *   keys: string[],
 *   body: string,
 *   eol: string,
 *   closeLine: number,
 * }} Parsed view. `fields` keeps insertion order via `keys`; `body` is the
 * text after the closing fence (or the whole text when absent). Duplicate keys
 * are last-wins while the first insertion position is kept.
 */
export function parseFrontmatter(text) {
  const source = typeof text === 'string' ? text : ''
  const eol = detectEol(source)
  const lines = toLines(source)
  const first = lines.length > 0 ? lineText(lines[0]) : ''
  const firstBody = first.startsWith(BOM) ? first.slice(BOM.length) : first
  if (firstBody !== '---') {
    return { present: false, fields: new Map(), keys: [], body: source, eol, closeLine: -1 }
  }

  let closeLine = -1
  for (let i = 1; i < lines.length; i += 1) {
    const content = lineText(lines[i])
    if (content === '---' || content === '...') {
      closeLine = i
      break
    }
  }
  if (closeLine === -1) {
    // An unterminated fence is not frontmatter: treat the file as plain text
    // rather than silently dropping its first lines.
    return { present: false, fields: new Map(), keys: [], body: source, eol, closeLine: -1 }
  }

  const fields = new Map()
  const keys = []
  for (let i = 1; i < closeLine; i += 1) {
    const content = lineText(lines[i])
    if (content.trim() === '' || content.trimStart().startsWith('#')) continue
    const match = /^([A-Za-z0-9_-]+)[ \t]*:[ \t]*(.*)$/u.exec(content)
    if (match === null) continue
    const key = match[1]
    if (!fields.has(key)) keys.push(key)
    fields.set(key, unquote(match[2]))
  }

  return {
    present: true,
    fields,
    keys,
    body: lines.slice(closeLine + 1).join(''),
    eol,
    closeLine,
  }
}

/**
 * Normalize a frontmatter scalar list (`[a, b]` or `a, b`) into strings.
 *
 * @param {string | undefined} value - raw field value.
 * @returns {string[]} trimmed, non-empty members.
 */
export function parseList(value) {
  if (typeof value !== 'string') return []
  const inner = value.trim().replace(/^\[/u, '').replace(/\]$/u, '')
  return inner
    .split(',')
    .map(part => unquote(part))
    .filter(part => part.length > 0)
}

/**
 * Replace one frontmatter field in place, keeping every other line verbatim.
 *
 * When the block is absent a new block is prepended. When the key is absent
 * the line is inserted just before the closing fence.
 *
 * @param {string} text - complete Task file text.
 * @param {string} key - frontmatter key.
 * @param {string} value - new scalar value (already rendered).
 * @returns {string} edited text.
 */
export function setField(text, key, value) {
  const source = typeof text === 'string' ? text : ''
  const parsed = parseFrontmatter(source)
  const rendered = String(value)

  if (!parsed.present) {
    return `---${parsed.eol}${key}: ${rendered}${parsed.eol}---${parsed.eol}${parsed.eol}${source}`
  }

  const lines = toLines(source)
  for (let i = 1; i < parsed.closeLine; i += 1) {
    const content = lineText(lines[i])
    const match = /^([A-Za-z0-9_-]+)[ \t]*:/u.exec(content)
    if (match !== null && match[1] === key) {
      const eol = lines[i].endsWith('\r\n') ? '\r\n' : lines[i].endsWith('\n') ? '\n' : ''
      lines[i] = `${key}: ${rendered}${eol}`
      return lines.join('')
    }
  }

  lines.splice(parsed.closeLine, 0, `${key}: ${rendered}${parsed.eol}`)
  return lines.join('')
}

/**
 * Append a level-2 section, separated by one blank line.
 *
 * @param {string} text - complete Task file text.
 * @param {string} heading - section heading without `##`.
 * @param {string} body - Markdown body of the section.
 * @returns {string} edited text.
 */
export function appendSection(text, heading, body) {
  const source = typeof text === 'string' ? text : ''
  const eol = detectEol(source)
  const content = String(body).trimEnd()
  let base = source
  if (base.length > 0 && !base.endsWith('\n')) base += eol
  if (base.length > 0 && !base.endsWith(`${eol}${eol}`) && !base.endsWith('\n\n')) base += eol
  return `${base}## ${heading}${eol}${eol}${content}${eol}`
}

/**
 * Return a level-2 section body, without its heading.
 *
 * The section ends at the next `## ` heading (or EOF), which keeps nested
 * `###` headings and fenced blocks inside the section body.
 *
 * @param {string} body - Markdown text after the frontmatter.
 * @param {string} heading - exact heading text without `##`.
 * @returns {string | undefined} section body, or undefined when absent.
 */
export function section(body, heading) {
  if (typeof body !== 'string') return undefined
  const lines = body.split(/\r?\n/u)
  const wanted = new RegExp(`^##[ \\t]+${escapeRegExp(heading)}[ \\t]*$`, 'u')
  let start = -1
  for (let i = 0; i < lines.length; i += 1) {
    if (wanted.test(lines[i])) {
      start = i + 1
      break
    }
  }
  if (start === -1) return undefined
  let end = lines.length
  for (let i = start; i < lines.length; i += 1) {
    if (/^##[ \t]+/u.test(lines[i])) {
      end = i
      break
    }
  }
  return lines.slice(start, end).join('\n').trim()
}

/** Escape a literal string for use inside a regular expression. */
function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}
