/**
 * Browser half of dsh-wsl-bridge-fork: a session whose workspace lives inside
 * a WSL distribution opens in the `WSL` composition, automatically.
 *
 * The composition is the only mechanism DSH has for giving one session a
 * different tool world — it is what re-registers `bash`/`read`/`write`/`edit`/
 * `grep`/`glob` as Linux tools and supplies the Linux persona. That makes it a
 * selectable mode, but the operator never has to reach for it: a workspace
 * under `\\wsl.localhost\...` gets it applied here while the session is still
 * blank. One attempt per session, so a manual choice is never fought.
 *
 * @module dsh-wsl-bridge-fork/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-wsl-bridge-fork',
  factory: () => {
    /** Preset id of the WSL composition (declared by this package's bundle patch). */
    const WSL_PRESET = 'wsl'
    /** Distribution UNC path: `\\wsl.localhost\<distro>\...` or the legacy `\\wsl$\...`. */
    const DISTRIBUTION_PATH = /^[\\/]{2}(?:wsl\.localhost|wsl\$)[\\/][^\\/]+/iu

    function apply(ctx) {
      const sessions = readService(ctx, 'sessions')
      if (sessions?.list?.subscribe === undefined || typeof sessions.list.getSnapshot !== 'function') {
        ctx.logger?.info?.('dsh-wsl-bridge-fork: WSL composition auto-apply left inactive')
        return
      }
      /** Sessions this run already tried to switch (a refusal must not loop). */
      const attempted = new Set()
      let disposed = false

      const applyPreset = (sessionId) => {
        const remote = readService(ctx, 'remote')
        const api = remote?.agentPresets
        if (typeof api?.select !== 'function') {
          ctx.logger?.info?.('dsh-wsl-bridge-fork: agent-presets remote is unavailable; WSL composition not applied')
          return
        }
        Promise.resolve(api.select(sessionId, WSL_PRESET)).then((result) => {
          if (result?.ok === false) {
            ctx.logger?.info?.('dsh-wsl-bridge-fork: WSL composition refused for ' + sessionId)
          }
        }, (error) => {
          ctx.logger?.warn?.('dsh-wsl-bridge-fork: WSL composition failed: ' + messageOf(error))
        })
      }

      /** Switch the current blank session when its workspace is a distribution path. */
      const sync = () => {
        if (disposed) return
        const list = sessions.list.getSnapshot()
        if (list?.phase !== 'ready') return
        const sessionId = mainViewSessionId(list.byId)
        if (sessionId === undefined) return
        const summary = list.byId?.[sessionId]
        if (summary?.blank !== true) return
        if (!isDistributionPath(summary?.cwd)) return
        if (presetOf(summary, list.projectionsBySession?.[sessionId]) === WSL_PRESET) return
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

    function isDistributionPath(value) {
      return typeof value === 'string' && DISTRIBUTION_PATH.test(value.trim())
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
