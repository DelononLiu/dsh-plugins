/**
 * Shared test helpers: temporary project directories, a fake command context,
 * and builders for hand-written Task files.
 *
 * @module dsh-ai-project/test/helpers
 */

import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'
import { runTaskCommand } from '../src/verbs.js'
import { createLocalFs } from './local-fs.mjs'

/** Fixed clock used by most tests. */
export const NOW = () => new Date(2026, 10, 29, 10, 30)

/**
 * Create an isolated project directory.
 *
 * @param {import('node:test').TestContext} t - registers automatic cleanup.
 * @returns {Promise<string>} absolute temp directory.
 */
export async function project(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-ai-project-'))
  t.after(async () => { await rm(dir, { recursive: true, force: true }) })
  return dir
}

/**
 * Run one `/task` line against a project directory.
 *
 * @param {string} dir - project root.
 * @param {string} rawInput - text after the command name.
 * @param {{ config?: object, now?: () => Date }} [options]
 * @returns {Promise<{ kind: 'success' | 'error', text: string }>}
 */
export function run(dir, rawInput, options = {}) {
  return runTaskCommand({
    rawInput,
    cwd: dir,
    config: { root: dir, tasksDir: 'tasks', nextLimit: 3, ...options.config },
    now: options.now ?? NOW,
    fs: createLocalFs(),
    dispatch: options.dispatch,
  })
}

/**
 * Boot the plugin against a fake Cordis context.
 *
 * @param {object} rawConfig - loader row config.
 * @returns {{ ctx: object, definitions: object[], dispose: () => void }}
 */
export function boot(rawConfig, services = {}) {
  const definitions = []
  const toolDefinitions = []
  const disposers = []
  const tools = {
    register(tool) {
      toolDefinitions.push(tool)
      return () => {
        const index = toolDefinitions.indexOf(tool)
        if (index !== -1) toolDefinitions.splice(index, 1)
      }
    },
  }
  const ctx = {
    fs: createLocalFs(),
    commands: {
      register(definition) {
        definitions.push(definition)
        return () => {
          const index = definitions.indexOf(definition)
          if (index !== -1) definitions.splice(index, 1)
        }
      },
    },
    tools,
    effect(execute) {
      const disposer = execute()
      disposers.push(disposer)
      return disposer
    },
    inject(names, callback) {
      if (!Array.isArray(names) || !names.includes('tools')) return
      callback({
        ...ctx,
        tools,
        effect: ctx.effect,
        logger: { info() {}, warn() {}, error() {} },
      })
    },
    get(name) {
      return services[name]
    },
  }
  apply(ctx, rawConfig)
  return {
    ctx,
    definitions,
    toolDefinitions,
    dispose() {
      for (const disposer of disposers.reverse()) disposer?.()
    },
  }
}

/**
 * Invoke a registered command handler the way the kernel would.
 *
 * @param {object} definition - registered command definition.
 * @param {{ cwd?: string, rawInput?: string, agent?: object }} input
 * @returns {Promise<{ kind: 'success' | 'error', text: string }>}
 */
export function invoke(definition, input = {}) {
  return definition.handler({
    commandId: 'test-command',
    agent: input.agent ?? { session: { header: input.cwd === undefined ? {} : { cwd: input.cwd } } },
    rawInput: input.rawInput ?? '',
    attachments: [],
    signal: new AbortController().signal,
  })
}

/**
 * Write a hand-authored Task file.
 *
 * @param {string} dir - project root.
 * @param {{
 *   id?: string,
 *   title?: string,
 *   turn?: string,
 *   status?: string,
 *   priority?: string,
 *   session?: string,
 *   acceptance?: string[],
 *   records?: string[],
 *   body?: string,
 * }} task
 * @param {{ tasksDir?: string, file?: string }} [options]
 * @returns {Promise<string>} file path.
 */
export async function writeTask(dir, task, options = {}) {
  const tasksDir = options.tasksDir ?? 'tasks'
  const folder = join(dir, tasksDir)
  await mkdir(folder, { recursive: true })
  const id = task.id ?? 'task-20261129-manual'
  const lines = ['---']
  if (task.id !== undefined) lines.push(`id: ${task.id}`)
  if (task.title !== undefined) lines.push(`title: ${task.title}`)
  if (task.turn !== undefined) lines.push(`turn: ${task.turn}`)
  if (task.status !== undefined) lines.push(`status: ${task.status}`)
  if (task.priority !== undefined) lines.push(`priority: ${task.priority}`)
  if (task.session !== undefined) lines.push(`session: ${task.session}`)
  lines.push('created_at: 2026-11-29', '---', '')
  if (task.body !== undefined) {
    lines.push(task.body)
  } else {
    lines.push('## 验收契约', '')
    for (const [index, item] of (task.acceptance ?? []).entries()) lines.push(`${index + 1}. ${item}`)
    lines.push('', '## 执行记录', '')
    for (const record of task.records ?? []) lines.push(`- ${record}`)
    lines.push('')
  }
  const file = join(folder, options.file ?? `${id}.md`)
  await writeFile(file, lines.join('\n'), 'utf8')
  return file
}
