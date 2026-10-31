/**
 * Browser half of dsh-ssh-bridge: a session whose workspace lives in a mount
 * point opens in the `SSH` composition, automatically.
 *
 * The composition is the only mechanism DSH has for giving one session a
 * different tool world — it re-registers `bash`/`read`/`write`/`edit`/`grep`/
 * `glob` as remote-executed tools and supplies the remote persona. That makes
 * it a selectable mode, but the operator never has to reach for it: a cwd under
 * `~/.dsh-ssh/ssh-<host>/...` gets it applied while the session is still blank.
 * One attempt per session, so a manual choice is never fought.
 *
 * @module dsh-ssh-bridge/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-ssh-bridge',
  factory: () => {
    /** Preset id of the SSH composition (declared by this package's bundle patch). */
    const SSH_PRESET = 'ssh'
    /** A mount path from this bridge: `...\.dsh-ssh\ssh-<host>\...`. */
    const MOUNT_PATH = /[\\/]\.dsh-ssh[\\/]ssh-[^\\/]+/iu

    function apply(ctx) {
      const sessions = readService(ctx, 'sessions')
      if (sessions?.list?.subscribe === undefined || typeof sessions.list.getSnapshot !== 'function') {
        ctx.logger?.info?.('dsh-ssh-bridge: SSH composition auto-apply left inactive')
        return
      }
      const attempted = new Set()
      let disposed = false

      const applyPreset = (sessionId) => {
        const remote = readService(ctx, 'remote')
        const api = remote?.agentPresets
        if (typeof api?.select !== 'function') {
          ctx.logger?.info?.('dsh-ssh-bridge: agent-presets remote is unavailable; SSH composition not applied')
          return
        }
        Promise.resolve(api.select(sessionId, SSH_PRESET)).then((result) => {
          if (result?.ok === false) {
            ctx.logger?.info?.('dsh-ssh-bridge: SSH composition refused for ' + sessionId)
          }
        }, (error) => {
          ctx.logger?.warn?.('dsh-ssh-bridge: SSH composition failed: ' + messageOf(error))
        })
      }

      const sync = () => {
        if (disposed) return
        const list = sessions.list.getSnapshot()
        if (list?.phase !== 'ready') return
        const sessionId = mainViewSessionId(list.byId)
        if (sessionId === undefined) return
        const summary = list.byId?.[sessionId]
        if (summary?.blank !== true) return
        if (!isMountPath(summary?.cwd)) return
        if (presetOf(summary, list.projectionsBySession?.[sessionId]) === SSH_PRESET) return
        if (attempted.has(sessionId)) return
        attempted.add(sessionId)
        applyPreset(sessionId)
      }

      ctx.effect(() => {
        const stop = sessions.list.subscribe(sync)
        return () => {
          disposed = true
          stop()
        }
      })
      sync()
    }

    function isMountPath(value) {
      return typeof value === 'string' && MOUNT_PATH.test(value)
    }

    function presetOf(summary, projections) {
      const values = summary?.projectionValues ?? projections?.values
      const preset = values?.agentPreset
      return typeof preset === 'string' ? preset : ''
    }

    function mainViewSessionId(byId) {
      if (byId === undefined || byId === null) return undefined
      for (const row of Object.values(byId)) {
        if (row !== undefined && (row.retainedBy?.mainView ?? 0) > 0) {
          return typeof row.id === 'string' ? row.id : undefined
        }
      }
      return undefined
    }

    function readService(ctx, name) {
      try {
        if (ctx?.[name] !== undefined) return ctx[name]
        return typeof ctx.get === 'function' ? ctx.get(name) : undefined
      } catch {
        return undefined
      }
    }

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    return {
      inject: ['sessions'],
      apply,
    }
  },
})
