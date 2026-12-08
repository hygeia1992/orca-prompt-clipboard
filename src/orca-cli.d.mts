import type { SpecifiedTarget, SpecifiedTargets } from './protocol'

export function draftAgentName(agent: string | null): string | undefined
export function currentTerminal(workspaceId: string, signal: AbortSignal): Promise<string | null>
export function specifiedTargets(signal: AbortSignal): Promise<SpecifiedTargets>
export function fillSpecified(
  target: Pick<SpecifiedTarget, 'environment' | 'workspaceId' | 'terminalId'>,
  text: string,
  signal: AbortSignal
): Promise<boolean>
