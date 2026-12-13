/**
 * Tools for the `remote-ssh` agent preset: the standard names a session expects
 * from its own world (`bash`, `read`, `write`, `edit`, `grep`, `glob`), backed
 * by the device its mount cwd names.
 *
 * Nothing here is registered globally: a preset mounts this module in its own
 * scope, so a remote session gets these names while an ordinary local session
 * keeps the host's own tools untouched. The preset is device-agnostic; the
 * session cwd (`…/<mountRoot>/<deviceId>/<remote path>`) selects the device.
 *
 * @module dsh-remote-dev/world-tools
 */
import { editText, readText, shellQuote, writeText } from './fsops.js'
import { runHostCommand } from './host-exec.js'
import { globFiles, grepFiles, renderGlob, renderGrep } from './search.js'
import { clampTimeout, envelope, formatRun, renderEnvelope } from './tools.js'
import { resolveRemotePath, resolveRemoteWorkdir, resolveWorldContext } from './world-paths.js'

/** Same uniform envelope as the host-wide tools. */
const OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    text: { type: 'string', description: 'Model-facing rendering of the result.' },
    exitCode: { type: 'number' },
    timedOut: { type: 'boolean' },
    truncated: { type: 'boolean' },
    aborted: { type: 'boolean' },
  },
  required: ['text', 'exitCode', 'timedOut', 'truncated', 'aborted'],
}

/**
 * Resolve the device context for one call.
 *
 * @param {{store: object, config: object}} deps
 * @param {object|undefined} exec
 * @returns {Promise<object>}
 */
async function contextFor(deps, exec) {
  const context = await resolveWorldContext(deps.store, deps.config, exec)
  return { ...context, config: deps.config }
}

/**
 * A per-device adapter matching the `{runOnce}` shape `fsops`/`search` expect.
 *
 * @param {{runner: object}} deps
 * @param {object} device
 * @returns {{runOnce: (request: object) => Promise<object>}}
 */
function engineFor(deps, device) {
  return {
    runOnce: (request) => {
      const command = request?.workdir === undefined || request.workdir === ''
        ? String(request.command ?? '')
        : 'cd -- ' + shellQuote(request.workdir) + ' || exit 1; ' + String(request.command ?? '')
      return deps.runner.runDevice(device, command, {
        timeoutMs: request?.timeoutMs,
        input: request?.input,
      }).then((result) => ({
        stdout: result.stdout,
        stderr: result.stderr,
        exitCode: result.code,
        timedOut: result.timedOut === true,
        aborted: false,
        truncated: false,
        missing: result.missing === true,
      }))
    },
  }
}

/**
 * Build the preset-scope tool set.
 *
 * @param {{store: object, runner: object, pool: object, config: object}} deps
 * @returns {object[]}
 */
export function buildWorldTools(deps) {
  return [
    bashTool(deps),
    readTool(deps),
    writeTool(deps),
    editTool(deps),
    grepTool(deps),
    globTool(deps),
    hostExecTool(deps),
  ]
}

/**
 * `host_exec` — one shell command on the machine running DSH.
 *
 * The remote-world preset replaces every filesystem and shell tool with device
 * bindings, so there is otherwise no way to touch the host (for example a
 * Windows desktop that drives a WSL device). This tool is that escape hatch; it
 * starts in the host home rather than the session workspace because the mount
 * path is an empty mirror.
 *
 * @param {{config: object}} deps
 */
function hostExecTool({ config }) {
  return {
    name: 'host_exec',
    description: [
      'Run a shell command on the HOST machine (the computer running DSH), not on',
      'this session\'s remote device. Use it for host-only work: opening local',
      'apps, running Windows/POSIX host tooling, inspecting the host filesystem.',
      'The session workspace is a remote tree mounted as an empty local mirror,',
      'so pass an absolute HOST path in `workdir` when the command needs one;',
      'the default working directory is the host home. Output is capped at 256 KiB',
      'and the command is killed at the deadline. stdout and stderr are followed',
      'by `[exit code: N]`.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        command: { type: 'string', description: 'Shell command to run on the host.' },
        description: { type: 'string', description: 'Short human label for this call.' },
        workdir: {
          type: 'string',
          description: 'Absolute HOST directory to start in (default: the host home directory).',
        },
        timeoutMs: { type: 'number', description: 'Deadline in milliseconds (default ' + String(config.timeoutMs) + ').' },
      },
      required: ['command', 'description'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    presentCall: (args) => ({ card: 'terminal', title: String(args.description ?? 'host_exec'), cwd: args.workdir }),
    presentResult: (_args, value) => ({ card: 'terminal', output: value.text, exitCode: value.exitCode }),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const timeoutMs = clampTimeout(args.timeoutMs, config.timeoutMs)
      const result = await runHostCommand({
        command: String(args.command ?? ''),
        workdir: args.workdir,
        timeoutMs,
        signal: exec?.signal,
      })
      return envelope({
        text: formatRun(result, timeoutMs) + (result.truncated ? '\n[note: output truncated at 256 KiB]' : ''),
        exitCode: result.exitCode,
        timedOut: result.timedOut,
        aborted: result.aborted,
        truncated: result.truncated,
      })
    },
  }
}

/** `bash` — persistent bash on the session's device. */
function bashTool({ store, pool, config }) {
  return {
    name: 'bash',
    description: [
      'Run a bash command on the remote device that holds this session.',
      'It is a real remote bash: send POSIX shell syntax, not PowerShell.',
      'The shell is persistent per session and device: `cd`, exported variables',
      'and functions survive between calls, so use absolute paths or an explicit',
      '`cd`. The first command starts in the session workspace (the remote',
      'directory this session was opened on). stdout and stderr are followed by',
      '`[exit code: N]`.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        command: { type: 'string', description: 'Bash command to run on the remote device.' },
        description: { type: 'string', description: 'Short human label for this call.' },
        workdir: {
          type: 'string',
          description: 'Remote directory for this call and the rest of the session; a session mount path is translated.',
        },
        timeoutMs: { type: 'number', description: 'Deadline in milliseconds (default ' + String(config.timeoutMs) + ').' },
      },
      required: ['command', 'description'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    presentCall: (args) => ({ card: 'terminal', title: String(args.description ?? 'bash'), cwd: args.workdir }),
    presentResult: (_args, value) => ({ card: 'terminal', output: value.text, exitCode: value.exitCode }),
    isConcurrencySafe: () => false,
    async execute(args, exec) {
      const context = await contextFor({ store, config }, exec)
      const agentId = typeof exec?.agent?.id === 'string' ? exec.agent.id : ''
      if (agentId === '') throw new Error('bash needs an owning session')
      const explicit = typeof args.workdir === 'string' && args.workdir !== ''
      const workdir = explicit
        ? resolveRemoteWorkdir(args.workdir, context)
        : (pool.has(agentId, context.device) ? undefined : context.remoteWorkspace)
      const timeoutMs = clampTimeout(args.timeoutMs, config.timeoutMs)
      const result = await pool.run(agentId, context.device, {
        command: String(args.command),
        workdir,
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

/** `read` — read a remote text file. */
function readTool({ store, runner, config }) {
  return {
    name: 'read',
    description: [
      'Read a text file on the remote device by absolute POSIX path (for example',
      '`/home/me/project/src/app.js`); a local session mount path is translated.',
      'Paths relative to the session workspace are accepted. `offset` (0-based) and',
      '`limit` select a line window; the default reads the whole file up to the',
      'configured size cap.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'Remote POSIX path, or a path relative to the session workspace.' },
        offset: { type: 'number', description: '0-based first line to return.' },
        limit: { type: 'number', description: 'Maximum number of lines to return.' },
      },
      required: ['path'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const context = await contextFor({ store, config }, exec)
      const path = resolveRemotePath(args.path, context)
      const original = await readText((script, options) => runner.runDevice(context.device, script, options), {
        path,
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
        text += '\n[truncated: file is larger than ' + String(config.maxFileBytes) + ' bytes; read it with bash]'
      }
      return envelope({ text, truncated: original.truncated })
    },
  }
}

/** `write` — atomic write with an optional sha256 fence. */
function writeTool({ store, runner, config }) {
  return {
    name: 'write',
    description: [
      'Create or overwrite a text file on the remote device, atomically, by',
      'absolute POSIX path (a session mount path is translated). Pass',
      '`expectedSha256` to refuse the write when the file changed since you read',
      'it. Parent directories are not created automatically; create them with',
      '`bash` when needed.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'Remote POSIX path, or a path relative to the session workspace.' },
        content: { type: 'string', description: 'Full file content (UTF-8).' },
        expectedSha256: { type: 'string', description: 'Refuse the write unless the current file has this sha256.' },
      },
      required: ['path', 'content'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const context = await contextFor({ store, config }, exec)
      const path = resolveRemotePath(args.path, context)
      const written = await writeText((script, options) => runner.runDevice(context.device, script, options), {
        path,
        text: String(args.content),
        expectedSha256: typeof args.expectedSha256 === 'string' ? args.expectedSha256 : '',
        timeoutMs: config.fileTimeoutMs,
      })
      if (!written.ok) {
        return envelope({
          exitCode: 1,
          text: '[stale] ' + path + ' changed since it was read (current sha256: '
            + (written.current === '' ? 'missing' : written.current) + '); re-read it and retry.',
        })
      }
      return envelope({ text: 'Wrote ' + String(written.bytes) + ' bytes to ' + path + '\nsha256: ' + written.sha256 })
    },
  }
}

/** `edit` — string replacement under a sha256 fence. */
function editTool({ store, runner, config }) {
  return {
    name: 'edit',
    description: [
      'Replace a string in a file on the remote device by absolute POSIX path (a',
      'session mount path is translated). `oldString` must be unique unless',
      '`replaceAll` is true. The read-modify-write uses a best-effort sha256 check',
      'before rename to detect stale content; it is not an atomic compare-and-swap.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        path: { type: 'string', description: 'Remote POSIX path, or a path relative to the session workspace.' },
        oldString: { type: 'string', description: 'Exact text to replace (must occur once unless replaceAll).' },
        newString: { type: 'string', description: 'Replacement text.' },
        replaceAll: { type: 'boolean', description: 'Replace every occurrence instead of requiring a unique match.' },
      },
      required: ['path', 'oldString', 'newString'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const context = await contextFor({ store, config }, exec)
      const path = resolveRemotePath(args.path, context)
      const edited = await editText((script, options) => runner.runDevice(context.device, script, options), {
        path,
        oldString: String(args.oldString),
        newString: String(args.newString),
        replaceAll: args.replaceAll === true,
        maxBytes: config.maxFileBytes,
        timeoutMs: config.fileTimeoutMs,
      })
      if (!edited.ok) {
        return envelope({
          exitCode: 1,
          text: '[stale] ' + path + ' changed since it was read (current sha256: '
            + (edited.current === '' ? 'missing' : edited.current) + '); re-read it and retry.',
        })
      }
      return envelope({
        text: 'Edited ' + path + ' (' + String(edited.replacements) + ' replacement'
          + (edited.replacements === 1 ? '' : 's') + ')\nsha256: ' + edited.sha256,
      })
    },
  }
}

/** `grep` — GNU grep on the remote device. */
function grepTool({ store, runner, config }) {
  return {
    name: 'grep',
    description: [
      'Search file contents on the remote device with GNU grep. Results are',
      '`path:line: text` lines, capped. `path` is a remote directory (or a session',
      'mount path); it defaults to the session workspace. `.gitignore` is not read',
      'and hidden entries are skipped, like ripgrep defaults.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pattern: { type: 'string', description: 'Extended regular expression (grep -E).' },
        path: { type: 'string', description: 'Remote directory to search; defaults to the session workspace.' },
        include: { type: 'string', description: 'Only search files whose name matches this glob (for example *.ts).' },
        maxMatches: { type: 'number', description: 'Maximum matches to return (default 250).' },
      },
      required: ['pattern'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const context = await contextFor({ store, config }, exec)
      const root = args.path === undefined || args.path === ''
        ? context.remoteWorkspace
        : resolveRemotePath(args.path, context)
      const cap = Number.isSafeInteger(args.maxMatches) && args.maxMatches > 0 ? args.maxMatches : 250
      const result = await grepFiles(engineFor({ runner }, context.device), {
        pattern: String(args.pattern),
        root,
        include: typeof args.include === 'string' ? args.include : '',
        maxMatches: cap,
        timeoutMs: config.fileTimeoutMs,
      })
      return envelope({ text: renderGrep(result, root, cap), truncated: result.truncated })
    },
  }
}

/** `glob` — find-based file glob on the remote device. */
function globTool({ store, runner, config }) {
  return {
    name: 'glob',
    description: [
      'List files on the remote device matching a glob (`*`, `?`, `**`), sorted',
      'oldest first. `path` is a remote directory (or a session mount path); it',
      'defaults to the session workspace. Hidden entries and node_modules are',
      'skipped.',
    ].join(' '),
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        pattern: { type: 'string', description: 'Glob pattern matched against paths relative to the search root.' },
        path: { type: 'string', description: 'Remote directory to search; defaults to the session workspace.' },
        maxResults: { type: 'number', description: 'Maximum files to return (default 100).' },
      },
      required: ['pattern'],
    },
    output: { schema: OUTPUT_SCHEMA, render: renderEnvelope },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const context = await contextFor({ store, config }, exec)
      const root = args.path === undefined || args.path === ''
        ? context.remoteWorkspace
        : resolveRemotePath(args.path, context)
      const cap = Number.isSafeInteger(args.maxResults) && args.maxResults > 0 ? args.maxResults : 100
      const result = await globFiles(engineFor({ runner }, context.device), {
        pattern: String(args.pattern),
        root,
        maxResults: cap,
        timeoutMs: config.fileTimeoutMs,
      })
      return envelope({ text: renderGlob(result, root, String(args.pattern), cap), truncated: result.truncated })
    },
  }
}
