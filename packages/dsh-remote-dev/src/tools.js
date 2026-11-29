/**
 * Model-facing tools for remote devices: `rd_*`.
 *
 * Every tool takes a `device` (id or unique name, as `rd_devices` lists them)
 * and returns the same envelope `{ text, exitCode, timedOut, truncated, aborted }`.
 * `rd_bash` runs in a persistent per-(agent, device) shell, so `cd` and exported
 * variables survive between calls; the file tools run one-shot scripts, so they
 * never disturb that shell's working directory.
 *
 * The name prefix is short on purpose: these are the everyday remote tools and
 * every call shows them in the transcript.
 *
 * @module dsh-remote-dev/tools
 */
import { readText, writeText, editText } from './fsops.js'
import { buildListScript, parseListing, remoteParent } from './scripts.js'

/** Uniform result schema (the DSH output-schema check needs a supported subset). */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', description: 'Model-facing rendering of the result.' },
    exitCode: { type: 'number', description: 'Remote exit code; -1 when the call could not run.' },
    timedOut: { type: 'boolean' },
    truncated: { type: 'boolean' },
    aborted: { type: 'boolean' },
  },
  required: ['text', 'exitCode', 'timedOut', 'truncated', 'aborted'],
}

/**
 * Build one result envelope.
 *
 * @param {{text: string, exitCode?: number, timedOut?: boolean, truncated?: boolean, aborted?: boolean}} input
 * @returns {{text: string, exitCode: number, timedOut: boolean, truncated: boolean, aborted: boolean}}
 */
export function envelope({ text, exitCode = 0, timedOut = false, truncated = false, aborted = false }) {
  return { text, exitCode, timedOut, truncated, aborted }
}

/** Shared render hook: the envelope's text is the model-facing output. */
export const renderEnvelope = (_args, value) => [{ type: 'text', text: String(value?.text ?? '') }]

/**
 * Clamp a requested deadline.
 *
 * @param {unknown} requested
 * @param {number} fallback
 * @returns {number}
 */
export function clampTimeout(requested, fallback) {
  if (requested === undefined || requested === null) return fallback
  if (!Number.isFinite(Number(requested))) return fallback
  return Math.min(Math.max(Math.trunc(Number(requested)), 1_000), 24 * 60 * 60 * 1000)
}

/**
 * Resolve the `device` argument: an id, or a unique device name.
 *
 * @param {object} store - device store.
 * @param {unknown} value
 * @returns {Promise<object>}
 * @throws {Error} when no device matches or the name is ambiguous.
 */
export async function resolveDevice(store, value) {
  const key = typeof value === 'string' ? value.trim() : ''
  if (key === '') throw new Error('device is required: pass the id or name from rd_devices')
  const devices = await store.list()
  const byId = devices.find((device) => device.id === key)
  if (byId !== undefined) return byId
  const byName = devices.filter((device) => device.name === key)
  if (byName.length === 1) return byName[0]
  if (byName.length > 1) throw new Error('device name "' + key + '" is ambiguous; use the id')
  throw new Error('unknown device "' + key + '"; call rd_devices for the configured devices')
}

/**
 * Describe one device's target for listings.
 *
 * @param {object} device
 * @returns {string}
 */
function describeTarget(device) {
  if (device.protocol === 'ssh') {
    return device.ssh.host + (device.ssh.port === '' ? '' : ':' + device.ssh.port)
  }
  const distro = device.wsl.distro === '' ? 'default distro' : device.wsl.distro
  return 'WSL ' + distro + (device.wsl.user === '' ? '' : ' as ' + device.wsl.user)
}

/**
 * @param {object} result - shell pool run result.
 * @param {number} timeoutMs
 * @returns {string}
 */
export function formatRun(result, timeoutMs) {
  const parts = []
  if (typeof result.stdout === 'string' && result.stdout !== '') parts.push(result.stdout.replace(/\n$/u, ''))
  if (typeof result.stderr === 'string' && result.stderr !== '') parts.push('[stderr]\n' + result.stderr.replace(/\n$/u, ''))
  if (result.timedOut === true) {
    parts.push('[timed out after ' + String(result.timeoutMs ?? timeoutMs) + 'ms; the shell was killed]')
  } else if (result.aborted === true) {
    parts.push('[aborted]')
  }
  parts.push('[exit code: ' + String(result.exitCode ?? -1) + ']')
  if (result.shellRestarted === true) {
    parts.push('[note: the previous persistent shell had exited; a new shell was started, so earlier `cd`/exports are gone]')
  }
  return parts.filter((part) => part !== '').join('\n')
}

/**
 * The `rd_bash` tool.
 *
 * @param {{pool: object, config: object}} deps
 */
function bashTool({ pool, store, config }) {
  return {
    name: 'rd_bash',
    description: [
      'Run a command in a persistent bash shell on a remote device (SSH or WSL).',
      'Pass `device` (id or name from rd_devices). The shell is persistent per',
      'conversation and device: `cd`, exported variables and functions survive',
      'between calls, so use absolute paths or an explicit `cd` when you need a',
      'known directory. Send POSIX shell syntax, not PowerShell.',
      'stdout and stderr are returned, followed by `[exit code: N]`.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        device: { type: 'string', description: 'Device id or name from rd_devices.' },
        command: { type: 'string', description: 'Bash command to run on the remote device.' },
        description: { type: 'string', description: 'Short human label for this call.' },
        workdir: { type: 'string', description: 'Absolute remote directory for this call; the shell keeps the resulting cwd for later calls.' },
        timeoutMs: { type: 'number', description: 'Deadline in milliseconds (default ' + String(config.timeoutMs) + ').' },
      },
      required: ['device', 'command', 'description'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    presentCall: (args) => ({ card: 'terminal', title: String(args.description ?? 'rd_bash'), cwd: args.workdir }),
    presentResult: (_args, value) => ({ card: 'terminal', output: value.text, exitCode: value.exitCode }),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const device = await resolveDevice(store, args.device)
      const agentId = typeof exec?.agent?.id === 'string'
        ? exec.agent.id
        : typeof exec?.agent?.session?.id === 'string' ? exec.agent.session.id : ''
      if (agentId === '') {
        return envelope({
          exitCode: -1,
          text: 'rd_bash needs an owning session: it keeps one persistent shell per conversation and device.',
        })
      }
      const timeoutMs = clampTimeout(args.timeoutMs, config.timeoutMs)
      const result = await pool.run(agentId, device, {
        command: String(args.command),
        workdir: typeof args.workdir === 'string' && args.workdir !== '' ? args.workdir : undefined,
        timeoutMs,
        signal: exec?.signal,
      })
      return envelope({
        text: formatRun(result, timeoutMs),
        exitCode: typeof result.exitCode === 'number' ? result.exitCode : -1,
        timedOut: result.timedOut === true,
        aborted: result.aborted === true,
      })
    },
  }
}

/**
 * The `rd_read` tool.
 *
 * @param {{runner: object, store: object, config: object}} deps
 */
function readTool({ runner, store, config }) {
  return {
    name: 'rd_read',
    description: [
      'Read a text file from a remote device by absolute POSIX path (for example',
      '`/home/me/project/src/app.js`). Pass `device` (id or name from rd_devices).',
      '`offset` (0-based) and `limit` select a line window; the default reads the',
      'whole file up to the configured size cap.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        device: { type: 'string', description: 'Device id or name from rd_devices.' },
        path: { type: 'string', description: 'Absolute POSIX path to read.' },
        offset: { type: 'number', description: '0-based first line to return.' },
        limit: { type: 'number', description: 'Maximum number of lines to return.' },
      },
      required: ['device', 'path'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args) {
      const device = await resolveDevice(store, args.device)
      const original = await readText((script, options) => runner.runDevice(device, script, options), {
        path: String(args.path),
        maxBytes: config.maxFileBytes,
        timeoutMs: config.fileTimeoutMs,
      })
      let text = original.text
      if (args.offset !== undefined || args.limit !== undefined) {
        const lines = text.split('\n')
        const offset = Math.max(0, Math.trunc(Number(args.offset ?? 0)))
        const limit = args.limit === undefined ? lines.length : Math.max(0, Math.trunc(Number(args.limit)))
        text = lines.slice(offset, offset + limit).join('\n')
      }
      if (original.truncated) {
        text += '\n[truncated: file is larger than ' + String(config.maxFileBytes) + ' bytes; read it with rd_bash]'
      }
      return envelope({ text, truncated: original.truncated })
    },
  }
}

/**
 * The `rd_write` tool.
 *
 * @param {{runner: object, store: object, config: object}} deps
 */
function writeTool({ runner, store, config }) {
  return {
    name: 'rd_write',
    description: [
      'Create or overwrite a text file on a remote device, atomically, by absolute',
      'POSIX path. Pass `device` (id or name from rd_devices). `expectedSha256`',
      'refuses the write when the file changed since you read it. Parent',
      'directories are not created automatically; create them with rd_bash.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        device: { type: 'string', description: 'Device id or name from rd_devices.' },
        path: { type: 'string', description: 'Absolute POSIX path to write.' },
        content: { type: 'string', description: 'Full file content (UTF-8).' },
        expectedSha256: { type: 'string', description: 'Refuse the write unless the current file has this sha256.' },
      },
      required: ['device', 'path', 'content'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args) {
      const device = await resolveDevice(store, args.device)
      const written = await writeText((script, options) => runner.runDevice(device, script, options), {
        path: String(args.path),
        text: String(args.content),
        expectedSha256: typeof args.expectedSha256 === 'string' ? args.expectedSha256 : '',
        timeoutMs: config.fileTimeoutMs,
      })
      if (!written.ok) {
        return envelope({
          exitCode: 1,
          text: '[stale] ' + String(args.path) + ' changed since it was read (current sha256: '
            + (written.current === '' ? 'missing' : written.current) + '); re-read it and retry.',
        })
      }
      return envelope({
        text: 'Wrote ' + String(written.bytes) + ' bytes to ' + String(args.path) + '\nsha256: ' + written.sha256,
      })
    },
  }
}

/**
 * The `rd_edit` tool.
 *
 * @param {{runner: object, store: object, config: object}} deps
 */
function editTool({ runner, store, config }) {
  return {
    name: 'rd_edit',
    description: [
      'Replace a string in a remote file by absolute POSIX path. Pass `device`',
      '(id or name from rd_devices). `oldString` must be unique unless',
      '`replaceAll` is true. The read-modify-write uses a best-effort sha256 check',
      'before rename to detect stale content; it is not an atomic compare-and-swap.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        device: { type: 'string', description: 'Device id or name from rd_devices.' },
        path: { type: 'string', description: 'Absolute POSIX path to edit.' },
        oldString: { type: 'string', description: 'Exact text to replace (must occur once unless replaceAll).' },
        newString: { type: 'string', description: 'Replacement text.' },
        replaceAll: { type: 'boolean', description: 'Replace every occurrence instead of requiring a unique match.' },
      },
      required: ['device', 'path', 'oldString', 'newString'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args) {
      const device = await resolveDevice(store, args.device)
      const edited = await editText((script, options) => runner.runDevice(device, script, options), {
        path: String(args.path),
        oldString: String(args.oldString),
        newString: String(args.newString),
        replaceAll: args.replaceAll === true,
        maxBytes: config.maxFileBytes,
        timeoutMs: config.fileTimeoutMs,
      })
      if (!edited.ok) {
        return envelope({
          exitCode: 1,
          text: '[stale] ' + String(args.path) + ' changed since it was read (current sha256: '
            + (edited.current === '' ? 'missing' : edited.current) + '); re-read it and retry.',
        })
      }
      return envelope({
        text: 'Edited ' + String(args.path) + ' (' + String(edited.replacements) + ' replacement'
          + (edited.replacements === 1 ? '' : 's') + ')\nsha256: ' + edited.sha256,
      })
    },
  }
}

/**
 * The `rd_list` tool.
 *
 * @param {{runner: object, store: object, config: object}} deps
 */
function listTool({ runner, store, config }) {
  return {
    name: 'rd_list',
    description: [
      'List one directory on a remote device. Pass `device` (id or name from',
      'rd_devices). `path` is an absolute POSIX path; omit it to start at the',
      'device home. Directories come first, then files and links, each with size.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        device: { type: 'string', description: 'Device id or name from rd_devices.' },
        path: { type: 'string', description: 'Absolute POSIX directory; omit for the device home.' },
      },
      required: ['device'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args) {
      const device = await resolveDevice(store, args.device)
      const requested = typeof args.path === 'string' && args.path !== '' ? args.path : ''
      const result = await runner.runDevice(device, buildListScript(requested, config.maxListEntries), {
        timeoutMs: config.listTimeoutMs,
      })
      if (result.ok !== true) {
        return envelope({
          exitCode: typeof result.code === 'number' ? result.code : -1,
          text: 'cannot list ' + (requested === '' ? 'the device home' : requested) + ': '
            + (String(result.stderr ?? '').trim() || 'no detail'),
        })
      }
      const listing = parseListing(result.stdout)
      if (listing === null) {
        return envelope({ exitCode: 1, text: 'cannot list ' + (requested === '' ? 'the device home' : requested) + ': unrecognized output' })
      }
      const lines = [listing.path + (listing.user === '' ? '' : '  (' + listing.user + ')')]
      const parent = remoteParent(listing.path)
      if (parent !== null) lines.push('parent: ' + parent)
      for (const entry of listing.entries) {
        if (entry.kind === 'dir') lines.push('[dir]  ' + entry.name + '/')
        else if (entry.kind === 'link') lines.push('[link] ' + entry.name)
        else if (entry.kind === 'file') lines.push('[file] ' + entry.name + '  ' + String(entry.size) + ' B')
        else lines.push('[other] ' + entry.name)
      }
      if (listing.entries.length === 0) lines.push('(empty)')
      if (listing.truncated) lines.push('[truncated at ' + String(config.maxListEntries) + ' entries]')
      return envelope({ text: lines.join('\n'), truncated: listing.truncated })
    },
  }
}

/**
 * The `rd_devices` tool.
 *
 * @param {{store: object}} deps
 */
function devicesTool({ store }) {
  return {
    name: 'rd_devices',
    description: 'List the configured remote devices: id, name, protocol, target, default folder, and whether enabled. Use a device id (or unique name) with the other rd_* tools.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
      required: [],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute() {
      const devices = await store.list()
      if (devices.length === 0) {
        return envelope({ text: 'No remote devices are configured. Add one in Settings → Remote Development.' })
      }
      const lines = ['Remote devices:']
      for (const device of devices) {
        lines.push(
          '- ' + device.id + '  ' + device.name + '  [' + device.protocol + ']  ' + describeTarget(device)
          + (device.defaultPath === '' ? '' : '  default: ' + device.defaultPath)
          + (device.enabled === true ? '' : '  (disabled)'),
        )
      }
      return envelope({ text: lines.join('\n') })
    },
  }
}

/**
 * Build every `rd_*` tool.
 *
 * @param {{store: object, runner: object, pool: object, config: object}} deps
 * @returns {object[]}
 */
export function buildTools(deps) {
  return [
    devicesTool(deps),
    bashTool({ pool: deps.pool, store: deps.store, config: deps.config }),
    readTool(deps),
    writeTool(deps),
    editTool(deps),
    listTool(deps),
  ]
}
