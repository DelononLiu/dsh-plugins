/**
 * The model-facing routing section for the SSH bridge.
 *
 * Static text registered once at mount: it only changes which executor the
 * model reaches for first. The composition keeps the host's own tools visible,
 * so nothing here hides capability.
 *
 * @module dsh-ssh-bridge/prompt
 */

/** Built-in routing text. English, like the rest of the system prompt. */
export const DEFAULT_SECTION_TEXT = [
  '# SSH bridge',
  '',
  'This Windows host can reach remote machines through the system OpenSSH client',
  '(`~/.ssh/config` aliases carry the connection facts). For work that belongs on',
  'the remote side — reading code, editing files, running builds, git — prefer the',
  '`ssh_*` tools over `pwsh`:',
  '',
  '- `ssh_bash` runs bash on the remote host with a persistent shell: `cd` and',
  '  exported variables survive between calls, and its output ends with',
  '  `[exit code: N]`.',
  '- `ssh_read`, `ssh_write` and `ssh_edit` take POSIX paths on the remote host.',
  '- `ssh_path` converts between the local mount path of a remote tree and the',
  '  POSIX path the remote tools expect.',
  '- `ssh_env` reports the remote distro, kernel, user and toolchain.',
  '- The session workspace is a local mount point standing in for a remote',
  '  directory; inside it, prefer remote paths for every `ssh_*` call.',
].join('\n')

/**
 * Register the routing section in the calling context's prompt scope.
 *
 * @param {object} ctx - cordis context carrying `systemPrompt`.
 * @param {{promptText: string, promptOrder: number, promptSectionName: string}} config - resolved config.
 * @returns {unknown} the registry's disposer.
 */
export function registerPromptSection(ctx, config) {
  const text = config.promptText === '' ? DEFAULT_SECTION_TEXT : config.promptText
  return ctx.systemPrompt.section({
    name: config.promptSectionName,
    order: config.promptOrder,
    text,
    interpolate: false,
  })
}
