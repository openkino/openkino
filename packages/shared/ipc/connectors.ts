/** Remote MCP creative services an Agent can connect to via OAuth. */
export const CONNECTORS = [
  {
    id: "tapnow",
    name: "TapNow",
    url: "https://mcp.tapnow.ai/api/agent-gateway/mcp/general/mcp",
    homepage: "https://www.tapnow.ai",
  },
] as const;

export type ConnectorId = (typeof CONNECTORS)[number]["id"];
export const connectorIds = CONNECTORS.map(connector => connector.id) as [ConnectorId, ...ConnectorId[]];

export interface UpcomingCreativeService {
  readonly id: "libtv" | "higgsfield" | "oiioii" | "jimeng";
  readonly name: string;
  readonly homepage: string;
}

export const UPCOMING_CREATIVE_SERVICES: readonly UpcomingCreativeService[] = [
  { id: "libtv", name: "LibTV", homepage: "https://www.libtv.ai" },
  { id: "higgsfield", name: "Higgsfield", homepage: "https://higgsfield.ai" },
  { id: "oiioii", name: "OiiOii", homepage: "https://www.oiioii.ai" },
  { id: "jimeng", name: "Jimeng", homepage: "https://jimeng.jianying.com" },
] as const;

/** `expired`: a grant exists but its refresh was refused, so the user has to authorize again. */
export interface ConnectorStatus {
  id: ConnectorId;
  name: string;
  homepage: string;
  state: "disconnected" | "connecting" | "connected" | "expired";
  error?: string;
}
