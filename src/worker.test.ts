import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import type { RequestResult } from './protocol'

function value<T>(result: RequestResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.value
}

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
  const save = (title: string) => worker.request('prompts.change', { kind: 'save', id: null, title, text: 'Body' })
  await Promise.all([save('Alpha'), save('Beta')])
  const entries = value(await worker.request('prompts.list'))
  assert.deepEqual(entries.map((prompt) => prompt.title), ['Beta', 'Alpha'])
  const id = entries[0].id
  await worker.request('prompts.change', { kind: 'favorite', id })
  const edited = value(await worker.request('prompts.change', { kind: 'save', id, title: 'Beta', text: 'New body' }))
  assert.deepEqual(edited[0], { id, title: 'Beta', text: 'New body', favorite: true })
  const deleted = value(await worker.request('prompts.change', { kind: 'delete', id }))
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
  const [prompt] = value(await worker.request('prompts.change', {
    kind: 'save', id: null, title: 'Draft', text: 'First line\r\nSecond line'
  }))
  const request = { id: prompt.id, mode: 'current' as const }
  host.respond('agents.list', { agents: [agentStatus('two')] })
  assert.deepEqual(await worker.request('draft.fill', request), { ok: false, error: 'noCurrentAgent' })
  for (const agent of ['codex', 'claude', 'antigravity']) {
    host.respond('agents.list', { agents: [agentStatus('one', 'working', agent)] })
    assert.deepEqual(await worker.request('draft.fill', request), { ok: false, error: 'noCurrentAgent' })
    host.respond('agents.list', { agents: [agentStatus('one', 'done', agent), agentStatus('two')] })
    assert.deepEqual(value(await worker.request('draft.fill', request)), { accepted: true })
  }
  host.respond('agents.list', { agents: [agentStatus('one', 'done', 'other')] })
  assert.deepEqual(await worker.request('draft.fill', request), { ok: false, error: 'noCurrentAgent' })
  const expectedPaste = {
    terminalId: 'one', text: '\x1b[200~First line\nSecond line\x1b[201~', enter: false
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
  const [prompt] = value(await worker.request('prompts.change', { kind: 'save', id: null, title: 'Draft', text: 'Body' }))
  assert.deepEqual(value(await worker.request('draft.targets')).options, [target])
  value(await worker.request('draft.fill', { mode: 'specified', id: prompt.id,
    environment: target.environment, workspaceId: target.workspaceId, terminalId: target.terminalId }))
  assert.deepEqual(writes, [{ environment: 'paired', workspaceId: 'other-workspace',
    terminalId: 'other-terminal', text: '\x1b[200~Body\x1b[201~' }])
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('refuses terminal control characters before writing input', async () => {
  const host = hostWithAgents()
  const worker = await mountWorker(main, { host })
  const [prompt] = value(await worker.request('prompts.change', {
    kind: 'save', id: null, title: 'Control characters', text: 'before\x1b[201~after'
  }))
  assert.deepEqual(await worker.request('draft.fill', {
    id: prompt.id, workspaceId: 'workspace', terminalId: 'one', environment: 'local', mode: 'specified'
  }), { ok: false, error: 'unsupportedCharacters' })
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('logs unexpected failures and returns only the fallback error code', async () => {
  const worker = await mountWorker({
    default: (orca) => main.default(orca, {
      currentTerminal: async () => null,
      specifiedTargets: async () => { throw new Error('Unexpected test failure') },
      fillSpecified: async () => false
    })
  }, { host: hostWithAgents() })
  assert.deepEqual(await worker.request('draft.targets'), { ok: false, error: 'unexpectedError' })
  assert.match(worker.logs.join('\n'), /Unexpected test failure/)
  await worker.deactivate()
})
