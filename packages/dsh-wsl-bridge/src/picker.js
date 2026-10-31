/**
 * WSL support for the DSH directory-picker seam.
 *
 * DSH ships two directory-picker interactions: a `native` one (the OS chooser,
 * mounted on a local Windows desktop) and a `browse` one (an in-app browser
 * driven by `list`/`createDirectory` primitives). On Windows the local desktop
 * resolves to `native`, so the in-app browser — the only one that can be told
 * about `\\wsl.localhost` — never mounts.
 *
 * This module composes the browse interaction itself and decorates its one
 * capability: the home level gains a synthetic row that opens the synthetic
 * parent of every installed distribution. Everything below that point is the
 * stock browse backend (plain Node `fs`, which lists a distribution's UNC path
 * natively), so breadcrumbs, path input, new-folder and the two-pane view all
 * keep working without reimplementation.
 *
 * @module dsh-wsl-bridge/picker
 */

import { UNC_ROOT, distroUnc, isUncRoot } from './unc.js'
import { listDistributions } from './distros.js'
import { patchPrototypeMethod } from './patch.js'

/** Package providing the browse backend (Host half). */
export const BROWSE_BACKEND = '@deepseek-ai/dsh-host-directory-picker-browse'

/** Package providing the in-app browser dialog (Client half). */
export const BROWSE_SURFACE = '@deepseek-ai/dsh-client-ui-directory-picker-browse'

/** Label of the synthetic row injected into the home listing. */
export const WSL_ENTRY_NAME = 'WSL (Linux)'

/**
 * The listing one distribution enumerates under the synthetic root.
 *
 * @param {{name: string, default: boolean}[]} distros - installed distributions.
 * @returns {{path: string, home: string, crumbs: object[], entries: object[], truncated: boolean}}
 */
export function rootListing(distros) {
  return {
    path: UNC_ROOT,
    // No host home ancestry exists above the synthetic root: an empty `home`
    // makes the browser render the plain crumb chain instead of rooting it at
    // the Windows home directory.
    home: '',
    crumbs: [{ name: UNC_ROOT, path: UNC_ROOT, hidden: false }],
    entries: distros.map(distro => ({
      name: distro.default ? `${distro.name} (default)` : distro.name,
      path: distroUnc(distro.name),
      hidden: false,
    })),
    // One entry per installed distribution; the registry is not truncated.
    truncated: false,
  }
}

/**
 * Prepend the synthetic WSL row to one home-level listing. Idempotent.
 *
 * @param {object[]} entries - the original entries.
 * @returns {object[]}
 */
export function withWslRootEntry(entries) {
  if (!Array.isArray(entries)) return entries
  if (entries.some(entry => isUncRoot(entry?.path))) return entries
  return [{ name: WSL_ENTRY_NAME, path: UNC_ROOT, hidden: false }, ...entries]
}

/**
 * Decorate the live `directoryPicker` service so its browse capability can
 * answer for the synthetic WSL root and advertises it from the home level.
 *
 * @param {object|undefined} service - the `ctx.directoryPicker` service.
 * @param {object|undefined} logger - context logger.
 * @returns {() => void} restoration.
 */
export function patchDirectoryPicker(service, logger) {
  const restore = patchPrototypeMethod(service, 'capability', original => function capability() {
    const capability = original.call(this)
    if (capability === undefined || capability === null || capability.kind !== 'browse') {
      logger?.warn?.('dsh-wsl-bridge: directory picker is not the browse backend; the WSL row is unavailable')
      return capability
    }
    return {
      ...capability,
      list: async (path, signal) => {
        if (isUncRoot(path)) return rootListing(await listDistributions())
        const listing = await capability.list(path, signal)
        if (path === undefined || path === '') {
          return { ...listing, entries: withWslRootEntry(listing.entries) }
        }
        return listing
      },
    }
  })
  return restore
}

/**
 * Mount the browse backend and its client surface as loader entries.
 *
 * @param {object} loader - the Loader service (`ctx.loader`).
 * @param {object|undefined} logger - context logger.
 * @returns {Promise<() => Promise<void>>} unmount.
 */
export async function mountBrowsePicker(loader, logger) {
  if (loader === undefined || typeof loader.create !== 'function') {
    throw new Error('loader service is unavailable')
  }
  const ids = []
  const unmount = async () => {
    for (const id of [...ids].reverse()) {
      if (loader.store?.[id] === undefined) continue
      try {
        await loader.remove(id)
      } catch (error) {
        logger?.warn?.('dsh-wsl-bridge: picker entry not removed: ' + String(error?.message ?? error))
      }
    }
  }
  try {
    for (const name of [BROWSE_BACKEND, BROWSE_SURFACE]) {
      ids.push(await loader.create({ name }))
    }
  } catch (cause) {
    await unmount()
    throw cause
  }
  return unmount
}
