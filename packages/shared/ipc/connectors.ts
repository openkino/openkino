/** Remote MCP creative services an Agent can connect to via OAuth. */
export const CONNECTORS = [
  {
    id: 'tapnow',
    name: 'TapNow',
    url: 'https://mcp.tapnow.ai/api/agent-gateway/mcp/general/mcp',
    homepage: 'https://www.tapnow.ai',
  },
] as const;

export type ConnectorId = (typeof CONNECTORS)[number]['id'];
export const connectorIds = CONNECTORS.map(connector => connector.id) as [ConnectorId, ...ConnectorId[]];

/** Cloud-backed OAuth connectors proxied through desktop.openkino.app (tokens never live on Desktop). */
export const CLOUD_CONNECTORS = [
  { id: 'google-drive', name: 'Google Drive', homepage: 'https://drive.google.com' },
] as const;

export type CloudConnectorId = (typeof CLOUD_CONNECTORS)[number]['id'];
export const cloudConnectorIds = CLOUD_CONNECTORS.map(connector => connector.id) as [
  CloudConnectorId,
  ...CloudConnectorId[],
];

export type UnifiedConnectorId = ConnectorId | CloudConnectorId;
export const unifiedConnectorIds = [...connectorIds, ...cloudConnectorIds] as [
  UnifiedConnectorId,
  ...UnifiedConnectorId[],
];

export type ConnectorKind = 'remote_mcp' | 'cloud_oauth';

export function isCloudConnectorId(id: string): id is CloudConnectorId {
  return (cloudConnectorIds as readonly string[]).includes(id);
}

export function isRemoteMcpConnectorId(id: string): id is ConnectorId {
  return (connectorIds as readonly string[]).includes(id);
}

export interface CloudConnectorAccount {
  id: string;
  providerAccountId?: string;
  email: string;
  displayName?: string;
  scopes: string[];
  revision: number;
  expiresAt?: number;
  connectedAt?: number;
  updatedAt?: number;
}

export interface GoogleDrivePickedFile {
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  iconUrl?: string;
  url?: string;
  accountId: string;
  authorizedAt: number;
}

export interface GoogleDrivePickerResult {
  status: 'completed' | 'cancelled';
  accountId: string;
  files: GoogleDrivePickedFile[];
}

export interface GoogleDriveFileEntry {
  fileId: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  modifiedTime?: string;
  webViewLink?: string;
  iconUrl?: string;
  accountId: string;
  source: 'drive_api' | 'picker_cache' | 'both';
  authorizedAt?: number;
}

export interface UpcomingCreativeService {
  readonly id: 'libtv' | 'higgsfield' | 'oiioii' | 'jimeng';
  readonly name: string;
  readonly homepage: string;
}

export const UPCOMING_CREATIVE_SERVICES: readonly UpcomingCreativeService[] = [
  { id: 'libtv', name: 'LibTV', homepage: 'https://www.libtv.ai' },
  { id: 'higgsfield', name: 'Higgsfield', homepage: 'https://higgsfield.ai' },
  { id: 'oiioii', name: 'OiiOii', homepage: 'https://www.oiioii.ai' },
  { id: 'jimeng', name: 'Jimeng', homepage: 'https://jimeng.jianying.com' },
] as const;

/** `expired`: a grant exists but its refresh was refused, so the user has to authorize again. */
export interface ConnectorStatus {
  id: UnifiedConnectorId;
  name: string;
  homepage: string;
  kind?: ConnectorKind;
  state: 'disconnected' | 'connecting' | 'connected' | 'expired';
  error?: string;
  /** Cloud OAuth connectors only: connected accounts & capabilities. */
  accounts?: CloudConnectorAccount[];
  configured?: boolean;
  pickerConfigured?: boolean;
  picking?: boolean;
  pickedFileCount?: number;
  requiresSignIn?: boolean;
}
