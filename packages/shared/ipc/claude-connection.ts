/** The desktop host only runs the user's local Claude Code configuration. */
export type ClaudeProvider = "local";
export interface ClaudeConnection {
  provider: ClaudeProvider;
  region: string;
  hasKey: false;
  model: string;
}
export interface ClaudeConnectionInput {
  provider: "local";
  region?: string;
}
