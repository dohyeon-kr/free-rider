import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import mcpServer from '../../../src/modules/mcp/server.cjs'

import {
  MCP_HANDOFF_PROMPTS,
  getMcpHandoffPrompt,
  resolveMcpHandoffLocale
} from '../.vitepress/theme/components/mcp-handoff-prompts.mjs'

const { toolDefinitions } = mcpServer
const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const read = (relative) => fs.readFileSync(path.join(root, relative), 'utf8')

test('localized prompts preserve the documented Free Rider MCP connection details', () => {
  for (const prompt of Object.values(MCP_HANDOFF_PROMPTS)) {
    assert.match(prompt, /free-rider/)
    assert.match(prompt, /Streamable HTTP/)
    assert.match(prompt, /http:\/\/127\.0\.0\.1:48173\/mcp/)
    assert.match(prompt, /list_collections/)
  }

  assert.match(MCP_HANDOFF_PROMPTS.ko, /연결 테스트만을 위해 send_request, ride_course나 저장·삭제하는 도구를 실행하지 않는다/)
  assert.match(MCP_HANDOFF_PROMPTS.en, /Do not call send_request, ride_course, or any tool that saves or deletes only to test the connection/)
})

test('the prompts and both MCP guides name every tool the app serves', () => {
  const tools = toolDefinitions().map(({ name }) => name).sort()
  for (const prompt of Object.values(MCP_HANDOFF_PROMPTS))
    assert.deepEqual([...prompt.matchAll(/^- (\w+)$/gm)].map(([, name]) => name).sort(), tools)
  for (const guide of ['guide/mcp.md', 'en/guide/mcp.md']) {
    const rows = read(guide).split('\n').filter((line) => line.startsWith('| `'))
    const named = rows.flatMap((line) => [...line.split('|')[1].matchAll(/`(\w+)`/g)].map(([, name]) => name))
    assert.deepEqual(named.sort(), tools, guide)
  }
})

test('locale resolution selects English only for English locales', () => {
  assert.equal(resolveMcpHandoffLocale('ko-KR'), 'ko')
  assert.equal(resolveMcpHandoffLocale('en-US'), 'en')
  assert.equal(resolveMcpHandoffLocale('en'), 'en')
  assert.equal(getMcpHandoffPrompt('en-US'), MCP_HANDOFF_PROMPTS.en)
  assert.equal(getMcpHandoffPrompt('ko-KR'), MCP_HANDOFF_PROMPTS.ko)
})

test('both MCP guides render the shared prompt component', () => {
  assert.match(read('guide/mcp.md'), /<McpHandoffPrompt locale="ko" \/>/)
  assert.match(read('en/guide/mcp.md'), /<McpHandoffPrompt locale="en" \/>/)
})

test('landing renders the shared prompt in the language of the page', () => {
  const landing = read('.vitepress/theme/components/LandingHome.vue')
  assert.match(landing, /<McpHandoffPrompt :locale="locale" variant="landing" \/>/)

  const theme = read('.vitepress/theme/index.mjs')
  assert.match(theme, /app\.component\('McpHandoffPrompt', McpHandoffPrompt\)/)
})
