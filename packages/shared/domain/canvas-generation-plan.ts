import type { GenerationConfig, GenerationQuote, GenerationReference } from "../ipc/types";

/** Display-only native preparation receipt. Contains no paths, credentials or media bytes. */
export interface CanvasVideoPlan {
  planId: string;
  projectId: string;
  nodeId: string;
  title: string;
  fingerprint: string;
  credentialVersion: number;
  provider: "fal" | "mock" | "byteplus" | "local_cli" | "xai" | "vertex" | "byok";
  endpoint: string;
  prompt: string;
  config: GenerationConfig;
  references: Array<GenerationReference & {
    kind?: "image" | "video" | "audio";
    name?: string;
    width?: number;
    height?: number;
    duration?: number;
    bytes?: number;
    contentHash?: string;
  }>;
  generateAudio: boolean;
  /** Exact gateway quote for one generation request, before any batch sum. */
  quoteCredits?: number;
  quote?: GenerationQuote;
  cost: string;
}

export interface CanvasAgentTaskOrigin {
  sessionId: string;
  projectId: string;
}
