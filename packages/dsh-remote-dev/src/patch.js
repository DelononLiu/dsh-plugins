/**
 * Method wrapping helpers.
 *
 * This plugin ships with the zero-dependency, no-build-step constraint: a row
 * mounted from a profile `node_modules` cannot import `@deepseek-ai/*` on the
 * DSH versions this package supports. The seams it composes with (the
 * directory-picker capability, the terminal controller, the subprocess
 * provider) are therefore patched on their live objects instead of extended by
 * inheritance.
 *
 * @module dsh-remote-dev/patch
 */

/** Marks a replacement so a second mount cannot wrap its own wrapper. */
export const WRAPPED = Symbol.for('dsh-remote-dev.wrapped')

/**
 * Replace `owner[key]` with `wrap(original)` and return the restoring disposer.
 * The disposer leaves a later replacement by someone else in place.
 *
 * @param {object|undefined} owner - object (or prototype) owning the method.
 * @param {string} key - method name.
 * @param {(original: Function) => Function} wrap - wrapper factory.
 * @returns {() => void} restoration.
 */
export function patchMethod(owner, key, wrap) {
  if (owner === undefined || owner === null) return () => {}
  const original = owner[key]
  if (typeof original !== 'function' || original[WRAPPED] === true) return () => {}
  const replacement = wrap(original)
  replacement[WRAPPED] = true
  owner[key] = replacement
  return () => {
    if (owner[key] === replacement) owner[key] = original
  }
}

/**
 * The same, applied to the prototype of an object (cordis services call their
 * methods through `this`, so the prototype carries the implementation).
 *
 * @param {object|undefined} target - live service instance.
 * @param {string} key - method name.
 * @param {(original: Function) => Function} wrap - wrapper factory.
 * @returns {() => void} restoration.
 */
export function patchPrototypeMethod(target, key, wrap) {
  if (target === undefined || target === null) return () => {}
  return patchMethod(Object.getPrototypeOf(target), key, wrap)
}
