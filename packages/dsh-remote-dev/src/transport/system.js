/**
 * The system transport: the pre-existing `ssh` / `wsl.exe` client path.
 *
 * Kept as an explicit escape hatch and as the `auto` choice for endpoints that
 * ssh2 cannot serve (ProxyJump, ProxyCommand, encrypted identities without an
 * agent, unknown host keys under a strict policy). It is the behaviour this
 * package shipped before the transport split.
 *
 * @module dsh-remote-dev/transport/system
 */
import { spawn as spawnProcess } from 'node:child_process'
import { buildDeviceArgv, buildDeviceTerminalArgv, buildDeviceShellArgv } from '../exec.js'

/**
 * Create the system transport for one device.
 *
 * @param {{
 *   device: object,
 *   runner: {runDevice: Function},
 *   spawn?: Function,
 *   logger?: object,
 * }} options
 * @returns {object}
 */
export function createSystemTransport(options) {
  const { device, runner } = options
  const spawn = options.spawn ?? spawnProcess

  return {
    kind: 'system',

    /**
     * @param {string} command
     * @param {{timeoutMs?: number, input?: string, signal?: AbortSignal}} [request]
     * @returns {Promise<object>}
     */
    exec(command, request = {}) {
      // Run the argv directly: going back through `runner.runDevice` would ask
      // the resolver for this same transport again and recurse without bound.
      if (typeof runner.runArgv === 'function') {
        return runner.runArgv(buildDeviceArgv(device, command), {
          timeoutMs: request.timeoutMs,
          input: request.input,
        })
      }
      return runner.runDevice(device, command, {
        timeoutMs: request.timeoutMs,
        input: request.input,
      })
    },

    /**
     * Spawn the persistent shell process and expose the channel surface.
     *
     * @returns {Promise<object>}
     */
    async openShell() {
      const argv = buildDeviceShellArgv(device)
      const child = spawn(argv[0], argv.slice(1), {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      })
      if (child === undefined || child === null) {
        throw new Error('the process seam returned no handle for ' + argv[0])
      }
      child.stdin?.on('error', () => {})
      return {
        write: (payload) => {
          child.stdin?.write(payload)
        },
        onData: (listener) => child.stdout?.on('data', (chunk) => listener(String(chunk))),
        onStderr: (listener) => child.stderr?.on('data', (chunk) => listener(String(chunk))),
        onExit: (listener) => child.on('close', (code, signal) => listener(code, signal)),
        close: () => {
          try {
            child.kill()
          } catch {
            // already gone
          }
        },
      }
    },

    /**
     * The argv a local PTY must launch so the terminal points at the device.
     *
     * @param {{workdir?: string}} [target]
     * @returns {string[]}
     */
    terminalArgv(target = {}) {
      const workdir = typeof target.workdir === 'string' ? target.workdir : ''
      return buildDeviceTerminalArgv(device, workdir)
    },

    close() {},
  }
}
