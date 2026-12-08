export type Prompt = { id: string; title: string; text: string; favorite: boolean }
export type Change =
  | { kind: 'save'; id: string | null; title: string; text: string }
  | { kind: 'favorite' | 'delete'; id: string }
export type Target = { terminalId: string; label: string }
export type Targets = { workspaceId: string | null; options: Target[] }
export type SpecifiedTarget = Target & { environment: string; workspaceId: string; workspace: string; host: string }
export type SpecifiedTargets = { options: SpecifiedTarget[]; incomplete: boolean }
export type DraftRequest = { id: string; mode: 'current' } |
  { id: string; mode: 'specified' } & Pick<SpecifiedTarget, 'environment' | 'workspaceId' | 'terminalId'>

export type RequestErrorCode = 'libraryUnreadable' | 'missingFields' | 'invalidPrompt' | 'promptDeleted' |
  'unknownChange' | 'unsupportedCharacters' | 'noWorkspace' | 'noCurrentAgent' | 'draftRejected' |
  'agentListUnavailable' | 'workspaceUnavailable' | 'targetChanged' | 'draftUnconfirmed' | 'unexpectedError'

export class RequestFailure extends Error {
  constructor(readonly code: RequestErrorCode) {
    super(code)
  }
}

export type RequestResult<T> = { ok: true; value: T } | { ok: false; error: RequestErrorCode }

declare module 'orca' {
  interface PluginRequests {
    'prompts.list': { output: RequestResult<Prompt[]> }
    'prompts.change': { input: Change; output: RequestResult<Prompt[]> }
    'draft.targets': { output: RequestResult<SpecifiedTargets> }
    'draft.fill': { input: DraftRequest; output: RequestResult<{ accepted: true }> }
  }

  interface PluginPanelEvents {
    'prompts.changed': { prompts: Prompt[] }
  }
}
