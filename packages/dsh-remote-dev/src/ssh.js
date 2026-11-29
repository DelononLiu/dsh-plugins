/**
 * SSH transport for dsh-remote-dev.
 *
 * Every SSH command runs through the system OpenSSH client, so `~/.ssh/config`
 * (aliases, keys, ProxyJump, users) stays the single source of connection facts
 * and this package stores no credentials. Derived from the SSH bridge's
 * transport layer; the argv shapes and quoting are kept identical so a future
 * replacement of that bridge can reuse them verbatim.
 *
 * @module dsh-remote-dev/ssh
 */

/** A target this package accepts: an alias or `user@host`, never shell text. */
export const TARGET = /^[A-Za-z0-9._@:%-]{1,255}$/u

/** Options every invocation carries; `BatchMode` keeps a missing key from hanging a call. */
export const BASE_OPTIONS = Object.freeze([
  '-o', 'BatchMode=yes',
  '-o', 'StrictHostKeyChecking=accept-new',
  '-o', 'ConnectTimeout=15',
  '-o', 'ServerAliveInterval=15',
  '-o', 'ServerAliveCountMax=3',
])

/** Multiplexing keeps the second command from paying a full handshake. */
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
 * Connection facts of one SSH device.
 *
 * @typedef {object} SshEndpoint
 * @property {string} host - `~/.ssh/config` alias or `user@host`.
 * @property {string} [port] - `-p` port, empty for the config's default.
 * @property {string} [identity] - `-i` private key path, empty for the agent/config.
 * @property {string} [proxyJump] - `-J` jump list, empty for a direct connection.
 * @property {string} [controlPath] - `-o ControlPath`, empty for an ephemeral one.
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
  argv.push(endpoint.host)
  return argv
}

/**
 * The persistent shell: the remote login bash reading framed scripts from stdin.
 *
 * @param {SshEndpoint} endpoint - connection facts.
 * @returns {string[]}
 */
export function buildShellArgv(endpoint) {
  return [...sshArgv(endpoint), 'bash -l -s']
}

/**
 * One one-shot command: `ssh <target> "exec bash -lc '<script>'"`.
 *
 * The script is quoted as one remote word, so the remote shell receives exactly
 * the script this package built; a user-supplied path is base64-carried inside
 * that script, never interpolated into the argv.
 *
 * @param {{endpoint: SshEndpoint, command: string}} options
 * @returns {string[]}
 */
export function buildOneShotArgv(options) {
  const script = String(options.command ?? '')
  return [...sshArgv(options.endpoint), 'exec bash -lc ' + quote(script)]
}

/**
 * The interactive terminal: a login bash with a PTY in the requested directory.
 *
 * @param {{endpoint: SshEndpoint, workdir?: string}} options
 * @returns {string[]}
 */
export function buildTerminalArgv(options) {
  const workdir = typeof options?.workdir === 'string' ? options.workdir : ''
  const remote = workdir === ''
    ? 'exec bash -l'
    : 'cd -- ' + quote(workdir) + ' || exit 1; exec bash -l'
  return ['ssh', '-t', ...sshArgv(options.endpoint).slice(1), remote]
}
