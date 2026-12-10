import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { promisify } from 'node:util'
import { RequestFailure } from './protocol.ts'

const run = promisify(execFile)
const draftAgentNames = new Map([
  ['codex', 'Codex'],
  ['claude', 'Claude'],
  ['antigravity', 'Antigravity']
])

export function draftAgentName(agent) {
  return draftAgentNames.get(agent)
}

function resolveCli() {
  if (process.env.ORCA_CLI_COMMAND) return process.env.ORCA_CLI_COMMAND
  // The plugin worker runs with a sanitized PATH that lacks Orca's bin folder,
  // but Electron exposes the install's resources directory.
  const names = process.platform === 'win32' ? ['orca.exe', 'orca.cmd'] : ['orca', 'orca-ide']
  const resources = process.resourcesPath
  const candidates = [
    ...(typeof resources === 'string' ? names.map((name) => join(resources, 'bin', name)) : []),
    ...(process.platform === 'darwin' ? ['/Applications/Orca.app/Contents/Resources/bin/orca'] : []),
    ...names
  ]
  return candidates.find((candidate) => basename(candidate) !== candidate && existsSync(candidate))
    ?? candidates[candidates.length - 1]
}

function paneHandle(pane, leafId) {
  if (!pane) return null
  if (pane.type === 'terminal') return pane.leafId === leafId && pane.connected ? pane.handle : null
  return paneHandle(pane.first, leafId) ?? paneHandle(pane.second, leafId)
}

function terminalLeaves(pane) {
  if (!pane) return []
  if (pane.type === 'terminal') return pane.connected ? [pane.handle] : []
  return [...terminalLeaves(pane.first), ...terminalLeaves(pane.second)]
}

// A paired server publishes a placeholder layout because the real tab focus lives in the
// client UI. Its activeTabId always points at the first tab, so it must not be trusted.
function isHeadlessLayout(root) {
  return typeof root?.groupId === 'string' && root.groupId.startsWith('headless-terminals:')
}

async function environmentTerminal(environment, workspaceId, signal, run = command) {
  try {
    const result = await run(environment, [
      'terminal', 'list', '--worktree', 'id:' + workspaceId, '--include-visual-layouts'
    ], signal)
    if (result.truncated) return { found: true, terminalId: null }
    const layout = result.visualLayouts?.find((item) => item.worktreeId === workspaceId)
    if (!layout) return { found: false, terminalId: null }
    const root = layout.root
    // A paired host's layout never tracks the tab in front on the client, so only the local one is trusted.
    if (environment !== 'local' || isHeadlessLayout(root)) {
      // Without a trustworthy focus, only a single terminal is unambiguous.
      const leaves = root?.type === 'group'
        ? (root.tabs ?? []).flatMap((item) => terminalLeaves(item.panes))
        : []
      return leaves.length === 1 ? { found: true, terminalId: leaves[0] } : { found: true, terminalId: null, ambiguous: true }
    }
    // A split tab layout has multiple groups and does not expose the focused group.
    if (root?.type !== 'group') return { found: true, terminalId: null }
    const tab = root.tabs.find((item) => item.tabId === root.activeTabId)
    return { found: true, terminalId: tab ? paneHandle(tab.panes, tab.activeLeafId) : null }
  } catch {
    return { found: false, terminalId: null }
  }
}

export async function currentTerminal(workspaceId, signal, run = command) {
  const local = await environmentTerminal('local', workspaceId, signal, run)
  if (local.found) return { environment: 'local', terminalId: local.terminalId, ambiguous: Boolean(local.ambiguous) }
  signal?.throwIfAborted?.()
  const inventory = await run(null, ['environment', 'list'], signal).catch(() => null)
  const environments = inventory?.environments ?? []
  if (!environments.length) return null
  const results = await Promise.allSettled(
    environments.map((environment) => environmentTerminal(environment.id, workspaceId, signal, run))
  )
  signal?.throwIfAborted?.()
  for (let i = 0; i < results.length; i++) {
    const result = results[i]
    if (result.status === 'fulfilled' && result.value.found) {
      return {
        environment: environments[i].id, terminalId: result.value.terminalId, ambiguous: Boolean(result.value.ambiguous)
      }
    }
  }
  return null
}

async function command(environment, args, signal) {
  const cli = resolveCli()
  const env = { ...process.env }
  delete env.ORCA_TERMINAL_HANDLE
  delete env.ORCA_WORKTREE_ID
  delete env.ORCA_WORKSPACE_ID
  delete env.ORCA_ENVIRONMENT
  delete env.ORCA_PAIRING_CODE
  const routing = environment ? ['--environment', environment] : []
  const { stdout } = await run(cli, [...args, ...routing, '--json'], {
    cwd: tmpdir(), env, signal, timeout: 12000, maxBuffer: 8 * 1024 * 1024, windowsHide: true
  })
  const response = JSON.parse(stdout)
  if (!response.ok || !response.result) throw new Error('Orca CLI request failed')
  return response.result
}

function matchTargets(agents, terminals, environment, host) {
  const byPane = new Map(terminals.filter((terminal) =>
    terminal.connected && terminal.writable && !terminal.orphaned && draftAgentName(terminal.agentIdentity)
  ).map((terminal) => [terminal.tabId + ':' + terminal.leafId, terminal]))
  return agents.flatMap((agent) => {
    const terminal = byPane.get(agent.paneKey)
    const agentName = draftAgentName(agent.agent)
    if (agent.kind !== 'terminal' || !agentName || agent.state !== 'done' ||
        !terminal || terminal.agentIdentity !== agent.agent || terminal.worktreeId !== agent.worktreeId) return []
    const workspace = agent.workspace || terminal.worktreePath || agent.worktreeId
    return [{
      environment, workspaceId: agent.worktreeId, workspace, host, terminalId: terminal.handle,
      label: terminal.paneTitle || agent.title || terminal.title || agentName
    }]
  })
}

async function hostTargets(environment, host, signal) {
  const [agents, terminals] = await Promise.all([
    command(environment, ['agent', 'list'], signal),
    command(environment, ['terminal', 'list', '--limit', '500'], signal)
  ])
  return {
    options: matchTargets(agents.agents, terminals.terminals, environment, host),
    incomplete: Boolean(agents.truncated || terminals.truncated)
  }
}

export async function specifiedTargets(signal) {
  const inventory = await command(null, ['environment', 'list'], signal).catch(() => null)
  const hosts = [{ id: 'local', name: 'This device' }, ...(inventory?.environments ?? [])]
  const results = await Promise.allSettled(hosts.map(({ id, name }) => hostTargets(id, name, signal)))
  signal.throwIfAborted()
  if (results.every((result) => result.status === 'rejected')) {
    throw new RequestFailure('agentListUnavailable')
  }
  return {
    options: results.flatMap((result) => result.status === 'fulfilled' ? result.value.options : []),
    incomplete: !inventory || results.some((result) => result.status === 'rejected' || result.value.incomplete)
  }
}

export async function fillSpecified(target, text, signal) {
  const { environment, workspaceId, terminalId } = target
  let options
  try {
    options = (await hostTargets(environment, environment, signal)).options
  } catch {
    throw new RequestFailure('workspaceUnavailable')
  }
  if (!options.some((option) => option.workspaceId === workspaceId && option.terminalId === terminalId)) {
    throw new RequestFailure('targetChanged')
  }
  signal.throwIfAborted()
  try {
    const result = await command(environment, ['terminal', 'send', '--terminal', terminalId, '--text', text], signal)
    return result.send?.handle === terminalId && result.send.accepted === true
  } catch {
    throw new RequestFailure('draftUnconfirmed')
  }
}
