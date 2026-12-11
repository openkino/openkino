export interface ExternalAgentInstructionOptions {
  locale?: string;
}

export function shellQuote(value: string): string;
export function formatExternalAgentInstructions(
  launcher: string,
  root: string,
  desktopNumber: number | undefined,
  publicRelease: boolean,
  options?: ExternalAgentInstructionOptions,
): string;
