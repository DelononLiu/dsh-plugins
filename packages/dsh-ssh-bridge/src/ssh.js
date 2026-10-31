/**
 * SSH transport: every command this bridge runs goes through the system
 * `ssh` client, so `~/.ssh/config` (aliases, keys, ProxyJump) stays the single
 * source of connection facts — the same choice `dsh-remote` makes for its
 * connections, and the reason the bridge needs no credentials of its own.
 *
 * Three argv shapes:
 *   - persistent shell (`bash -l -s` reading the script from stdin),
 *   - one-shot command (`bash -lc '<script>'` after a `cd` prologue),
 *   - interactive terminal (`bash -l` with a PTY, for the sidebar redirect).
 *
 * @module dsh-ssh-bridge/ssh
 */

/** A target this bridge accepts: an alias or `user@host`, never shell text. */
const TARGET = /^[A-Za-z0-9._@:%-]{1,255}$/u

/** Options every invocation carries; `BatchMode` keeps a missing key from hanging a tool call. */
export const BASE_OPTIONS = Object.freeze([
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'ConnectTimeout=15',
  '-o', 'ServerAliveInterval=15',
  '-o', 'ServerAliveCountMax=3',
])

/** Multiplexing keeps a second command from paying a full handshake (ms instead of ~1 s). */
export const CONTROL_OPTIONS = Object.freeze([
  '-o', 'ControlMaster=auto',
  '-o', 'ControlPersist=600',
])

/**
 * Whether a value is a plausible SSH target.
 *
 * @param {unknown} value - candidate.
 * @returns {boolean}
 */
export function isSshTarget(value) {
  return typeof value === 'string' && TARGET.test(value)
}

/**
 * Quote one value for a POSIX shell (single quotes, embedded quotes escaped).
 *
 * @param {string} value - raw text.
 * @returns {string} a single-quoted shell word.
 */
export function quote(value) {
  return "'" + String(value ?? '').replace(/'/gu, `'\\''`) + "'"
}

/**
 * Options describing one connection.
 *
 * @typedef {object} SshEndpoint
 * @property {string} host - `~/.ssh/config` alias or `user@host`.
 * @property {string} [port] - `-p` port, empty for the config's default.
 * @property {string} [identity] - `-i` private key path, empty for the agent/config.
 * @property {string} [proxyJump] - `-J` jump list, empty for a direct connection.
 * @property {string} [controlPath] - `-o ControlPath`, empty for an ephemeral one.
 * @property {string[]} [extraOptions] - additional `-o` pairs, already `key=value`.
 */

/**
 * The connection prefix every argv starts with.
 *
 * @param {SshEndpoint} endpoint - resolved connection facts.
 * @returns {string[]} `ssh` plus options and the target.
 */
export function sshArgv(endpoint) {
  if (!isSshTarget(endpoint?.host)) throw new Error('invalid SSH target: ' + String(endpoint?.host))
  const argv = ['ssh', '-T', ...BASE_OPTIONS, ...CONTROL_OPTIONS]
  if (typeof endpoint.port === 'string' && endpoint.port !== '') argv.push('-p', endpoint.port)
  if (typeof endpoint.identity === 'string' && endpoint.identity !== '') argv.push('-i', endpoint.identity)
  if (typeof endpoint.proxyJump === 'string' && endpoint.proxyJump !== '') argv.push('-J', endpoint.proxyJump)
  if (typeof endpoint.controlPath === 'string' && endpoint.controlPath !== '') {
    argv.push('-o', 'ControlPath=' + endpoint.controlPath)
  }
  for (const option of endpoint.extraOptions ?? []) argv.push('-o', option)
  argv.push(endpoint.host)
  return argv
}

/**
 * The persistent shell: the remote login bash reading script frames from stdin,
 * exactly like the WSL bridge's per-agent shell.
 *
 * @param {SshEndpoint} endpoint - connection facts.
 * @returns {string[]}
 */
export function buildShellArgv(endpoint) {
  return [...sshArgv(endpoint), 'bash -l -s']
}

/**
 * One one-shot command. The `cd` prologue runs inside the remote shell so a
 * missing directory is reported by the shell itself, not by a local spawn.
 *
 * @param {{endpoint: SshEndpoint, workdir?: string, command: string}} options
 * @returns {string[]}
 */
export function buildOneShotArgv(options) {
  const workdir = typeof options.workdir === 'string' ? options.workdir : ''
  const script = String(options.command ?? '')
  const remote = workdir === ''
    ? 'exec bash -lc ' + quote(script)
    : 'cd -- ' + quote(workdir) + ' || exit 1; exec bash -lc ' + quote(script)
  return [...sshArgv(options.endpoint), remote]
}

/**
 * The interactive terminal: a login bash with a PTY in the requested directory.
 *
 * @param {{endpoint: SshEndpoint, workdir?: string}} options
 * @returns {string[]}
 */
export function buildTerminalArgv(options) {
  const workdir = typeof options.workdir === 'string' ? options.workdir : ''
  const remote = workdir === ''
    ? 'exec bash -l'
    : 'cd -- ' + quote(workdir) + ' || exit 1; exec bash -l'
  return ['ssh', '-t', ...sshArgv(options.endpoint).slice(1), remote]
}
