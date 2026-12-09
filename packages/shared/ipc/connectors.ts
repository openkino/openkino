/** Remote MCP creative services an Agent can connect to via OAuth.
 * OpenKino ships with no hardcoded proprietary connectors by default. */
export interface ConnectorDefinition {
  readonly id: string;
  readonly name: string;
  readonly url: string;
  readonly homepage: string;
}

export const CONNECTORS: readonly ConnectorDefinition[] = [];

export type ConnectorId = string;
export const connectorIds: readonly string[] = [];

/** `expired`: a grant exists but its refresh was refused, so the user has to authorize again. */
export interface ConnectorStatus {
  id: ConnectorId;
  name: string;
  homepage: string;
  state: "disconnected" | "connecting" | "connected" | "expired";
  error?: string;
}
