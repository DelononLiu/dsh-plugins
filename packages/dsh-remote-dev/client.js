/**
 * Browser half of dsh-remote-dev.
 *
 * Two surfaces, one device model:
 *  - Settings → Remote Development (`settings.section`): WSL/SSH device profiles
 *    with add/edit/delete, connection test, and a "Browse files" action.
 *  - Right Sidebar tab `remote-dev` (`sidebarRightTabs` + the keyed
 *    `sidebar.right.pane.tab` body): a remote directory browser. Hovering a
 *    file reads a bounded preview and shows it in a floating card; clicking
 *    pins the preview.
 *
 * All remote work happens through `/api/dsh-remote-dev` on the Host; this file
 * only renders state and posts operations.
 *
 * @module dsh-remote-dev/client
 */

window.__ModuleLoader__.load({
  id: 'dsh-remote-dev',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    let ReactDOM = null
    try {
      ReactDOM = require('react-dom')
    } catch {
      ReactDOM = null
    }

    const NS = 'remoteDev'
    const TAB_ID = 'dsh-remote-dev'
    const TAB_KIND = 'remote-dev'
    const API = '/api/dsh-remote-dev'
    const PREVIEW_BYTES = 65536
    const PREVIEW_DELAY_MS = 220
    const PREVIEW_LINES = 60
    const SETTINGS_SECTION_ID = 'remote-dev'
    const WORLD_PRESET = 'remote-ssh'
    /** Mount tree name learned from the Host (`/devices`); default matches the patch. */
    let mountRootName = '.dsh-remote-dev'

    // ── dictionaries ────────────────────────────────────────────────────────
    const zh = {
      'settings.nav': '远程开发',
      'settings.title': '远程开发',
      'settings.description': '管理 WSL 与 SSH 远程设备，并在右侧边栏浏览远端目录、悬停预览文件内容。',
      'settings.add': '添加设备',
      'settings.import': '从 ~/.ssh/config 导入',
      'settings.importTitle': '可导入的 SSH 主机',
      'settings.importFile': '来源',
      'settings.importEmpty': '没有可导入的主机（或 ssh config 不存在）',
      'settings.importSelectAll': '全选',
      'settings.importNone': '全不选',
      'settings.importDo': '导入选中（{count}）',
      'settings.importDone': '已导入 {count} 台设备',
      'settings.importExists': '已添加',
      'settings.importFailed': '导入失败',
      'settings.importCancel': '取消',
      'settings.effective': '生效连接',
      'settings.empty': '还没有远程设备。添加一个 SSH 或 WSL 设备开始。',
      'settings.protocol': '协议',
      'settings.enabled': '启用',
      'settings.name': '名称',
      'settings.namePlaceholder': '例如：公司的开发机',
      'settings.host': 'SSH 主机',
      'settings.hostHint': '~/.ssh/config 别名或 user@host',
      'settings.port': '端口（可选）',
      'settings.identity': '私钥路径（可选）',
      'settings.proxyJump': 'ProxyJump（可选）',
      'settings.distro': 'WSL 发行版（留空使用默认）',
      'settings.user': '远程用户（可选）',
      'settings.defaultPath': '默认目录（可选，绝对路径）',
      'settings.defaultPathPlaceholder': '留空则打开远程主目录',
      'settings.save': '保存',
      'settings.cancel': '取消',
      'settings.edit': '编辑',
      'settings.delete': '删除',
      'settings.test': '测试连接',
      'settings.testing': '正在连接…',
      'settings.browse': '浏览文件',
      'settings.loading': '加载中…',
      'settings.loadError': '无法读取远程设备列表',
      'settings.saveError': '保存失败',
      'settings.deleteError': '删除失败',
      'settings.testOk': '连接成功',
      'settings.deleteConfirm': '删除设备“{name}”？',
      'settings.disabled': '已禁用',
      'settings.capability': 'SSH {ssh} · WSL {wsl}',
      'settings.available': '可用',
      'settings.unavailable': '不可用',
      'settings.newTitle': '新建设备',
      'settings.editTitle': '编辑设备',
      'settings.saved': '已保存',
      'settings.noSession': '需要先打开一个会话，才能使用右侧文件浏览器',
      'settings.deleted': '已删除',
      'files.title': '远程文件',
      'files.guide': '浏览远程设备上的目录，悬停文件预览内容。',
      'files.device': '设备',
      'files.refresh': '刷新',
      'files.up': '上一级',
      'files.loading': '正在读取目录…',
      'files.noDevices': '没有可用的远程设备。请先在 设置 → 远程开发 中添加。',
      'files.noEnabled': '远程设备都已禁用，请先在设置中启用一个。',
      'files.empty': '这个目录是空的',
      'files.truncated': '仅显示前 {count} 个条目',
      'files.error': '读取失败',
      'files.retry': '重试',
      'files.hint': '悬停文件可预览内容，点击固定预览',
      'files.previewLoading': '正在读取…',
      'files.previewBinary': '二进制文件，无法预览',
      'files.previewEmpty': '空文件',
      'files.previewTruncated': '已截断，共 {size}',
      'files.previewClose': '关闭预览',
      'files.folder': '文件夹',
      'files.link': '链接',
      'files.other': '其他',
      'files.root': '根目录',
      'files.home': '主目录',
      'files.deviceMissing': '设备不存在或已删除',
      'files.mount': '打开为工作区',
      'files.mounting': '正在挂载…',
      'files.mountDone': '已添加工作区：{path}',
      'files.mountFailed': '挂载失败',
      'misc.done': '完成',
      'misc.failed': '操作失败',
    }

    const en = {
      'settings.nav': 'Remote Development',
      'settings.title': 'Remote development',
      'settings.description': 'Manage WSL and SSH remote devices, browse remote folders in the right Sidebar, and preview file contents on hover.',
      'settings.add': 'Add device',
      'settings.import': 'Import from ~/.ssh/config',
      'settings.importTitle': 'SSH hosts to import',
      'settings.importFile': 'Source',
      'settings.importEmpty': 'No hosts to import (or the ssh config does not exist)',
      'settings.importSelectAll': 'Select all',
      'settings.importNone': 'Select none',
      'settings.importDo': 'Import selected ({count})',
      'settings.importDone': 'Imported {count} devices',
      'settings.importExists': 'already added',
      'settings.importFailed': 'Import failed',
      'settings.importCancel': 'Cancel',
      'settings.effective': 'Effective connection',
      'settings.empty': 'No remote devices yet. Add an SSH or WSL device to begin.',
      'settings.protocol': 'Protocol',
      'settings.enabled': 'Enabled',
      'settings.name': 'Name',
      'settings.namePlaceholder': 'e.g. Workstation',
      'settings.host': 'SSH host',
      'settings.hostHint': 'An ~/.ssh/config alias or user@host',
      'settings.port': 'Port (optional)',
      'settings.identity': 'Identity file (optional)',
      'settings.proxyJump': 'ProxyJump (optional)',
      'settings.distro': 'WSL distribution (empty for default)',
      'settings.user': 'Remote user (optional)',
      'settings.defaultPath': 'Default folder (optional, absolute)',
      'settings.defaultPathPlaceholder': 'Empty opens the remote home directory',
      'settings.save': 'Save',
      'settings.cancel': 'Cancel',
      'settings.edit': 'Edit',
      'settings.delete': 'Delete',
      'settings.test': 'Test',
      'settings.testing': 'Connecting…',
      'settings.browse': 'Browse files',
      'settings.loading': 'Loading…',
      'settings.loadError': 'Could not read the device list',
      'settings.saveError': 'Could not save',
      'settings.deleteError': 'Could not delete',
      'settings.testOk': 'Connected',
      'settings.deleteConfirm': 'Delete device “{name}”?',
      'settings.disabled': 'Disabled',
      'settings.capability': 'SSH {ssh} · WSL {wsl}',
      'settings.available': 'available',
      'settings.unavailable': 'unavailable',
      'settings.newTitle': 'New device',
      'settings.editTitle': 'Edit device',
      'settings.saved': 'Saved',
      'settings.noSession': 'Open a session first to use the right Sidebar file browser',
      'settings.deleted': 'Deleted',
      'files.title': 'Remote files',
      'files.guide': 'Browse a remote device and preview files on hover.',
      'files.device': 'Device',
      'files.refresh': 'Refresh',
      'files.up': 'Up',
      'files.loading': 'Reading folder…',
      'files.noDevices': 'No remote devices. Add one in Settings → Remote Development.',
      'files.noEnabled': 'Every remote device is disabled. Enable one in Settings.',
      'files.empty': 'This folder is empty',
      'files.truncated': 'Showing the first {count} entries',
      'files.error': 'Could not read',
      'files.retry': 'Retry',
      'files.hint': 'Hover a file to preview it, click to pin',
      'files.previewLoading': 'Reading…',
      'files.previewBinary': 'Binary file, cannot preview',
      'files.previewEmpty': 'Empty file',
      'files.previewTruncated': 'Truncated, {size} total',
      'files.previewClose': 'Close preview',
      'files.folder': 'Folder',
      'files.link': 'Link',
      'files.other': 'Other',
      'files.root': 'Root',
      'files.home': 'Home',
      'files.deviceMissing': 'The device is missing or was deleted',
      'files.mount': 'Open as workspace',
      'files.mounting': 'Mounting…',
      'files.mountDone': 'Workspace added: {path}',
      'files.mountFailed': 'Mount failed',
      'misc.done': 'Done',
      'misc.failed': 'Operation failed',
    }

    /** English/Chinese fallback when the slot does not hand us a `t` seat. */
    function fallbackTranslate() {
      let lang = 'en'
      try {
        lang = document.documentElement.lang || navigator.language || 'en'
      } catch {
        lang = 'en'
      }
      const dict = String(lang).toLowerCase().startsWith('zh') ? zh : en
      return (key, params) => {
        let text = dict[key] ?? en[key] ?? key
        if (params !== undefined && params !== null) {
          for (const name of Object.keys(params)) {
            text = text.split('{' + name + '}').join(String(params[name]))
          }
        }
        return text
      }
    }

    // ── tiny icons ──────────────────────────────────────────────────────────
    const ICONS = {
      device: ['M3 4h18v11H3z', 'M8 19h8', 'M12 15v4'],
      server: ['M3 4h18v5H3z', 'M3 13h18v5H3z', 'M6 6.5h.01', 'M6 15.5h.01'],
      folder: ['M2.5 5.5h5l1.5 2h12.5v9h-19z'],
      file: ['M4 2.5h8l4 4v13H4z', 'M12 2.5v4h4'],
      link: ['M7 9.5a3.5 3.5 0 0 1 0-5h1.5', 'M5 8.5h2', 'M17 14.5a3.5 3.5 0 0 1 0 5h-1.5', 'M17 15.5h2', 'M9 12h6'],
      other: ['M4 4h16v16H4z', 'M9 9h6v6H9z'],
      plus: ['M12 4v16', 'M4 12h16'],
      refresh: ['M20 12a8 8 0 1 1-2.4-5.7', 'M20 3v5h-5'],
      up: ['M12 19V5', 'M6 11l6-6 6 6'],
      chevron: ['M9 5l7 7-7 7'],
      close: ['M6 6l12 12', 'M18 6L6 18'],
      check: ['M4 12l5 5L20 6'],
      alert: ['M12 5v8', 'M12 17h.01', 'M12 2l10 18H2z'],
      edit: ['M4 20h4L19 9l-4-4L4 16z', 'M14 6l4 4'],
      trash: ['M4 6h16', 'M9 6V3h6v3', 'M6 6l1 14h10l1-14', 'M10 10v6', 'M14 10v6'],
      spinner: ['M12 3a9 9 0 1 0 9 9'],
      wsl: ['M3 5h8v6H3z', 'M13 13h8v6h-8z', 'M9 8h8', 'M17 8v5'],
      spark: ['M12 3v4', 'M12 17v4', 'M3 12h4', 'M17 12h4'],
    }

    function Glyph(props) {
      const paths = ICONS[props.name] ?? []
      return h(
        'svg',
        {
          width: props.size ?? 16,
          height: props.size ?? 16,
          viewBox: '0 0 24 24',
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.5,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
          focusable: false,
          className: props.className,
        },
        paths.map((d, index) => h('path', { key: index, d })),
      )
    }

    // ── host API ────────────────────────────────────────────────────────────
    async function requestJson(url, init) {
      let response
      try {
        response = await fetch(url, init)
      } catch (error) {
        return { ok: false, error: messageOf(error) }
      }
      const text = await response.text().catch(() => '')
      let data = null
      try {
        data = text === '' ? null : JSON.parse(text)
      } catch {
        data = null
      }
      if (data === null) return { ok: false, error: 'HTTP ' + String(response.status) }
      if (data.ok === false) return data
      if (!response.ok) return { ok: false, error: 'HTTP ' + String(response.status) }
      return data
    }

    const postOp = (payload) => requestJson(API + '/devices/op', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })

    const listDevices = () => requestJson(API + '/devices')
    const fetchSshConfig = () => requestJson(API + '/ssh-config')
    const saveDevice = (device) => postOp({ action: 'save', device })
    const deleteDevice = (id) => postOp({ action: 'delete', id })
    const testDevice = (device) => postOp({ action: 'test', device })
    const listRemotePath = (deviceId, path) => requestJson(
      API + '/list?' + new URLSearchParams({ device: deviceId, path: path ?? '' }).toString(),
    )
    const mountRemoteWorkspace = (deviceId, path) => requestJson(API + '/mount', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ device: deviceId, path }),
    })
    const readRemoteFile = (deviceId, path, maxBytes) => requestJson(
      API + '/read?' + new URLSearchParams({
        device: deviceId,
        path,
        maxBytes: String(maxBytes ?? PREVIEW_BYTES),
      }).toString(),
    )

    // ── helpers ─────────────────────────────────────────────────────────────
    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function formatSize(bytes) {
      const value = Number(bytes)
      if (!Number.isFinite(value) || value < 0) return '—'
      if (value < 1024) return String(value) + ' B'
      if (value < 1024 * 1024) return (value / 1024).toFixed(value < 10 * 1024 ? 1 : 0) + ' KB'
      if (value < 1024 * 1024 * 1024) return (value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0) + ' MB'
      return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB'
    }

    function formatTime(seconds) {
      const value = Number(seconds)
      if (!Number.isFinite(value) || value <= 0) return ''
      try {
        return new Date(value * 1000).toLocaleString()
      } catch {
        return ''
      }
    }

    function decodeBase64Bytes(text) {
      const clean = String(text ?? '').replace(/[^A-Za-z0-9+/=]/gu, '')
      if (clean === '') return new Uint8Array(0)
      let binary
      try {
        binary = atob(clean)
      } catch {
        return null
      }
      const bytes = new Uint8Array(binary.length)
      for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
      return bytes
    }

    function looksBinary(bytes) {
      if (bytes === null || bytes.length === 0) return false
      let suspicious = 0
      for (const byte of bytes) {
        if (byte === 0) return true
        if (byte < 7 || (byte > 13 && byte < 32)) suspicious += 1
      }
      return suspicious / bytes.length > 0.15
    }

    function decodeText(bytes) {
      if (bytes === null) return ''
      try {
        return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
      } catch {
        let out = ''
        for (const byte of bytes) out += String.fromCharCode(byte)
        return out
      }
    }

    function textLines(text, limit) {
      const lines = String(text).split('\n')
      if (lines.length <= limit) return lines.join('\n')
      return lines.slice(0, limit).join('\n') + '\n…'
    }

    function breadcrumb(path) {
      if (typeof path !== 'string' || !path.startsWith('/')) return []
      const segments = path.split('/').filter((segment) => segment !== '')
      const out = []
      let current = ''
      for (const segment of segments) {
        current += '/' + segment
        out.push({ name: segment, path: current })
      }
      return out
    }

    function entryIconName(kind) {
      if (kind === 'dir') return 'folder'
      if (kind === 'link') return 'link'
      if (kind === 'file') return 'file'
      return 'other'
    }

    function blankDraft(capabilities) {
      const wslOnly = capabilities !== null && capabilities !== undefined
        && capabilities.wsl === true && capabilities.ssh !== true
      return {
        id: undefined,
        name: '',
        protocol: wslOnly ? 'wsl' : 'ssh',
        enabled: true,
        defaultPath: '',
        ssh: { host: '', port: '', identity: '', proxyJump: '' },
        wsl: { distro: '', user: '' },
      }
    }

    function draftFromDevice(device) {
      return {
        id: device.id,
        name: device.name ?? '',
        protocol: device.protocol ?? 'ssh',
        enabled: device.enabled !== false,
        defaultPath: device.defaultPath ?? '',
        ssh: {
          host: device.ssh?.host ?? '',
          port: device.ssh?.port ?? '',
          identity: device.ssh?.identity ?? '',
          proxyJump: device.ssh?.proxyJump ?? '',
        },
        wsl: {
          distro: device.wsl?.distro ?? '',
          user: device.wsl?.user ?? '',
        },
      }
    }

    function draftToRequest(draft) {
      return {
        ...(draft.id === undefined ? {} : { id: draft.id }),
        name: draft.name,
        protocol: draft.protocol,
        enabled: draft.enabled,
        defaultPath: draft.defaultPath,
        ssh: { ...draft.ssh },
        wsl: { ...draft.wsl },
      }
    }

    function deviceTarget(device) {
      if (device?.protocol === 'ssh') {
        return device.ssh?.host === '' ? '' : (device.ssh?.host ?? '')
          + (device.ssh?.port ? ':' + device.ssh.port : '')
      }
      if (device?.protocol === 'wsl') {
        return device.wsl?.distro === '' ? 'WSL (default)' : 'WSL · ' + (device.wsl?.distro ?? '')
      }
      return ''
    }

    function protocolLabel(device) {
      return device?.protocol === 'wsl' ? 'WSL' : 'SSH'
    }

    // ── shared styles ───────────────────────────────────────────────────────
    const CSS = `
.rd-root{height:100%;min-height:0;display:flex;flex-direction:column;background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font-size:13px;line-height:1.5}
.rd-root *{box-sizing:border-box}
.rd-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:28px;padding:0 12px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.18));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.03));color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px;cursor:pointer;white-space:nowrap}
.rd-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rd-btn:disabled{opacity:.5;cursor:default}
.rd-btn.primary{background:var(--dsw-alias-state-business-primary,#0969da);border-color:transparent;color:#fff;font-weight:500}
.rd-btn.primary:hover:not(:disabled){filter:brightness(1.05)}
.rd-btn.danger{color:var(--dsw-alias-state-error-primary,#cf222e)}
.rd-btn.ghost{border-color:transparent;background:transparent}
.rd-btn.icon{width:28px;padding:0}
.rd-iconBtn{display:inline-flex;align-items:center;justify-content:center;width:26px;height:26px;padding:0;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer}
.rd-iconBtn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06));color:var(--dsw-alias-label-primary,#1f2328)}
.rd-iconBtn:disabled{opacity:.45;cursor:default}
.rd-input{width:100%;height:30px;padding:0 9px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.18));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:13px;outline:none}
.rd-input:focus{border-color:var(--dsw-alias-state-business-primary,#0969da);box-shadow:0 0 0 1px var(--dsw-alias-state-business-primary,#0969da)}
.rd-input::placeholder{color:var(--dsw-alias-label-tertiary,#8c959f)}
.rd-muted{color:var(--dsw-alias-label-secondary,#57606a)}
.rd-dim{color:var(--dsw-alias-label-tertiary,#8c959f)}
.rd-badge{display:inline-flex;align-items:center;height:18px;padding:0 7px;border-radius:999px;background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));color:var(--dsw-alias-label-secondary,#57606a);font-size:11px;font-weight:600;letter-spacing:.03em}
.rd-badge[data-protocol="wsl"]{color:var(--dsw-alias-state-business-primary,#0969da)}
.rd-badge[data-off="true"]{opacity:.55}
.rd-spin{animation:rd-spin 1s linear infinite}
@keyframes rd-spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.rd-spin{animation:none}}

/* Settings section */
.rd-section{display:flex;flex-direction:column;gap:4px;padding-top:8px}
.rd-sectionHead{display:flex;align-items:flex-start;gap:16px;padding:8px 0 16px}
.rd-headActions{display:flex;align-items:center;gap:8px;flex:none;flex-wrap:wrap;justify-content:flex-end}
.rd-import{margin:0 0 16px;padding:14px;border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02));display:flex;flex-direction:column;gap:10px}
.rd-importHead{display:flex;align-items:flex-start;gap:12px;justify-content:space-between}
.rd-importList{max-height:260px;overflow-y:auto;display:flex;flex-direction:column;gap:2px}
.rd-importRow{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:var(--dsw-radius-sm,4px);font-size:12px;cursor:pointer}
.rd-importRow:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.rd-importRow[data-added="true"]{cursor:default;opacity:.6}
.rd-importRow input{margin:0;flex:none}
.rd-importAlias{font-weight:500;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rd-importTarget{flex:1;min-width:0;color:var(--dsw-alias-label-tertiary,#8c959f);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rd-sectionText{flex:1;min-width:0}
.rd-title{font-size:15px;font-weight:600;line-height:22px}
.rd-desc{margin-top:4px;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;line-height:18px}
.rd-empty{padding:28px 0;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:13px}
.rd-row{display:flex;align-items:flex-start;gap:12px;padding:14px 0;border-bottom:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.1))}
.rd-rowMain{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}
.rd-rowTitle{display:flex;align-items:center;gap:8px;min-width:0}
.rd-rowName{font-size:14px;font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rd-rowTarget{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rd-rowNote{font-size:12px;color:var(--dsw-alias-label-tertiary,#8c959f)}
.rd-rowNote[data-tone="ok"]{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.rd-rowNote[data-tone="error"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.rd-actions{display:flex;align-items:center;gap:6px;flex:none;flex-wrap:wrap;justify-content:flex-end}
.rd-form{margin:8px 0 20px;padding:16px;border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:var(--dsw-radius-lg,10px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.02));display:flex;flex-direction:column;gap:12px}
.rd-formHead{font-size:13px;font-weight:600}
.rd-grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.rd-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.rd-field.full{grid-column:1 / -1}
.rd-label{font-size:12px;color:var(--dsw-alias-label-secondary,#57606a)}
.rd-tabs{display:inline-flex;padding:2px;border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-module-platform,rgba(0,0,0,.05));gap:2px}
.rd-tab{height:26px;padding:0 12px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;cursor:pointer}
.rd-tab[data-active="true"]{background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:0 1px 2px rgba(0,0,0,.08)}
.rd-check{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--dsw-alias-label-secondary,#57606a);cursor:pointer;user-select:none}
.rd-check input{margin:0}
.rd-formActions{display:flex;align-items:center;gap:8px}
.rd-error{padding:6px 9px;border-radius:var(--dsw-radius-sm,4px);background:color-mix(in srgb, var(--dsw-alias-state-error-primary,#cf222e) 10%, transparent);color:var(--dsw-alias-state-error-primary,#cf222e);font-size:12px}
.rd-notice{font-size:12px;color:var(--dsw-alias-state-success-primary,#1a7f37)}
.rd-cap{font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f);padding-bottom:8px}

/* File browser */
.rd-files{height:100%;min-height:0;display:flex;flex-direction:column}
.rd-filesHead{flex:none;display:flex;align-items:center;gap:8px;padding:10px 10px 6px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08))}
.rd-select{height:28px;min-width:0;flex:1;padding:0 6px;border:.5px solid var(--dsw-alias-border-l3,rgba(0,0,0,.18));border-radius:var(--dsw-radius-sm,4px);background:var(--dsw-alias-bg-base,#fff);color:var(--dsw-alias-label-primary,#1f2328);font:inherit;font-size:12px}
.rd-pathBar{flex:none;display:flex;align-items:center;gap:4px;padding:6px 10px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));overflow-x:auto;white-space:nowrap;scrollbar-width:none}
.rd-pathBar::-webkit-scrollbar{display:none}
.rd-crumb{height:22px;padding:0 5px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:var(--dsw-alias-label-secondary,#57606a);font:inherit;font-size:12px;cursor:pointer;flex:none}
.rd-crumb:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.06))}
.rd-crumb[data-current="true"]{color:var(--dsw-alias-label-primary,#1f2328);font-weight:500}
.rd-sep{color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px;flex:none}
.rd-list{flex:1;min-height:0;overflow-y:auto;padding:4px 6px 12px}
.rd-fileRow{display:flex;align-items:center;gap:8px;width:100%;padding:5px 6px;border:none;border-radius:var(--dsw-radius-sm,4px);background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer;min-height:28px}
.rd-fileRow:hover{background:var(--dsw-alias-interactive-bg-hover,rgba(0,0,0,.05))}
.rd-fileRow:focus-visible{outline:1px solid var(--dsw-alias-state-business-primary,#0969da);outline-offset:-1px}
.rd-fileGlyph{display:inline-flex;flex:none;color:var(--dsw-alias-label-secondary,#57606a)}
.rd-fileName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rd-fileMeta{flex:none;font-size:11px;color:var(--dsw-alias-label-tertiary,#8c959f);font-variant-numeric:tabular-nums}
.rd-placeholder{padding:24px 16px;color:var(--dsw-alias-label-secondary,#57606a);font-size:12px;text-align:center}
.rd-placeholder .rd-btn{margin-top:10px}
.rd-mountNotice{flex:none;padding:5px 10px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rd-mountNotice[data-tone="ok"]{color:var(--dsw-alias-state-success-primary,#1a7f37)}
.rd-mountNotice[data-tone="error"]{color:var(--dsw-alias-state-error-primary,#cf222e)}
.rd-foot{flex:none;padding:5px 10px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rd-preview{position:fixed;z-index:1200;display:flex;flex-direction:column;min-width:260px;max-width:460px;border:.5px solid var(--dsw-alias-border-l2,rgba(0,0,0,.12));border-radius:var(--dsw-radius-md,6px);background:var(--dsw-alias-bg-overlay,#fff);color:var(--dsw-alias-label-primary,#1f2328);box-shadow:var(--dsw-elevation-panel,0 8px 28px rgba(0,0,0,.18));overflow:hidden}
.rd-previewHead{flex:none;display:flex;align-items:center;gap:8px;padding:7px 10px;border-bottom:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));font-size:12px}
.rd-previewName{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.rd-previewMeta{color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px;flex:none}
.rd-previewBody{flex:1;min-height:0;overflow:auto;padding:8px 10px}
.rd-pre{margin:0;font-family:var(--dsh-code-font-family,ui-monospace,SFMono-Regular,Consolas,monospace);font-size:11.5px;line-height:1.5;white-space:pre;overflow-x:auto}
.rd-previewNote{padding:10px;color:var(--dsw-alias-label-tertiary,#8c959f);font-size:12px}
.rd-previewFoot{flex:none;padding:4px 10px;border-top:.5px solid var(--dsw-alias-border-l1,rgba(0,0,0,.08));color:var(--dsw-alias-label-tertiary,#8c959f);font-size:11px;display:flex;justify-content:space-between;gap:8px}
`

    // ── settings section ────────────────────────────────────────────────────
    function DeviceBadge(props) {
      const device = props.device
      return h(
        'span',
        {
          className: 'rd-badge',
          'data-protocol': device?.protocol ?? 'ssh',
          'data-off': device?.enabled === false ? 'true' : undefined,
        },
        protocolLabel(device),
      )
    }

    function RemoteDevSettings(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate()
      const close = typeof props.close === 'function' ? props.close : () => {}
      const openFiles = typeof props.openFiles === 'function' ? props.openFiles : null

      const [state, setState] = useState({ status: 'loading', devices: [], capabilities: null, error: '' })
      const [draft, setDraft] = useState(null)
      const [saving, setSaving] = useState(false)
      const [formError, setFormError] = useState('')
      const [formNotice, setFormNotice] = useState('')
      const [testingDraft, setTestingDraft] = useState(false)
      const [draftTest, setDraftTest] = useState(null)
      const [rowTests, setRowTests] = useState({})
      const [notice, setNotice] = useState('')
      const [importState, setImportState] = useState(null)
      const [importBusy, setImportBusy] = useState(false)

      const refresh = useCallback(async () => {
        const data = await listDevices()
        if (data.ok === false) {
          setState({ status: 'error', devices: [], capabilities: null, error: data.error ?? t('settings.loadError') })
          return
        }
        if (typeof data.mountRootName === 'string' && data.mountRootName !== '') mountRootName = data.mountRootName
        setState({
          status: 'ready',
          devices: Array.isArray(data.devices) ? data.devices : [],
          capabilities: data.capabilities ?? null,
          error: '',
        })
      }, [t])

      useEffect(() => {
        refresh()
      }, [refresh])

      useEffect(() => {
        if (notice === '') return undefined
        const timer = setTimeout(() => setNotice(''), 3000)
        return () => clearTimeout(timer)
      }, [notice])

      const openImport = async () => {
        const data = await fetchSshConfig()
        if (data.ok === false) {
          setNotice(data.error ?? t('settings.importFailed'))
          return
        }
        const existing = new Set(
          state.devices.filter((device) => device.protocol === 'ssh').map((device) => device.ssh.host),
        )
        setImportState({
          file: typeof data.file === 'string' ? data.file : '',
          exists: data.exists !== false,
          hosts: Array.isArray(data.hosts) ? data.hosts : [],
          selected: new Set(),
          existing,
        })
      }

      const toggleImport = (alias) => {
        setImportState((current) => {
          if (current === null) return current
          const selected = new Set(current.selected)
          if (selected.has(alias)) selected.delete(alias)
          else selected.add(alias)
          return { ...current, selected }
        })
      }

      const selectAllImports = (select) => {
        setImportState((current) => {
          if (current === null) return current
          const selected = new Set()
          if (select) {
            for (const host of current.hosts) {
              if (!current.existing.has(host.alias)) selected.add(host.alias)
            }
          }
          return { ...current, selected }
        })
      }

      const runImport = async () => {
        if (importState === null || importBusy) return
        const aliases = [...importState.selected]
        if (aliases.length === 0) return
        setImportBusy(true)
        let count = 0
        let failure = ''
        for (const alias of aliases) {
          const data = await saveDevice({
            name: alias,
            protocol: 'ssh',
            enabled: true,
            defaultPath: '',
            ssh: { host: alias, port: '', identity: '', proxyJump: '' },
            wsl: { distro: '', user: '' },
          })
          if (data.ok === true) count += 1
          else failure = data.error ?? t('settings.importFailed')
        }
        setImportBusy(false)
        setImportState(null)
        await refresh()
        setNotice(count > 0
          ? t('settings.importDone', { count })
          : (failure !== '' ? failure : t('settings.importFailed')))
      }

      const startNew = () => {
        setDraft(blankDraft(state.capabilities))
        setFormError('')
        setFormNotice('')
        setDraftTest(null)
      }

      const startEdit = (device) => {
        setDraft(draftFromDevice(device))
        setFormError('')
        setFormNotice('')
        setDraftTest(null)
      }

      const update = (field, value) => {
        setDraft((current) => (current === null ? current : { ...current, [field]: value }))
      }

      const updateNested = (group, field, value) => {
        setDraft((current) => (current === null ? current : { ...current, [group]: { ...current[group], [field]: value } }))
      }

      const save = async () => {
        if (draft === null || saving) return
        setSaving(true)
        setFormError('')
        setFormNotice('')
        try {
          const data = await saveDevice(draftToRequest(draft))
          if (data.ok === false) {
            setFormError(data.error ?? t('settings.saveError'))
            return
          }
          setDraft(null)
          setNotice(t('settings.saved'))
          refresh()
        } finally {
          setSaving(false)
        }
      }

      const runDraftTest = async () => {
        if (draft === null || testingDraft) return
        setTestingDraft(true)
        setDraftTest(null)
        try {
          const data = await testDevice({
            ...draftToRequest(draft),
            id: undefined,
          })
          if (data.ok === false) setDraftTest({ tone: 'error', text: data.error ?? t('misc.failed') })
          else setDraftTest({ tone: 'ok', text: describeProbe(data, t) })
        } finally {
          setTestingDraft(false)
        }
      }

      const runSavedTest = async (device) => {
        setRowTests((current) => ({ ...current, [device.id]: { status: 'running' } }))
        const data = await testDevice({ id: device.id })
        setRowTests((current) => ({
          ...current,
          [device.id]: data.ok === false
            ? { status: 'error', text: data.error ?? t('misc.failed') }
            : { status: 'ok', text: describeProbe(data, t) },
        }))
      }

      const remove = async (device) => {
        const message = t('settings.deleteConfirm', { name: device.name })
        if (typeof window.confirm === 'function' && !window.confirm(message)) return
        const data = await deleteDevice(device.id)
        if (data.ok === false) {
          setNotice(data.error ?? t('settings.deleteError'))
          return
        }
        setNotice(t('settings.deleted'))
        if (draft?.id === device.id) setDraft(null)
        refresh()
      }

      const browse = (device) => {
        if (openFiles === null) return
        const opened = openFiles(device.id)
        if (opened === false) {
          setNotice(t('settings.noSession'))
          return
        }
        close()
      }

      const capabilities = state.capabilities
      const statusLine = capabilities === null ? '' : t('settings.capability', {
        ssh: capabilities.ssh === true ? t('settings.available') : t('settings.unavailable'),
        wsl: capabilities.wsl === true ? t('settings.available') : t('settings.unavailable'),
      })

      const devices = state.devices
      const body = []
      if (state.status === 'loading') {
        body.push(h('div', { key: 'loading', className: 'rd-empty' }, t('settings.loading')))
      } else if (state.status === 'error') {
        body.push(h(
          'div',
          { key: 'error', className: 'rd-placeholder' },
          h('div', { className: 'rd-error' }, state.error),
          h('button', { type: 'button', className: 'rd-btn', onClick: refresh }, t('files.retry')),
        ))
      } else if (devices.length === 0) {
        body.push(h('div', { key: 'empty', className: 'rd-empty' }, t('settings.empty')))
      } else {
        for (const device of devices) {
          const test = rowTests[device.id]
          body.push(h(
            'div',
            { className: 'rd-row', key: device.id },
            h('span', { className: 'rd-fileGlyph' }, h(Glyph, { name: 'server', size: 18 })),
            h(
              'div',
              { className: 'rd-rowMain' },
              h(
                'div',
                { className: 'rd-rowTitle' },
                h('span', { className: 'rd-rowName' }, device.name),
                h(DeviceBadge, { device }),
                device.enabled === false ? h('span', { className: 'rd-dim' }, t('settings.disabled')) : null,
              ),
              h('div', { className: 'rd-rowTarget' }, deviceTarget(device)),
              device.defaultPath ? h('div', { className: 'rd-rowNote' }, device.defaultPath) : null,
              test === undefined ? null : h(
                'div',
                {
                  className: 'rd-rowNote',
                  'data-tone': test.status === 'ok' ? 'ok' : test.status === 'error' ? 'error' : undefined,
                },
                test.status === 'running' ? t('settings.testing') : test.text,
              ),
            ),
            h(
              'div',
              { className: 'rd-actions' },
              h('button', {
                type: 'button',
                className: 'rd-btn',
                disabled: test?.status === 'running',
                onClick: () => runSavedTest(device),
              }, test?.status === 'running'
                ? h(Glyph, { name: 'spinner', size: 13, className: 'rd-spin' })
                : h(Glyph, { name: 'check', size: 13 }), t('settings.test')),
              h('button', {
                type: 'button',
                className: 'rd-btn',
                disabled: openFiles === null || device.enabled === false,
                onClick: () => browse(device),
              }, h(Glyph, { name: 'folder', size: 13 }), t('settings.browse')),
              h('button', {
                type: 'button',
                className: 'rd-iconBtn',
                title: t('settings.edit'),
                'aria-label': t('settings.edit'),
                onClick: () => startEdit(device),
              }, h(Glyph, { name: 'edit', size: 15 })),
              h('button', {
                type: 'button',
                className: 'rd-iconBtn',
                title: t('settings.delete'),
                'aria-label': t('settings.delete'),
                onClick: () => remove(device),
              }, h(Glyph, { name: 'trash', size: 15 })),
            ),
          ))
        }
      }

      const form = draft === null ? null : h(
        'div',
        { className: 'rd-form' },
        h('div', { className: 'rd-formHead' }, draft.id === undefined ? t('settings.newTitle') : t('settings.editTitle')),
        h(
          'div',
          { className: 'rd-field' },
          h('span', { className: 'rd-label' }, t('settings.name')),
          h('input', {
            className: 'rd-input',
            value: draft.name,
            placeholder: t('settings.namePlaceholder'),
            maxLength: 80,
            onChange: (event) => update('name', event.target.value),
          }),
        ),
        h(
          'div',
          { className: 'rd-field' },
          h('span', { className: 'rd-label' }, t('settings.protocol')),
          h(
            'div',
            { className: 'rd-tabs', role: 'tablist' },
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'rd-tab',
              'data-active': draft.protocol === 'ssh' ? 'true' : 'false',
              'aria-selected': draft.protocol === 'ssh',
              onClick: () => update('protocol', 'ssh'),
            }, 'SSH'),
            h('button', {
              type: 'button',
              role: 'tab',
              className: 'rd-tab',
              'data-active': draft.protocol === 'wsl' ? 'true' : 'false',
              'aria-selected': draft.protocol === 'wsl',
              onClick: () => update('protocol', 'wsl'),
            }, 'WSL'),
          ),
        ),
        draft.protocol === 'ssh'
          ? h(
            'div',
            { className: 'rd-grid' },
            h(
              'div',
              { className: 'rd-field full' },
              h('span', { className: 'rd-label' }, t('settings.host')),
              h('input', {
                className: 'rd-input',
                value: draft.ssh.host,
                placeholder: t('settings.hostHint'),
                spellCheck: false,
                onChange: (event) => updateNested('ssh', 'host', event.target.value),
              }),
            ),
            h(
              'div',
              { className: 'rd-field' },
              h('span', { className: 'rd-label' }, t('settings.port')),
              h('input', {
                className: 'rd-input',
                value: draft.ssh.port,
                inputMode: 'numeric',
                placeholder: '22',
                onChange: (event) => updateNested('ssh', 'port', event.target.value),
              }),
            ),
            h(
              'div',
              { className: 'rd-field' },
              h('span', { className: 'rd-label' }, t('settings.proxyJump')),
              h('input', {
                className: 'rd-input',
                value: draft.ssh.proxyJump,
                spellCheck: false,
                onChange: (event) => updateNested('ssh', 'proxyJump', event.target.value),
              }),
            ),
            h(
              'div',
              { className: 'rd-field full' },
              h('span', { className: 'rd-label' }, t('settings.identity')),
              h('input', {
                className: 'rd-input',
                value: draft.ssh.identity,
                spellCheck: false,
                onChange: (event) => updateNested('ssh', 'identity', event.target.value),
              }),
            ),
          )
          : h(
            'div',
            { className: 'rd-grid' },
            h(
              'div',
              { className: 'rd-field' },
              h('span', { className: 'rd-label' }, t('settings.distro')),
              h('input', {
                className: 'rd-input',
                value: draft.wsl.distro,
                spellCheck: false,
                onChange: (event) => updateNested('wsl', 'distro', event.target.value),
              }),
            ),
            h(
              'div',
              { className: 'rd-field' },
              h('span', { className: 'rd-label' }, t('settings.user')),
              h('input', {
                className: 'rd-input',
                value: draft.wsl.user,
                spellCheck: false,
                onChange: (event) => updateNested('wsl', 'user', event.target.value),
              }),
            ),
          ),
        h(
          'div',
          { className: 'rd-field full' },
          h('span', { className: 'rd-label' }, t('settings.defaultPath')),
          h('input', {
            className: 'rd-input',
            value: draft.defaultPath,
            placeholder: t('settings.defaultPathPlaceholder'),
            spellCheck: false,
            onChange: (event) => update('defaultPath', event.target.value),
          }),
        ),
        h(
          'label',
          { className: 'rd-check' },
          h('input', {
            type: 'checkbox',
            checked: draft.enabled,
            onChange: (event) => update('enabled', event.target.checked),
          }),
          t('settings.enabled'),
        ),
        formError === '' ? null : h('div', { className: 'rd-error' }, formError),
        draftTest === null ? null : h(
          'div',
          { className: 'rd-rowNote', 'data-tone': draftTest.tone },
          draftTest.text,
        ),
        formNotice === '' ? null : h('div', { className: 'rd-notice' }, formNotice),
        h(
          'div',
          { className: 'rd-formActions' },
          h('button', {
            type: 'button',
            className: 'rd-btn primary',
            disabled: saving,
            onClick: save,
          }, saving ? h(Glyph, { name: 'spinner', size: 13, className: 'rd-spin' }) : null, t('settings.save')),
          h('button', {
            type: 'button',
            className: 'rd-btn',
            disabled: testingDraft || saving,
            onClick: runDraftTest,
          }, testingDraft
            ? h(Glyph, { name: 'spinner', size: 13, className: 'rd-spin' })
            : h(Glyph, { name: 'spark', size: 13 }), t('settings.test')),
          h('button', {
            type: 'button',
            className: 'rd-btn ghost',
            disabled: saving,
            onClick: () => { setDraft(null); setFormError('') },
          }, t('settings.cancel')),
        ),
      )

      return h(
        'div',
        { className: 'rd-section' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'rd-sectionHead' },
          h(
            'div',
            { className: 'rd-sectionText' },
            h('div', { className: 'rd-title' }, t('settings.title')),
            h('div', { className: 'rd-desc' }, t('settings.description')),
            statusLine === '' ? null : h('div', { className: 'rd-cap' }, statusLine),
          ),
          h(
            'div',
            { className: 'rd-headActions' },
            h('button', {
              type: 'button',
              className: 'rd-btn',
              onClick: openImport,
            }, h(Glyph, { name: 'server', size: 13 }), t('settings.import')),
            h('button', {
              type: 'button',
              className: 'rd-btn primary',
              onClick: startNew,
            }, h(Glyph, { name: 'plus', size: 13 }), t('settings.add')),
          ),
        ),
        notice === '' ? null : h('div', { className: 'rd-notice' }, notice),
        importState === null ? null : renderImportPanel(importState, t, {
          toggle: toggleImport,
          selectAll: selectAllImports,
          import: runImport,
          cancel: () => setImportState(null),
          busy: importBusy,
        }),
        body,
        form,
      )
    }

    /**
     * "user@host · Linux x86_64" description of one probe result.
     */
    function describeProbe(data, t) {
      const info = data?.info
      const effective = describeEffective(data?.effective)
      if (info === undefined || info === null) {
        return t('settings.testOk') + (effective === '' ? '' : ' · ' + effective)
      }
      const who = [info.user, info.host].filter((part) => typeof part === 'string' && part !== '').join('@')
      const parts = [who, info.uname].filter((part) => typeof part === 'string' && part !== '')
      if (effective !== '') parts.push(effective)
      return t('settings.testOk') + (parts.length === 0 ? '' : ' · ' + parts.join(' · '))
    }

    /** Effective user@host:port (or WSL distro) resolved from the local SSH client. */
    function describeEffective(effective) {
      if (effective === undefined || effective === null) return ''
      if (effective.kind === 'wsl') {
        return 'WSL ' + (effective.distro === '' ? 'default' : effective.distro)
          + (effective.user === '' ? '' : ' as ' + effective.user)
      }
      const who = [effective.user, effective.hostname].filter((part) => typeof part === 'string' && part !== '').join('@')
      if (who === '') return ''
      return who + (typeof effective.port === 'string' && effective.port !== '' ? ':' + effective.port : '')
    }

    /**
     * The ~/.ssh/config import picker: one row per discovered alias.
     */
    function renderImportPanel(state, t, actions) {
      const rows = state.hosts.length === 0
        ? [h('div', { className: 'rd-empty', key: 'empty' }, t('settings.importEmpty'))]
        : state.hosts.map((host) => {
          const added = state.existing.has(host.alias)
          const checked = state.selected.has(host.alias)
          const target = [host.user, host.hostname].filter((part) => part !== '').join('@')
            + (host.port === '' ? '' : ':' + host.port)
          return h(
            'label',
            { className: 'rd-importRow', key: host.alias, 'data-added': added ? 'true' : undefined },
            h('input', {
              type: 'checkbox',
              checked: checked,
              disabled: added || actions.busy,
              onChange: () => actions.toggle(host.alias),
            }),
            h('span', { className: 'rd-importAlias' }, host.alias),
            h('span', { className: 'rd-importTarget' }, target),
            added ? h('span', { className: 'rd-dim' }, t('settings.importExists')) : null,
          )
        })
      return h(
        'div',
        { className: 'rd-import' },
        h(
          'div',
          { className: 'rd-importHead' },
          h('div', null,
            h('div', { className: 'rd-formHead' }, t('settings.importTitle')),
            h('div', { className: 'rd-dim' }, t('settings.importFile') + ': ' + state.file)),
          h(
            'div',
            { className: 'rd-actions' },
            h('button', {
              type: 'button',
              className: 'rd-btn ghost',
              disabled: actions.busy,
              onClick: () => actions.selectAll(true),
            }, t('settings.importSelectAll')),
            h('button', {
              type: 'button',
              className: 'rd-btn ghost',
              disabled: actions.busy,
              onClick: () => actions.selectAll(false),
            }, t('settings.importNone')),
          ),
        ),
        h('div', { className: 'rd-importList' }, rows),
        h(
          'div',
          { className: 'rd-formActions' },
          h('button', {
            type: 'button',
            className: 'rd-btn primary',
            disabled: actions.busy || state.selected.size === 0,
            onClick: actions.import,
          }, actions.busy
            ? h(Glyph, { name: 'spinner', size: 13, className: 'rd-spin' })
            : null, t('settings.importDo', { count: state.selected.size })),
          h('button', {
            type: 'button',
            className: 'rd-btn ghost',
            disabled: actions.busy,
            onClick: actions.cancel,
          }, t('settings.importCancel')),
        ),
      )
    }

    // ── remote file browser ─────────────────────────────────────────────────
    function RemoteFilesBody(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate()
      const useTabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo : () => undefined
      const tabInfo = useTabInfo()
      const navParams = tabInfo?.tab?.navigation?.params
      const paramDeviceId = navParams !== null && typeof navParams === 'object' && typeof navParams.deviceId === 'string'
        ? navParams.deviceId
        : ''

      const [devices, setDevices] = useState([])
      const [deviceId, setDeviceId] = useState('')
      const [path, setPath] = useState('')
      const [listing, setListing] = useState(null)
      const [status, setStatus] = useState('loading')
      const [error, setError] = useState('')
      const [preview, setPreview] = useState(null)
      const [mountState, setMountState] = useState(null)

      const loadSeq = useRef(0)
      const previewSeq = useRef(0)
      const hoverTimer = useRef(null)
      const loadRef = useRef(null)

      const load = useCallback(async (device, target) => {
        const seq = ++loadSeq.current
        setStatus('loading')
        setError('')
        setPreview(null)
        previewSeq.current += 1
        const data = await listRemotePath(device.id, target)
        if (seq !== loadSeq.current) return
        if (data.ok === false) {
          setStatus('error')
          setError(data.error ?? t('files.error'))
          setListing(null)
          return
        }
        setListing(data.listing)
        setPath(data.listing.path)
        setStatus('ready')
      }, [t])
      loadRef.current = load

      useEffect(() => {
        let disposed = false
        listDevices().then((data) => {
          if (disposed) return
          if (data.ok === false) {
            setStatus('error')
            setError(data.error ?? t('settings.loadError'))
            return
          }
          if (typeof data.mountRootName === 'string' && data.mountRootName !== '') mountRootName = data.mountRootName
          const list = Array.isArray(data.devices) ? data.devices : []
          setDevices(list)
          if (list.length === 0) {
            setStatus('empty')
            return
          }
          const preferred = list.find((device) => device.id === paramDeviceId && device.enabled !== false)
            ?? list.find((device) => device.enabled !== false)
            ?? list[0]
          setDeviceId(preferred.id)
          loadRef.current(preferred, preferred.defaultPath ?? '')
        })
        return () => { disposed = true }
      }, [paramDeviceId, t])

      // A "Browse files" click on an already-open tab navigates that tab to the
      // requested device instead of silently keeping the old one.
      useEffect(() => {
        if (paramDeviceId === '' || devices.length === 0 || deviceId === '') return
        const target = devices.find((device) => device.id === paramDeviceId)
        if (target === undefined || target.id === deviceId) return
        setDeviceId(target.id)
        loadRef.current(target, target.defaultPath ?? '')
      }, [paramDeviceId, devices, deviceId])

      useEffect(() => () => {
        if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
      }, [])

      useEffect(() => {
        if (preview === null || preview.pinned !== true) return undefined
        const onKeyDown = (event) => {
          if (event.key === 'Escape') setPreview(null)
        }
        document.addEventListener('keydown', onKeyDown)
        return () => document.removeEventListener('keydown', onKeyDown)
      }, [preview])

      const device = devices.find((row) => row.id === deviceId)

      const openWorkspace = async () => {
        if (device === undefined || mountState?.busy === true) return
        setMountState({ busy: true })
        try {
          const data = await mountRemoteWorkspace(device.id, path)
          if (data.ok === false) {
            setMountState({ busy: false, tone: 'error', text: data.error ?? t('files.mountFailed') })
            return
          }
          const suffix = data.registered === true ? '' : ' · ' + (data.note ?? '')
          setMountState({ busy: false, tone: 'ok', text: t('files.mountDone', { path: data.mountPath }) + suffix })
        } catch (failure) {
          setMountState({ busy: false, tone: 'error', text: messageOf(failure) })
        }
      }

      const openDevice = (nextId) => {
        const next = devices.find((row) => row.id === nextId)
        if (next === undefined) return
        setDeviceId(next.id)
        load(next, next.defaultPath ?? '')
      }

      const navigate = (target) => {
        if (device === undefined) return
        load(device, target)
      }

      const openPreview = (entry, element, pinned) => {
        if (device === undefined) return
        const seq = ++previewSeq.current
        let rect = null
        try {
          rect = element.getBoundingClientRect()
        } catch {
          rect = null
        }
        setPreview({
          entry,
          rect,
          pinned: pinned === true,
          status: 'loading',
          file: null,
          error: '',
        })
        readRemoteFile(device.id, entry.path, PREVIEW_BYTES).then((data) => {
          if (seq !== previewSeq.current) return
          setPreview((current) => {
            if (current === null) return current
            if (data.ok === false) return { ...current, status: 'error', error: data.error ?? t('files.error') }
            return { ...current, status: 'ready', file: data.file }
          })
        })
      }

      const schedulePreview = (event, entry) => {
        if (entry.kind !== 'file') return
        if (preview !== null && preview.pinned === true) return
        if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
        const element = event.currentTarget
        hoverTimer.current = setTimeout(() => {
          hoverTimer.current = null
          openPreview(entry, element, false)
        }, PREVIEW_DELAY_MS)
      }

      const cancelPreview = () => {
        if (hoverTimer.current !== null) {
          clearTimeout(hoverTimer.current)
          hoverTimer.current = null
        }
        previewSeq.current += 1
        setPreview((current) => (current !== null && current.pinned === true ? current : null))
      }

      const clickEntry = (entry, event) => {
        if (entry.kind === 'dir') {
          navigate(entry.path)
          return
        }
        if (hoverTimer.current !== null) clearTimeout(hoverTimer.current)
        openPreview(entry, event.currentTarget, true)
      }

      const crumbs = listing === null ? [] : breadcrumb(listing.path)
      const rows = []
      if (status === 'loading') {
        rows.push(h('div', { className: 'rd-placeholder', key: 'loading' }, t('files.loading')))
      } else if (status === 'empty') {
        rows.push(h('div', { className: 'rd-placeholder', key: 'empty' }, t('files.noDevices')))
      } else if (status === 'error') {
        rows.push(h(
          'div',
          { className: 'rd-placeholder', key: 'error' },
          h('div', null, error),
          h('button', {
            type: 'button',
            className: 'rd-btn',
            onClick: () => {
              if (device !== undefined) load(device, path)
            },
          }, t('files.retry')),
        ))
      } else if (listing !== null && listing.entries.length === 0) {
        rows.push(h('div', { className: 'rd-placeholder', key: 'none' }, t('files.empty')))
      } else if (listing !== null) {
        for (const entry of listing.entries) {
          const folder = entry.kind === 'dir'
          rows.push(h(
            'button',
            {
              type: 'button',
              className: 'rd-fileRow',
              key: entry.path,
              title: entry.path,
              onMouseEnter: (event) => schedulePreview(event, entry),
              onMouseLeave: cancelPreview,
              onFocus: (event) => schedulePreview(event, entry),
              onBlur: cancelPreview,
              onClick: (event) => clickEntry(entry, event),
            },
            h('span', { className: 'rd-fileGlyph' }, h(Glyph, { name: entryIconName(entry.kind), size: 15 })),
            h('span', { className: 'rd-fileName' }, entry.name),
            h(
              'span',
              { className: 'rd-fileMeta' },
              folder ? t('files.folder') : entry.kind === 'link' ? t('files.link') : formatSize(entry.size),
            ),
          ))
        }
      }

      const head = h(
        'div',
        { className: 'rd-filesHead' },
        h('select', {
          className: 'rd-select',
          value: deviceId,
          'aria-label': t('files.device'),
          disabled: devices.length === 0,
          onChange: (event) => openDevice(event.target.value),
        }, devices.map((row) => h(
          'option',
          { key: row.id, value: row.id },
          row.name + (row.enabled === false ? ' · ' + t('settings.disabled') : ''),
        ))),
        h('button', {
          type: 'button',
          className: 'rd-iconBtn',
          title: t('files.mount'),
          'aria-label': t('files.mount'),
          disabled: device === undefined || status === 'loading' || mountState?.busy === true,
          onClick: openWorkspace,
        }, h(Glyph, { name: 'folder', size: 15 })),
        h('button', {
          type: 'button',
          className: 'rd-iconBtn',
          title: t('files.refresh'),
          'aria-label': t('files.refresh'),
          disabled: device === undefined || status === 'loading',
          onClick: () => { if (device !== undefined) load(device, path) },
        }, h(Glyph, { name: 'refresh', size: 15 })),
      )

      const pathBar = h(
        'div',
        { className: 'rd-pathBar' },
        h('button', {
          type: 'button',
          className: 'rd-iconBtn',
          title: t('files.up'),
          'aria-label': t('files.up'),
          disabled: listing === null || listing.parent === null || listing.parent === undefined,
          onClick: () => { if (listing !== null && listing.parent) navigate(listing.parent) },
        }, h(Glyph, { name: 'up', size: 14 })),
        h('button', {
          type: 'button',
          className: 'rd-crumb',
          'data-current': crumbs.length === 0 ? 'true' : undefined,
          onClick: () => navigate('/'),
        }, '/'),
        crumbs.map((crumb, index) => h(
          React.Fragment,
          { key: crumb.path },
          h('span', { className: 'rd-sep' }, '›'),
          h('button', {
            type: 'button',
            className: 'rd-crumb',
            'data-current': index === crumbs.length - 1 ? 'true' : undefined,
            onClick: () => navigate(crumb.path),
          }, crumb.name),
        )),
      )

      const footerText = listing === null
        ? t('files.hint')
        : [listing.user === '' ? '' : listing.user, listing.path].filter((part) => part !== '').join('  ')
      const mountNotice = mountState === null ? null : h(
        'div',
        { className: 'rd-mountNotice', 'data-tone': mountState.tone ?? 'info' },
        mountState.busy === true ? t('files.mounting') : mountState.text,
      )
      const footer = h(
        'div',
        { className: 'rd-foot' },
        listing !== null && listing.truncated
          ? t('files.truncated', { count: listing.entries.length }) + ' · ' + footerText
          : footerText,
      )

      const previewCard = preview === null ? null : renderPreview(preview, t, () => {
        previewSeq.current += 1
        setPreview(null)
      })

      return h(
        'div',
        { className: 'rd-files', 'data-rd-files': TAB_KIND },
        h('style', null, CSS),
        head,
        pathBar,
        mountNotice,
        h(
          'div',
          {
            className: 'rd-list',
            onScroll: () => {
              if (preview !== null) {
                previewSeq.current += 1
                setPreview(null)
              }
            },
          },
          rows,
        ),
        footer,
        previewCard,
      )
    }

    /**
     * The floating hover/pinned preview. Rendered into `document.body` through a
     * portal when ReactDOM is available, so the fixed card is not clipped by the
     * Sidebar's scroll container.
     */
    function renderPreview(preview, t, close) {
      const entry = preview.entry
      const file = preview.file
      let body
      let note = ''
      if (preview.status === 'loading') {
        body = h('div', { className: 'rd-previewNote' }, t('files.previewLoading'))
      } else if (preview.status === 'error') {
        body = h('div', { className: 'rd-previewNote', 'data-tone': 'error' }, preview.error)
      } else if (file !== null && file !== undefined) {
        const bytes = decodeBase64Bytes(file.base64)
        if (looksBinary(bytes)) {
          body = h('div', { className: 'rd-previewNote' }, t('files.previewBinary'))
        } else {
          const text = textLines(decodeText(bytes), PREVIEW_LINES)
          body = text.trim() === ''
            ? h('div', { className: 'rd-previewNote' }, t('files.previewEmpty'))
            : h('pre', { className: 'rd-pre' }, text)
          if (file.truncated === true) note = t('files.previewTruncated', { size: formatSize(file.size) })
        }
      } else {
        body = h('div', { className: 'rd-previewNote' }, t('files.previewLoading'))
      }

      let style = {}
      if (preview.rect !== null && typeof window !== 'undefined') {
        const gap = 10
        const width = Math.min(440, Math.max(280, window.innerWidth - 32))
        let left = preview.rect.right + gap
        if (left + width > window.innerWidth - 8) left = Math.max(8, preview.rect.left - width - gap)
        const top = Math.max(8, Math.min(preview.rect.top - 4, window.innerHeight - 120))
        const maxHeight = Math.max(120, window.innerHeight - top - 16)
        style = { left: left + 'px', top: top + 'px', width: width + 'px', maxHeight: maxHeight + 'px' }
      } else {
        style = { left: '16px', top: '16px', width: '360px', maxHeight: '320px' }
      }

      const card = h(
        'div',
        { className: 'rd-preview', style, role: 'dialog', 'aria-label': entry.name, 'data-preview-path': entry.path },
        h(
          'div',
          { className: 'rd-previewHead' },
          h('span', { className: 'rd-fileGlyph' }, h(Glyph, { name: entryIconName(entry.kind), size: 14 })),
          h('span', { className: 'rd-previewName' }, entry.name),
          h('span', { className: 'rd-previewMeta' }, formatSize(entry.size)),
          h('button', {
            type: 'button',
            className: 'rd-iconBtn',
            title: t('files.previewClose'),
            'aria-label': t('files.previewClose'),
            onClick: close,
          }, h(Glyph, { name: 'close', size: 13 })),
        ),
        h('div', { className: 'rd-previewBody' }, body),
        note === '' ? null : h('div', { className: 'rd-previewFoot' }, h('span', null, note)),
      )

      if (ReactDOM !== null && typeof ReactDOM.createPortal === 'function' && typeof document !== 'undefined') {
        return ReactDOM.createPortal(card, document.body)
      }
      return card
    }

    /**
     * Build the mount matcher from the Host's mount root name.
     */
    function escapeRegExp(value) {
      return String(value).replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    }

    /** The preset id recorded on one session, if any. */
    function presetOf(summary, projections) {
      const values = summary?.projectionValues ?? projections?.values
      const preset = values?.agentPreset
      return typeof preset === 'string' ? preset : ''
    }

    /** The session filling the center column. */
    function mainViewSessionId(byId) {
      if (byId === undefined || byId === null) return undefined
      for (const row of Object.values(byId)) {
        if (row !== undefined && (row.retainedBy?.mainView ?? 0) > 0) {
          return typeof row.id === 'string' ? row.id : undefined
        }
      }
      return undefined
    }

    /** Read an optional client service without failing when it is absent. */
    function readService(ctx, name) {
      try {
        if (ctx?.[name] !== undefined) return ctx[name]
        return typeof ctx.get === 'function' ? ctx.get(name) : undefined
      } catch {
        return undefined
      }
    }

    // ── workspace directory flow (kernel >= 0.3) ────────────────────────────
    /** The three holes ui-workspace declares for the add-workspace interaction. */
    const DIRECTORY_FLOW_HOLES = [
      'conversation.hero.workspace.directoryFlow',
      'sidebar.workspaces.directoryFlow',
      'workspace.picker.directoryFlow',
    ]
    /** Provider Factory installed by the in-app browse surface (static roster). */
    const DIRECTORY_BROWSE_SURFACE = 'directory.browser.web'
    /** Boot advertisement written by the adaptive picker's Host face. */
    const DIRECTORY_BACKEND_GLOBAL = '__DSH_DIRECTORY_PICKER_BACKEND__'

    /**
     * One hole's occupant: forward the owner conversation to the unified
     * `directory.browser` Factory, which routes it to the in-app browse dialog.
     */
    function DirectoryFlowOutlet(props) {
      if (typeof props.renderFactorySlot !== 'function') return null
      return props.renderFactorySlot('directory.browser', {
        open: props.open,
        busy: props.busy,
        onPicked: props.onPicked,
        onCancel: props.onCancel,
        onError: props.onError,
      }, { fallback: null })
    }

    /** The unified `directory.browser` definition: a renderless router to the browse surface. */
    function DirectoryBrowserRouter(props) {
      return props.renderFactorySlot(DIRECTORY_BROWSE_SURFACE, {
        open: props.open,
        busy: props.busy,
        onPicked: props.onPicked,
        onCancel: props.onCancel,
        onError: props.onError,
      }, { fallback: null })
    }

    /**
     * Fill the workspace directory-flow holes ourselves.
     *
     * Kernel >= 0.3 fills them from `@deepseek-ai/dsh-host-directory-picker-auto`'s
     * browser half, and disabling that row (this deployment does: its `native`
     * choice cannot list remote trees) leaves a concrete backend row that serves
     * `ctx.directoryPicker` only — with no browser surface, so every workspace
     * picker loses its "Add workspace…" entry. Occupying the holes with the
     * browse provider's Factory restores the in-app dialog (device rows included).
     *
     * Backs off automatically when the adaptive row is composed: its browser half
     * advertises the chosen backend before this plugin's client runs, and both
     * would register the same Factory.
     */
    function installDirectoryFlow(ctx) {
      try {
        const slots = ctx?.slots
        if (slots === undefined || slots === null) return
        if (typeof slots.registerFactory !== 'function' || typeof slots.inject !== 'function') return
        if (typeof globalThis !== 'undefined' && globalThis[DIRECTORY_BACKEND_GLOBAL] !== undefined) return
        ctx.effect(
          () => slots.registerFactory(
            { name: 'directory.browser', scope: 'root', inject: () => ({ surface: DIRECTORY_BROWSE_SURFACE }) },
            DirectoryBrowserRouter,
          ),
          'dsh-remote-dev: directory.browser router',
        )
        for (const hole of DIRECTORY_FLOW_HOLES) {
          slots.inject(hole, () => slots.register({ name: hole }, DirectoryFlowOutlet))
        }
      } catch (error) {
        ctx?.logger?.warn?.('dsh-remote-dev: workspace directory flow not installed: ' + String(error?.message ?? error))
      }
    }

    // ── plugin ──────────────────────────────────────────────────────────────
    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-remote-dev: dictionaries')
        installDirectoryFlow(ctx)

        const t = (key, params) => {
          try {
            return ctx.locale.bind(NS)(key, params)
          } catch {
            return key
          }
        }

        // Captured when the right Sidebar is present; the settings section uses it
        // to open the file browser without depending on a root-context lookup.
        let sidebarRightApi = null

        ctx.slots.inject('settings.section', () => ctx.slots.register(
          {
            name: 'settings.section',
            id: SETTINGS_SECTION_ID,
            order: 55,
            label: () => t('settings.nav'),
            locale: NS,
            inject: () => ({
              openFiles: sidebarRightApi === null
                ? null
                : (deviceId) => {
                  try {
                    sidebarRightApi.openTab(TAB_KIND, { params: { deviceId } })
                    return true
                  } catch (error) {
                    ctx.logger?.warn?.('dsh-remote-dev: could not open the file browser: ' + messageOf(error))
                    return false
                  }
                },
            }),
          },
          RemoteDevSettings,
        ))

        ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
          { name: 'settings.section.icon', id: SETTINGS_SECTION_ID, locale: NS },
          (props) => h('span', { className: 'rd-fileGlyph' }, h(Glyph, { name: 'device', size: props.size ?? 16 })),
        ))

        // A session whose workspace is a remote-dev mount opens in the Remote
        // SSH composition automatically (one attempt per session, so a manual
        // mode choice is never fought).
        const isMountCwd = (value) => typeof value === 'string'
          && (new RegExp('[\\\\/]' + escapeRegExp(mountRootName) + '[\\\\/]', 'iu').test(value)
            || /[\\/]\.dsh-ssh[\\/]ssh-/iu.test(value)
            || /^\\\\wsl(?:\.localhost|\$)\\/iu.test(value))
        const applyPreset = (sessions) => {
          if (sessions?.list === undefined) return
          const remote = readService(ctx, 'remote')
          const api = remote?.agentPresets
          if (typeof api?.select !== 'function') {
            ctx.logger?.info?.('dsh-remote-dev: agent-presets remote is unavailable; remote world not applied')
            return
          }
          const attempted = new Set()
          let disposed = false
          const sync = () => {
            if (disposed) return
            const list = sessions.list.getSnapshot()
            const byId = list?.byId
            if (byId === undefined || byId === null) return
            // Every blank Session that sits on a mount belongs to the remote
            // world, not just the one the centre column happens to show: the
            // hero creates the blank before the composer is even usable, and
            // the mode chip has to read "Remote" by then.
            for (const summary of Object.values(byId)) {
              if (summary === undefined || summary === null || summary.blank !== true) continue
              const sessionId = typeof summary.id === 'string' ? summary.id : undefined
              if (sessionId === undefined) continue
              if (attempted.has(sessionId)) continue
              if (!isMountCwd(summary.cwd)) continue
              if (presetOf(summary, list.projectionsBySession?.[sessionId]) === WORLD_PRESET) continue
              attempted.add(sessionId)
              Promise.resolve(api.select(sessionId, WORLD_PRESET)).then((result) => {
                if (result?.ok === false) {
                  ctx.logger?.info?.('dsh-remote-dev: remote world refused for ' + sessionId)
                }
              }, (failure) => {
                ctx.logger?.warn?.('dsh-remote-dev: remote world selection failed: ' + messageOf(failure))
              })
            }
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
        if (typeof ctx.inject === 'function') {
          ctx.inject(['sessions'], (scope) => applyPreset(scope.sessions))
        }

        ctx.inject(['sidebarRight', 'sidebarRightTabs'], (scope) => {
          sidebarRightApi = scope.sidebarRight
          // 不贡献 guide 入口：右侧栏「开始」列表里不再有「远程文件」卡片。
          // tab 类型本身仍注册，设置页「浏览文件」/「作为工作区打开」照旧能开。
          scope.effect(() => scope.sidebarRightTabs.register({
            id: TAB_ID,
            kind: TAB_KIND,
            priority: 'extension',
            keepMounted: true,
            title: () => t('files.title'),
          }), 'dsh-remote-dev: rightbar tab type')

          scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register(
            { name: 'sidebar.right.pane.tab', key: TAB_ID, locale: NS },
            RemoteFilesBody,
          ))
        })
      },
    }

  },
})
