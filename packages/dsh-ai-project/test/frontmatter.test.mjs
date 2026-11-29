import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  appendSection,
  parseFrontmatter,
  parseList,
  section,
  setField,
} from '../src/frontmatter.js'

test('parseFrontmatter: absent block leaves the text untouched', () => {
  const text = '# Title\n\nbody\n'
  const parsed = parseFrontmatter(text)
  assert.equal(parsed.present, false)
  assert.equal(parsed.body, text)
  assert.equal(parsed.fields.size, 0)
})

test('parseFrontmatter: reads ordered fields, inline lists, quotes, and colon-bearing values', () => {
  const text = [
    '---',
    'id: task-20261129-add-login',
    'title: "登录: 账号密码"',
    'turn: human',
    'priority: P2',
    'created_at: 2026-11-29',
    'related: [req-045, bug-12]',
    '---',
    '',
    '## 目标',
    'body',
    '',
  ].join('\n')
  const parsed = parseFrontmatter(text)
  assert.equal(parsed.present, true)
  assert.deepEqual(parsed.keys, ['id', 'title', 'turn', 'priority', 'created_at', 'related'])
  assert.equal(parsed.fields.get('title'), '登录: 账号密码')
  assert.deepEqual(parseList(parsed.fields.get('related')), ['req-045', 'bug-12'])
  assert.equal(parsed.body, '\n## 目标\nbody\n')
})

test('parseFrontmatter: duplicate keys are last-wins but keep the first position', () => {
  const parsed = parseFrontmatter('---\nturn: human\nturn: agent\n---\n')
  assert.deepEqual(parsed.keys, ['turn'])
  assert.equal(parsed.fields.get('turn'), 'agent')
})

test('parseFrontmatter: accepts a UTF-8 BOM before the fence', () => {
  const parsed = parseFrontmatter('\uFEFF---\nid: x\nturn: human\n---\nbody\n')
  assert.equal(parsed.present, true)
  assert.equal(parsed.fields.get('id'), 'x')
})

test('parseFrontmatter: an unterminated fence is plain text, not frontmatter', () => {
  const text = '---\nid: x\nturn: human\n'
  const parsed = parseFrontmatter(text)
  assert.equal(parsed.present, false)
  assert.equal(parsed.body, text)
})

test('setField: replaces one line and keeps every other byte', () => {
  const text = '---\nid: x\nturn: human\npriority: P2\n---\n\n## 目标\nbody\n'
  const updated = setField(text, 'turn', 'agent')
  assert.equal(updated, '---\nid: x\nturn: agent\npriority: P2\n---\n\n## 目标\nbody\n')
})

test('setField: inserts a missing field before the closing fence', () => {
  const updated = setField('---\nid: x\n---\nbody\n', 'turn', 'agent')
  assert.equal(updated, '---\nid: x\nturn: agent\n---\nbody\n')
})

test('setField: prepends a block when the file has none', () => {
  const updated = setField('body\n', 'turn', 'agent')
  assert.equal(updated, '---\nturn: agent\n---\n\nbody\n')
})

test('setField: preserves CRLF line endings on every line', () => {
  const text = '---\r\nid: x\r\nturn: human\r\n---\r\nbody\r\n'
  const updated = setField(text, 'turn', 'agent')
  assert.equal(updated, '---\r\nid: x\r\nturn: agent\r\n---\r\nbody\r\n')
})

test('appendSection: separates with exactly one blank line and keeps the body', () => {
  const text = '---\nid: x\n---\n\n## 验收契约\n\n1. a\n'
  const updated = appendSection(text, '评审意见（2026-11-29 10:30）', '- 缺少边界用例')
  assert.equal(
    updated,
    '---\nid: x\n---\n\n## 验收契约\n\n1. a\n\n## 评审意见（2026-11-29 10:30）\n\n- 缺少边界用例\n',
  )
})

test('appendSection: appends to text without a trailing newline', () => {
  const updated = appendSection('body', '评审意见', '- reason')
  assert.equal(updated, 'body\n\n## 评审意见\n\n- reason\n')
})

test('section: returns the exact section only, stopping at the next heading', () => {
  const body = [
    '',
    '## 验收契约',
    '',
    '1. one',
    '2. two',
    '',
    '### 子标题',
    'still inside',
    '',
    '## 执行记录',
    '- done',
    '',
  ].join('\n')
  assert.equal(section(body, '验收契约'), '1. one\n2. two\n\n### 子标题\nstill inside')
  assert.equal(section(body, '执行记录'), '- done')
  assert.equal(section(body, '目标'), undefined)
})

test('section: heading text is matched literally, not as a pattern', () => {
  const body = '## 评审意见（a.b）\n\n- x\n'
  assert.equal(section(body, '评审意见（a.b）'), '- x')
  assert.equal(section(body, '评审意见（aXb）'), undefined)
})
