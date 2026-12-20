/**
 * Browser half of dsh-ai-desk: the 工作台 entry in the left sidebar.
 *
 * Registers two seats:
 *  - `sidebar.panellist` — a top-of-list row labelled 工作台 (id `ai-desk`);
 *    the layout store selects the matching root panel when it is clicked.
 *  - `main` keyed `ai-desk` — the workbench page shell. The page is a
 *    placeholder for now: personal tasks, runtime aggregation and projects will
 *    land here next.
 *
 * @module dsh-ai-desk/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-ai-desk',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'aiDesk'
    const PANEL_ID = 'ai-desk'

    const zh = {
      'panel.title': '工作台',
      'page.eyebrow': '个人 AI IDE',
      'page.heading': '工作台',
      'page.lead': '这里会汇聚你现在要处理的事。',
      'page.statusTitle': '入口已接通',
      'page.statusBody': '个人任务、运行态汇集与项目/工作区管理会在后续接入。',
    }

    const en = {
      'panel.title': 'Workbench',
      'page.eyebrow': 'Personal AI IDE',
      'page.heading': 'Workbench',
      'page.lead': 'The things you need to handle now will live here.',
      'page.statusTitle': 'Entry is wired',
      'page.statusBody': 'Personal tasks, runtime aggregation, and projects/workspaces will arrive here next.',
    }

    const CSS = `
.dad-root{box-sizing:border-box;height:100%;overflow:auto;padding:40px 32px;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328)}
.dad-shell{max-width:720px;margin:0 auto}
.dad-eyebrow{font-size:12px;font-weight:600;letter-spacing:.04em;color:var(--dsw-alias-label-tertiary,#8c959f)}
.dad-heading{margin:9px 0 0;font-size:26px;font-weight:600;line-height:1.3}
.dad-lead{margin:8px 0 0;font-size:14px;line-height:1.6;color:var(--dsw-alias-label-secondary,#57606a)}
.dad-status{margin-top:28px;padding:16px 18px;border:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));border-radius:var(--dsw-radius-md,8px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02))}
.dad-statusTitle{font-size:13px;font-weight:600}
.dad-statusBody{margin:6px 0 0;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#57606a)}
`

    /**
     * Small house glyph for the sidebar row. Matches the 16px stroke icons the
     * other sidebar entries use; `active` is forwarded for the slot's selected
     * state without restyling it here.
     */
    function DeskIcon(props) {
      const size = props.size ?? 16
      return h(
        'span',
        {
          className: 'dad-panelIcon',
          'data-active': props.active === true ? 'true' : undefined,
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: size,
            height: size,
          },
        },
        h(
          'svg',
          {
            width: size,
            height: size,
            viewBox: '0 0 16 16',
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.3,
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            'aria-hidden': true,
            focusable: false,
          },
          h('path', { d: 'M2.2 7.4 8 2.1l5.8 5.3' }),
          h('path', { d: 'M3.8 6.8v7h8.4v-7' }),
          h('path', { d: 'M6.7 13.8v-4h2.6v4' }),
        ),
      )
    }

    /**
     * Root workbench page. The first slice only provides the page shell; no
     * data calls or mutation are made here until the task layer lands.
     */
    function WorkbenchPage(props) {
      const t = typeof props.t === 'function' ? props.t : (key) => zh[key] ?? key
      return h(
        'div',
        { className: 'dad-root', 'data-ai-desk': 'page' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'dad-shell' },
          h('div', { className: 'dad-eyebrow' }, t('page.eyebrow')),
          h('h1', { className: 'dad-heading' }, t('page.heading')),
          h('p', { className: 'dad-lead' }, t('page.lead')),
          h(
            'section',
            { className: 'dad-status', 'aria-label': t('page.statusTitle') },
            h('div', { className: 'dad-statusTitle' }, t('page.statusTitle')),
            h('p', { className: 'dad-statusBody' }, t('page.statusBody')),
          ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-ai-desk: dictionaries')

        const translate = (key) => {
          try {
            return ctx.locale.bind(NS)(key)
          } catch {
            return key
          }
        }
        const label = () => translate('panel.title')

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
          { name: 'sidebar.panellist', id: PANEL_ID, order: -100, label, locale: NS },
          DeskIcon,
        ))

        ctx.slots.inject('main', () => ctx.slots.register(
          { name: 'main', key: PANEL_ID, locale: NS },
          WorkbenchPage,
        ))
      },
    }
  },
})
