export interface StorageSummary {
  dataDir: string;
  dataBytes: number;
  cacheBytes: number;
  freeBytes: number;
  totalBytes: number;
}

export type DiagnosticCheckId =
  | "dataDir"
  | "diskSpace"
  | "ffmpeg"
  | "mcpBridge"
  | "secureStorage"
  | "networkProxy";

export interface DiagnosticCheckItem {
  id: DiagnosticCheckId;
  status: "ok" | "warn" | "error";
  detail: string;
}

export interface DiagnosticsReport {
  checkedAt: string;
  checks: DiagnosticCheckItem[];
}

export interface LoginItemStatus {
  openAtLogin: boolean;
  supported: boolean;
}
