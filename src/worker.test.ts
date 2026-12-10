import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as cli from './orca-cli.mjs'
import * as main from './worker'
import type { RequestResult } from './protocol'

function value<T>(result: RequestResult<T>): T {
  if (!result.ok) throw new Error(result.error)
  return result.value
}

const context = { workspaceId: 'workspace', branch: 'main', displayName: 'Test',
  terminals: [{ id: 'one' }, { id: 'two' }, { id: 'busy' }] }

function hostWithAgents() {
  return mockHost({
    capabilities: ['storage:own', 'workspace:read'],
    results: {
      'workspace.readContext': context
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

test('fills the focused idle agent through the same CLI path as Choose an agent', async () => {
  const host = hostWithAgents()
  const target = {
    environment: 'local', workspaceId: 'workspace', workspace: 'Test',
    host: 'This device', terminalId: 'one', label: 'Codex'
  }
  const fills: unknown[] = []
  const worker = await mountWorker({
    default: (orca) => main.default(orca, {
      currentTerminal: async () => ({ environment: 'local', terminalId: 'one' }),
      specifiedTargets: async () => ({ options: [target], incomplete: false }),
      fillSpecified: async (received, text) => { fills.push({ received, text }); return true }
    })
  }, { host })
  const [prompt] = value(await worker.request('prompts.change', {
    kind: 'save', id: null, title: 'Draft', text: 'First line\r\nSecond line'
  }))
  assert.deepEqual(value(await worker.request('draft.fill', { id: prompt.id, mode: 'current' })), { accepted: true, target: 'Test · Codex · This device' })
  assert.deepEqual(fills, [{
    received: target, text: '\x1b[200~First line\nSecond line\x1b[201~'
  }])
  assert.equal(host.callsOf('terminal.sendText').length, 0)
  await worker.deactivate()
})

test('refuses to fill current agent when no focused idle target matches', async () => {
  const host = hostWithAgents()
  const worker = await mountWorker({
    default: (orca) => main.default(orca, {
      currentTerminal: async () => ({ environment: 'local', terminalId: 'one' }),
      specifiedTargets: async () => ({ options: [{ environment: 'paired', workspaceId: 'workspace', workspace: 'Test', host: 'Remote', terminalId: 'one', label: 'Codex' }], incomplete: false }),
      fillSpecified: async () => { throw new Error('fillSpecified must not run') }
    })
  }, { host })
  const [prompt] = value(await worker.request('prompts.change', { kind: 'save', id: null, title: 'Draft', text: 'Body' }))
  assert.deepEqual(await worker.request('draft.fill', { id: prompt.id, mode: 'current' }),
    { ok: false, error: 'noCurrentAgent' })

  const noTerminal = await mountWorker({
    default: (orca) => main.default(orca, {
      currentTerminal: async () => null,
      specifiedTargets: async () => ({ options: [], incomplete: false }),
      fillSpecified: async () => { throw new Error('fillSpecified must not run') }
    })
  }, { host })
  assert.deepEqual(await noTerminal.request('draft.fill', { id: prompt.id, mode: 'current' }),
    { ok: false, error: 'noCurrentAgent' })
  await worker.deactivate()
  await noTerminal.deactivate()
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

test('resolves currentTerminal on remote environments when not found locally', async () => {
  const signal = new AbortController().signal
  const layout = (worktreeId: string, tabId: string, leafId: string, handle: string) => ({
    visualLayouts: [{
      worktreeId,
      root: {
        type: 'group', activeTabId: tabId,
        tabs: [{ tabId, activeLeafId: leafId, panes: { type: 'terminal', leafId, connected: true, handle } }]
      }
    }]
  })
  const run = async (environment: string | null, args: string[]): Promise<any> => {
    if (args[0] === 'environment' && args[1] === 'list') {
      return { environments: [{ id: 'env-remote', name: 'Remote' }] }
    }
    if (args[0] === 'terminal' && args[1] === 'list') {
      const worktree = args[args.indexOf('--worktree') + 1].replace(/^id:/, '')
      if (environment === 'local' && worktree === 'local-wt') return layout('local-wt', 't1', 'l1', 'term-local')
      if (environment === 'env-remote' && worktree === 'remote-wt') return layout('remote-wt', 't2', 'l2', 'term-remote')
      return { visualLayouts: [] }
    }
    throw new Error('Unexpected CLI call: ' + JSON.stringify({ environment, args }))
  }
  assert.deepEqual(await cli.currentTerminal('local-wt', signal, run), { environment: 'local', terminalId: 'term-local', ambiguous: false })
  assert.deepEqual(await cli.currentTerminal('remote-wt', signal, run), { environment: 'env-remote', terminalId: 'term-remote', ambiguous: false })
  assert.equal(await cli.currentTerminal('missing-wt', signal, run), null)
})

test('does not trust the focus of a headless paired layout', async () => {
  const signal = new AbortController().signal
  const tab = (tabId: string, handle: string) => ({
    tabId, activeLeafId: 'leaf-' + tabId, panes: { type: 'terminal', leafId: 'leaf-' + tabId, connected: true, handle }
  })
  const layout = (tabs: unknown[]) => ({
    visualLayouts: [{
      worktreeId: 'wt',
      root: { type: 'group', groupId: 'headless-terminals:wt', activeTabId: 'a', tabs }
    }]
  })
  const make = (tabs: unknown[]) => async (environment: string | null, args: string[]): Promise<any> => {
    if (args[0] === 'terminal' && args[1] === 'list') return environment === 'local' ? { visualLayouts: [] } : layout(tabs)
    if (args[0] === 'environment') return { environments: [{ id: 'remote', name: 'Remote' }] }
    throw new Error('Unexpected CLI call')
  }
  assert.deepEqual(await cli.currentTerminal('wt', signal, make([tab('a', 'term-a')])),
    { environment: 'remote', terminalId: 'term-a', ambiguous: false })
  assert.deepEqual(await cli.currentTerminal('wt', signal, make([tab('a', 'term-a'), tab('b', 'term-b')])),
    { environment: 'remote', terminalId: null, ambiguous: true })
})

test('does not trust the active tab of a real layout published by a paired host', async () => {
  const signal = new AbortController().signal
  const tab = (tabId: string, handle: string) => ({
    tabId, activeLeafId: 'leaf-' + tabId, panes: { type: 'terminal', leafId: 'leaf-' + tabId, connected: true, handle }
  })
  const run = async (environment: string | null, args: string[]): Promise<any> => {
    if (args[0] === 'environment') return { environments: [{ id: 'remote', name: 'Remote' }] }
    if (environment === 'local') return { visualLayouts: [] }
    return { visualLayouts: [{ worktreeId: 'wt', root: {
      type: 'group', groupId: 'd13fab25-uuid', activeTabId: 'a', tabs: [tab('a', 'term-a'), tab('b', 'term-b')]
    } }] }
  }
  assert.deepEqual(await cli.currentTerminal('wt', signal, run),
    { environment: 'remote', terminalId: null, ambiguous: true })
})

test('ambiguous focus fills the only agent in the workspace and otherwise asks to choose', async () => {
  const host = hostWithAgents()
  const target = (terminalId: string, workspaceId = 'workspace', environment = 'remote') => ({
    environment, workspaceId, workspace: 'Test', host: 'Remote', terminalId, label: 'Codex'
  })
  let options: ReturnType<typeof target>[] = []
  const fills: unknown[] = []
  const worker = await mountWorker({
    default: (orca) => main.default(orca, {
      currentTerminal: async () => ({ environment: 'remote', terminalId: null, ambiguous: true }),
      specifiedTargets: async () => ({ options, incomplete: false }),
      fillSpecified: async (received) => { fills.push(received); return true }
    })
  }, { host })
  const [prompt] = value(await worker.request('prompts.change', { kind: 'save', id: null, title: 'Draft', text: 'Body' }))
  const fill = () => worker.request('draft.fill', { id: prompt.id, mode: 'current' })
  options = [target('a', 'other')]
  assert.deepEqual(await fill(), { ok: false, error: 'noCurrentAgent' })
  options = [target('a'), target('b'), target('c', 'other')]
  assert.deepEqual(await fill(), { ok: false, error: 'chooseAgent' })
  options = [target('a'), target('c', 'other'), target('d', 'workspace', 'local')]
  assert.deepEqual(value(await fill()), { accepted: true, target: 'Test · Codex · Remote' })
  assert.deepEqual(fills, [target('a')])
  await worker.deactivate()
})
