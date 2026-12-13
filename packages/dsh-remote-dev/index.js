/**
 * dsh-remote-dev — Host half.
 *
 * A remote-device model (SSH and WSL are two protocols of one model), device
 * profiles stored in one JSON file, the loopback routes the Settings page and
 * the remote file browser call, and the model-facing `rd_*` tools backed by a
 * persistent shell per (agent, device).
 *
 * The remote execution surface originated in `dsh-ssh-bridge`. SSH runs through
 * one pluggable transport (ssh2 by default, the system client as the escape
 * hatch); no build step: plain ESM modules plus the `ssh2` dependency.
 *
 * @module dsh-remote-dev
 */
import { resolveConfig } from './src/config.js'
import { createDeviceStore, resolveDeviceFile } from './src/devices.js'
import { createRunner } from './src/exec.js'
import { createShellPool } from './src/shell.js'
import { createRoute } from './src/routes.js'
import { mountBrowsePicker, patchDirectoryPicker } from './src/picker.js'
import { buildTools } from './src/tools.js'
import { mountOptionsOf, prepareWorkspaceMount } from './src/world-paths.js'
import { deviceIdOfMount, normalizeRemote } from './src/mount.js'
import { installFsBridge } from './src/fs-bridge.js'
import { installWorkspaceFilesBridge } from './src/workspace-files.js'
import { installTerminalRedirect } from './src/terminal.js'
import { installWorkspaceTitlePrefix } from './src/workspace-title.js'
import { installRemotePresetDefault } from './src/preset-default.js'
import { createTransportResolver } from './src/transport/index.js'

/** Cordis plugin name (the loader row id is `remote-dev`). */
export const name = 'dsh-remote-dev'

/** The routes need the Host webserver; the tool registry is optional. */
export const inject = ['webServer']

/**
 * Mount the remote-device routes and tools.
 *
 * @param {object} ctx - cordis context carrying `webServer` and `tools`.
 * @param {object} [rawConfig] - the loader row's `config` block.
 */
export function apply(ctx, rawConfig) {
  let config
  try {
    config = resolveConfig(rawConfig)
  } catch (error) {
    ctx.logger?.error?.('dsh-remote-dev: ' + messageOf(error))
    return
  }

  const file = resolveDeviceFile(config, process.env)
  const store = createDeviceStore({ file, logger: ctx.logger })
  /** @type {(device: object) => Promise<object>} */
  let transportFor
  const runner = createRunner({
    transportFor: (device) => transportFor(device),
    supportsSsh2: () => transportFor.supportsSsh2(),
  })
  const transport = createTransportResolver({ runner, logger: ctx.logger })
  transportFor = transport
  const pool = createShellPool({
    logger: ctx.logger,
    openShell: (device) => transport(device).then((resolved) => resolved.openShell()),
  })

  ctx.effect(() => () => pool.disposeAll(), 'dsh-remote-dev: persistent shells')
  ctx.effect(() => () => transport.close(), 'dsh-remote-dev: ssh2 connections')
  ctx.on('agent/disposed', ({ agent }) => {
    if (typeof agent?.id === 'string') pool.disposeAgent(agent.id)
  })

  // Mounting a remote directory is what turns a remote tree into a session
  // workspace: the mirror directory must exist locally, and the workspace
  // registry (when present) gives it a normal sidebar entry.
  const mountWorkspace = async (device, remotePath) => {
    const mountPath = prepareWorkspaceMount(device, remotePath, mountOptionsOf(config))
    let workspaceId
    let registered = false
    let note
    try {
      const registry = typeof ctx.get === 'function' ? ctx.get('workspaceRegistry') : ctx.workspaceRegistry
      if (registry !== undefined && registry !== null && typeof registry.create === 'function') {
        const created = await registry.create(mountPath)
        const workspace = created?.workspace ?? created?.value?.workspace ?? created
        if (typeof workspace?.workspaceId === 'string') workspaceId = workspace.workspaceId
        // Remote workspaces carry a leading underscore so the sidebar separates
        // them from local checkouts at a glance. `create()` hands back a detached
        // view on some kernels, so take the live entity from the registry.
        const live = typeof workspaceId === 'string' && typeof registry.get === 'function'
          ? registry.get(workspaceId)
          : workspace
        if (typeof live?.setTitle === 'function') {
          const title = String(live.title ?? '')
          if (title !== '' && !title.startsWith('_')) await live.setTitle('_' + title)
        }
        registered = true
      } else {
        note = 'the workspace registry is unavailable; add "' + mountPath + '" as a workspace manually'
      }
    } catch (error) {
      note = messageOf(error)
    }
    return { mountPath, workspaceId, registered, note, remotePath: normalizeRemote(remotePath) }
  }

  // Workspaces mounted before this rule existed get the same marker once; the
  // processed ids persist so a deliberate rename is never undone on restart.
  // A Session created on a mount workspace starts in the Remote preset: the
  // choice is made where the Session is born, so the mode chip and the first
  // turn are already remote instead of being corrected afterwards.
  ctx.inject(['sessionController', 'workspaceRegistry'], (scope) => {
    scope.effect(
      () => installRemotePresetDefault(scope.sessionController, scope.workspaceRegistry, mountOptionsOf(config), scope.logger),
      'dsh-remote-dev: remote preset for mount workspaces',
    )
  })

  ctx.inject(['workspaceRegistry'], (scope) => {
    scope.effect(
      () => installWorkspaceTitlePrefix(scope.workspaceRegistry, mountOptionsOf(config), scope.logger),
      'dsh-remote-dev: remote workspace title at creation',
    )
    scope.effect(() => {
      let disposed = false
      const run = async () => {
        try {
          const registry = scope.workspaceRegistry
          const seen = readTitleGuard(config)
          let changed = false
          for (const workspace of registry.list()) {
            if (disposed) return
            const id = String(workspace?.id ?? workspace?.workspaceId ?? '')
            if (id === '' || seen.has(id)) continue
            if (deviceIdOfMount(workspace.path, mountOptionsOf(config)) === undefined) continue
            seen.add(id)
            changed = true
            const title = String(workspace.title ?? '')
            if (title !== '' && !title.startsWith('_') && typeof workspace.setTitle === 'function') {
              await workspace.setTitle('_' + title)
            }
          }
          if (changed) writeTitleGuard(config, seen)
        } catch (error) {
          scope.logger?.warn?.('dsh-remote-dev: remote workspace title pass failed: ' + messageOf(error))
        }
      }
      run()
      return () => { disposed = true }
    }, 'dsh-remote-dev: remote workspace titles')
  })

  ctx.effect(
    () => ctx.webServer.register(createRoute({ store, runner, config, mountWorkspace })),
    'dsh-remote-dev: device and file routes',
  )

  // The tool registry is composition-optional: a headless profile without it
  // keeps the Settings page and the file browser, and simply has no rd_* tools.
  ctx.inject(['tools'], (scope) => {
    const tools = buildTools({ store, runner, pool, config })
    for (const tool of tools) {
      scope.effect(() => {
        const unregister = scope.tools.register(tool)
        return () => unregister()
      }, 'dsh-remote-dev: ' + tool.name)
    }
    ctx.logger?.info?.('dsh-remote-dev: mounted tools=' + tools.map((tool) => tool.name).join(','))
  })

  // The filesystem service is the session's project IO: mount paths and remote
  // targets are served from the device, everything else delegates to the host
  // provider. This is what lets host-side commands (for example /task) run in
  // the session's remote world without knowing remote-dev exists.
  ctx.inject(['fs'], (scope) => {
    scope.effect(
      () => installFsBridge(scope.logger, scope.fs, { store, runner, config }),
      'dsh-remote-dev: remote filesystem',
    )
  })

  // The official workspace-files panel and sidebar terminals follow the session
  // into the device: both services are patched on their live objects, and the
  // patches only act on paths under a device mount root.
  ctx.inject(['workspaceFiles'], (scope) => {
    scope.effect(
      () => installWorkspaceFilesBridge(scope.logger, scope.workspaceFiles, { store, runner, config }),
      'dsh-remote-dev: remote workspace files',
    )
  })
  ctx.inject(['terminalController', 'subprocess'], (scope) => {
    scope.effect(
      () => installTerminalRedirect(scope.logger, scope.terminalController, scope.subprocess, {
        store, config, transportFor: (device) => transport(device),
      }),
      'dsh-remote-dev: remote sidebar terminals',
    )
  })
  // The Add-workspace dialog must be the in-app browser: a Windows desktop
  // otherwise resolves the adaptive chooser to the OS dialog, which cannot show
  // remote trees. Compose the browse interaction when no picker is mounted, then
  // decorate its capability with the device tree, so every listed level is a
  // real mirror directory and picking one registers a normal workspace.
  ctx.inject(['loader'], (scope) => {
    scope.effect(async () => {
      const decorate = () => {
        scope.inject(['directoryPicker'], (withPicker) => {
          withPicker.effect(
            () => patchDirectoryPicker(withPicker.directoryPicker, { store, runner, config, logger: withPicker.logger }),
            'dsh-remote-dev: device rows in the directory picker',
          )
        })
      }
      if (readService(scope, 'directoryPicker') !== undefined) {
        scope.logger?.warn?.('dsh-remote-dev: another directory picker is mounted; the remote device rows need the in-app browser')
        decorate()
        return undefined
      }
      const unmount = await mountBrowsePicker(scope.loader, scope.logger)
      decorate()
      return unmount
    }, 'dsh-remote-dev: remote directory picker')
  })

  ctx.logger?.info?.('dsh-remote-dev: mounted devices=' + file)
}


/**
 * The set of remote workspaces already marked with the leading underscore.
 *
 * @param {object} config resolved plugin config.
 * @returns {Set<string>}
 */
function readTitleGuard(config) {
  try {
    const parsed = JSON.parse(readFileSync(titleGuardFile(config), 'utf8'))
    return new Set(Array.isArray(parsed?.ids) ? parsed.ids.map(String) : [])
  } catch {
    return new Set()
  }
}

/**
 * @param {object} config
 * @param {Set<string>} ids
 */
function writeTitleGuard(config, ids) {
  try {
    const file = titleGuardFile(config)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify({ ids: [...ids] }, null, 2) + '\n', 'utf8')
  } catch {
    // the marker is best effort: a failed write only means one extra rename
  }
}

/**
 * @param {object} config
 * @returns {string}
 */
function titleGuardFile(config) {
  return join(dirname(resolveDeviceFile(config, process.env)), 'title-prefix.json')
}

/**
 * Read an optional service without failing when it is absent.
 *
 * @param {object} ctx
 * @param {string} name
 * @returns {object|undefined}
 */
function readService(ctx, name) {
  try {
    return typeof ctx.get === 'function' ? ctx.get(name) : undefined
  } catch {
    return undefined
  }
}

/**
 * @param {unknown} error
 * @returns {string}
 */
function messageOf(error) {
  return error instanceof Error ? error.message : String(error)
}
