import type { TrimRange } from "./media-edits";
import type { Project } from "../ipc/types";

export interface ShotSource {
  projectId: string;
  nodeId: string;
  assetId: string;
}
export interface ShotAnalysis {
  cuts: number[];
  segments: TrimRange[];
  threshold: number;
}
export interface ShotPlacement {
  project: Project;
  nodeIds: string[];
  assetIds: string[];
}
