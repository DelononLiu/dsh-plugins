/**
 * dsh-ai-desk — Host half.
 *
 * The workbench is a browser-side surface, so the Host half currently has no
 * services. The exported plugin keeps the package a bundle: the loader can list
 * and toggle it like the other UI plugins, and disabling it removes the
 * sidebar entry and the page together.
 *
 * @module dsh-ai-desk
 */

/** Cordis plugin name. */
export const name = 'dsh-ai-desk'

/**
 * No Host service yet; the client half registers the 工作台 entry and page.
 *
 * @param {object} _ctx cordis context.
 */
export function apply(_ctx) {}
