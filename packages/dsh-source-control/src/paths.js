/**
 * Path conversion between the Windows spellings a DSH workspace uses and the
 * POSIX spellings a WSL `git` understands.
 *
 * Two shapes are supported:
 *  - `C:\Users\me\repo` ↔ `/mnt/c/Users/me/repo` (Windows drive mounted by WSL)
 *  - `\\wsl.localhost\<distro>\home\me\repo` (or `\\wsl$\...`) ↔ `/home/me/repo`
 *
 * @module dsh-source-control/paths
 */

/**
 * Convert one host path to the spelling WSL sees.
 *
 * @param {string} path Windows or POSIX path.
 * @returns {string}
 */
export function toWslPath(path) {
  if (typeof path !== 'string' || path === '') return path
  if (path.startsWith('/')) return path
  const drive = /^([A-Za-z]):[\\/](.*)$/u.exec(path)
  if (drive !== null) {
    const rest = drive[2].replaceAll('\\', '/')
    return '/mnt/' + drive[1].toLowerCase() + (rest === '' ? '' : '/' + rest)
  }
  const unc = /^\\\\wsl(?:\.localhost|\$)\\([^\\]+)(?:\\(.*))?$/iu.exec(path)
  if (unc !== null) {
    const rest = (unc[2] ?? '').replaceAll('\\', '/')
    return rest === '' ? '/' : '/' + rest
  }
  return path.replaceAll('\\', '/')
}

/**
 * Convert a WSL POSIX path back to the host spelling the caller works in.
 *
 * The sample is the path style the session already uses; it decides whether a
 * `/mnt/<drive>` result becomes a drive path or an UNC path.
 *
 * @param {string} path POSIX path reported by WSL git.
 * @param {string} sample the original host path that selected the strategy.
 * @returns {string}
 */
export function fromWslPath(path, sample) {
  if (typeof path !== 'string' || path === '') return path
  const source = typeof sample === 'string' ? sample : ''
  const driveSample = /^([A-Za-z]):[\\/]/u.exec(source)
  if (driveSample !== null) {
    const mounted = /^\/mnt\/([a-z])(?:\/(.*))?$/iu.exec(path)
    if (mounted !== null) {
      const rest = (mounted[2] ?? '').replaceAll('/', '\\')
      return mounted[1].toUpperCase() + ':\\' + rest
    }
    return path
  }
  const uncSample = /^\\\\wsl(?:\.localhost|\$)\\([^\\]+)/iu.exec(source)
  if (uncSample !== null) {
    const rest = path === '/' ? '' : '\\' + path.slice(1).replaceAll('/', '\\')
    return '\\\\wsl.localhost\\' + uncSample[1] + rest
  }
  return path
}
