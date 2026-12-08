import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const context = { workspaceId: 'workspace', branch: 'main', displayName: 'Test',
  terminals: [{ id: 'one' }, { id: 'two' }, { id: 'busy' }] }
const agentStatus = (terminalId: string | null, state = 'done', agent = 'codex') => ({
  terminalId, agent, title: null, state, stateStartedAt: 0
})

function hostWithAgents() {
  return mockHost({
    capabilities: ['storage:own', 'workspace:read', 'agent:read', 'terminal:send'],
    results: {
      'workspace.readContext': context,
      'agents.list': { agents: [agentStatus('one'), agentStatus('busy', 'working'), agentStatus('outside'), agentStatus(null)] },
      'terminal.sendText': { accepted: true }
    }
  })
}

test('serializes prompt edits and retains favorites', async () => {
  const host = hostWithAgents()
  const worker = await mountWorker(main, { host })
  const save = (title: string) => worker.request('prompts.change', { kind: 'save', id: null, title, text: '正文' })
  await Promise.all([save('甲'), save('乙')])
  const entries = await worker.request('prompts.list')
  assert.deepEqual(entries.map((prompt) => prompt.title), ['乙', '甲'])
  const id = entries[0].id
  await worker.request('prompts.change', { kind: 'favorite', id })
  const edited = await worker.request('prompts.change', { kind: 'save', id, title: '乙', text: '新正文' })
  assert.deepEqual(edited[0], { id, title: '乙', text: '新正文', favorite: true })
  const deleted = await worker.request('prompts.change', { kind: 'delete', id })
  assert.equal(deleted.length, 1)
  await worker.deactivate()
})

test('validates the current target again and sends a multiline paste without Enter', async () => {
  const host = hostWithAgents()
  const worker = await mountWorker({
    default: (orca) => main.default(orca, {
      currentTerminal: async () => 'one',
      specifiedTargets: async () => ({ options: [], incomplete: false }),
      fillSpecified: async () => false
    })
  }, { host })
  const [prompt] = await worker.request('prompts.change', {
    kind: 'save', id: null, title: '草稿', text: '第一行\r\n第二行'
  })
  const request = { id: prompt.id, mode: 'current' as const }
  host.respond('agents.list', { agents: [agentStatus('two')] })
  await assert.rejects(worker.request('draft.fill', request))
  for (const agent of ['codex', 'claude', 'antigravity']) {
    host.respond('agents.list', { agents: [agentStatus('one', 'working', agent)] })
    await assert.rejects(worker.request('draft.fill', request))
    host.respond('agents.list', { agents: [agentStatus('one', 'done', agent), agentStatus('two')] })
    await worker.request('draft.fill', request)
  }
  host.respond('agents.list', { agents: [agentStatus('one', 'done', 'other')] })
  await assert.rejects(worker.request('draft.fill', request))
  const expectedPaste = {
    terminalId: 'one', text: '\x1b[200~第一行\n第二行\x1b[201~', enter: false
  }
  assert.deepEqual(host.callsOf('terminal.sendText'), [expectedPaste, expectedPaste, expectedPaste])
  await worker.deactivate()
})

test('routes a selected Agent to its workspace and paired host', async () => {
  const host = hostWithAgents()
  const target = {
    environment: 'paired', workspaceId: 'other-workspace', workspace: 'Other',
    host: 'Remote', terminalId: 'other-terminal', label: 'Codex'
  }
  const writes: unknown[] = []
  const worker = await mountWorker({
    default: (orca) => main.default(orca, {
      currentTerminal: async () => null,
      specifiedTargets: async () => ({ options: [target], incomplete: false }),
      fillSpecified: async ({ environment, workspaceId, terminalId }, text) => {
        writes.push({ environment, workspaceId, terminalId, text })
        return true
      }
    })
  }, { host })
  const [prompt] = await worker.request('prompts.change', { kind: 'save', id: null, title: '草稿', text: '正文' })
  assert.deepEqual((await worker.request('draft.targets')).options, [target])
  await worker.request('draft.fill', { mode: 'specified', id: prompt.id,
    environment: target.environment, workspaceId: target.workspaceId, terminalId: target.terminalId })
  assert.deepEqual(writes, [{ environment: 'paired', workspaceId: 'other-workspace',
    terminalId: 'other-terminal', text: '\x1b[200~正文\x1b[201~' }])
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('refuses terminal control characters before writing input', async () => {
  const host = hostWithAgents()
  const worker = await mountWorker(main, { host })
  const [prompt] = await worker.request('prompts.change', {
    kind: 'save', id: null, title: '控制字符', text: 'before\x1b[201~after'
  })
  await assert.rejects(worker.request('draft.fill', {
    id: prompt.id, workspaceId: 'workspace', terminalId: 'one', environment: 'local', mode: 'specified'
  }))
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})
