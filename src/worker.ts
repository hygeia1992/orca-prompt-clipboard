import type { OrcaWorkerApi } from 'orca/worker'
import { RequestFailure, type Change, type Prompt, type RequestResult, type Targets } from './protocol'
import * as cli from './orca-cli.mjs'

const STORAGE_KEY = 'prompts'
const MAX_TEXT = 16000

async function load(orca: OrcaWorkerApi): Promise<Prompt[]> {
  const data = await orca.storage.get(STORAGE_KEY)
  if (data === null) return []
  if (!Array.isArray(data)) throw new RequestFailure('libraryUnreadable')
  return data as Prompt[]
}

function applyChange(prompts: Prompt[], change: Change): Prompt[] {
  if (change.kind === 'save') {
    if (typeof change.title !== 'string' || typeof change.text !== 'string') {
      throw new RequestFailure('missingFields')
    }
    const title = change.title.trim()
    const text = change.text.replace(/\r\n?/g, '\n')
    if (!title || title.length > 120 || !text.trim() || text.length > MAX_TEXT) {
      throw new RequestFailure('invalidPrompt')
    }
    if (change.id === null) {
      return [{ id: globalThis.crypto.randomUUID(), title, text, favorite: false }, ...prompts]
    }
    if (!prompts.some((prompt) => prompt.id === change.id)) throw new RequestFailure('promptDeleted')
    return prompts.map((prompt) => prompt.id === change.id ? { ...prompt, title, text } : prompt)
  }

  if (change.kind === 'delete') return prompts.filter((prompt) => prompt.id !== change.id)
  if (change.kind === 'favorite') {
    return prompts.map((prompt) => prompt.id === change.id
      ? { ...prompt, favorite: !prompt.favorite }
      : prompt)
  }
  throw new RequestFailure('unknownChange')
}

async function targets(orca: OrcaWorkerApi): Promise<Targets> {
  const context = await orca.host.call('workspace.readContext')
  const workspaceId = context?.workspaceId
  if (!workspaceId) return { workspaceId: null, options: [] }

  const { agents } = await orca.host.call('agents.list')
  const terminals = new Map(context.terminals.map((terminal) => [terminal.id, terminal]))
  const options = agents.flatMap(({ terminalId, agent, title, state }) => {
    const agentName = cli.draftAgentName(agent)
    if (!terminalId || !agentName || state !== 'done' || !terminals.has(terminalId)) return []
    return [{ terminalId, label: title || terminals.get(terminalId)?.title || agentName }]
  })

  return { workspaceId, options: [...new Map(options.map((target) => [target.terminalId, target])).values()] }
}

export default function activate(orca: OrcaWorkerApi, terminalCli: Pick<typeof cli,
  'currentTerminal' | 'specifiedTargets' | 'fillSpecified'> = cli): void {
  let pending = Promise.resolve()
  // Orca normalizes exceptions crossing the panel bridge, so return business error codes in the response.
  async function respond<T>(operation: () => Promise<T>): Promise<RequestResult<T>> {
    try {
      return { ok: true, value: await operation() }
    } catch (error) {
      if (error instanceof RequestFailure) return { ok: false, error: error.code }
      orca.log(error instanceof Error ? error.stack ?? error.message : String(error))
      return { ok: false, error: 'unexpectedError' }
    }
  }

  orca.panels.handle('prompts.list', () => respond(async () => {
    await pending
    return load(orca)
  }))
  orca.panels.handle('prompts.change', (change) => {
    const write = pending.then(() => respond(async () => {
      const prompts = applyChange(await load(orca), change)
      await orca.storage.set(STORAGE_KEY, prompts)
      orca.panels.post('prompts.changed', { prompts })
      return prompts
    }))
    pending = write.then(() => {}, () => {})
    return write
  })

  orca.panels.handle('draft.targets', (_, { signal }) => respond(() => terminalCli.specifiedTargets(signal)))
  orca.panels.handle('draft.fill', (request, { signal }) => respond(async () => {
    await pending
    const prompt = (await load(orca)).find((item) => item.id === request.id)
    if (!prompt) throw new RequestFailure('promptDeleted')

    // Keep terminal control characters outside the paste payload.
    if (/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(prompt.text)) {
      throw new RequestFailure('unsupportedCharacters')
    }
    // Both Orca text-only routes write raw bytes. Frame multiline drafts as one paste.
    const text = '\x1b[200~' + prompt.text + '\x1b[201~'
    let accepted: boolean
    if (request.mode === 'specified') {
      accepted = await terminalCli.fillSpecified(request, text, signal)
    } else {
      const current = await targets(orca)
      if (!current.workspaceId) throw new RequestFailure('noWorkspace')
      const terminalId = await terminalCli.currentTerminal(current.workspaceId, signal)
      if (!terminalId || !current.options.some((target) => target.terminalId === terminalId)) {
        throw new RequestFailure('noCurrentAgent')
      }
      signal.throwIfAborted()
      accepted = (await orca.host.call('terminal.sendText', { terminalId, text, enter: false })).accepted
    }
    if (!accepted) throw new RequestFailure('draftRejected')
    return { accepted: true as const }
  }))
}
