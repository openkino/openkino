import type {
  Command,
  ElementRecord,
  LibraryEntry,
  LibraryFolder,
  MediaAsset,
  Project,
  TemplateRecord,
} from "../ipc/types";

export interface LibraryOrigin {
  id: string;
  name: string;
}
export interface LibraryAssetEntry {
  asset: MediaAsset;
  origins: LibraryOrigin[];
}
export interface LibraryElementEntry {
  sourceProjectId: string;
  sourceProjectName: string;
  element: ElementRecord;
}
export interface LibraryTemplateEntry {
  sourceProjectId: string;
  sourceProjectName: string;
  template: TemplateRecord;
}
export interface LibrarySavedEntry {
  sourceProjectId: string;
  sourceProjectName: string;
  entry: LibraryEntry;
  asset: MediaAsset;
}
export interface LibraryFolderEntry {
  sourceProjectId: string;
  sourceProjectName: string;
  folder: LibraryFolder;
}
export interface LibrarySnapshot {
  /** Only explicitly saved library assets, deduplicated across projects. */
  assets: LibraryAssetEntry[];
  /** Distinct saved records: duplicates may intentionally reference one immutable asset. */
  entries: LibrarySavedEntry[];
  folders: LibraryFolderEntry[];
  elements: LibraryElementEntry[];
  templates: LibraryTemplateEntry[];
  /** Media referenced by saved assets/elements/templates, including provenance ancestors. */
  assetMap: Record<string, MediaAsset>;
}
/** Native compare-and-swap operates on one exact record, not camera/project revisions. */
export type CatalogMutation = {
  sourceProjectId: string;
  change:
    | {
        kind: "entry";
        previous: LibraryEntry | null;
        next: LibraryEntry | null;
      }
    | {
        kind: "folder";
        previous: LibraryFolder | null;
        next: LibraryFolder | null;
      }
    | {
        kind: "element";
        previous: ElementRecord | null;
        next: ElementRecord | null;
      }
    | {
        kind: "template";
        previous: TemplateRecord | null;
        next: TemplateRecord | null;
      };
};
export interface LibraryPlacement {
  project: Project;
  /** Template placement includes its new outer group first, then all copied nodes. */
  nodeIds: string[];
  /** Ordered edges added when attaching subjects to a composer. */
  edgeIds?: string[];
}
export interface LibraryPoint {
  x: number;
  y: number;
}
/** Host-only saved-content placement. No new text, paths, or generic commands are accepted. */
export interface SavedPlacementInput {
  action: "use_template" | "use_element";
  sourceProjectId: string;
  recordId: string;
  expectedSourceRevision: number;
  expectedRevision: number;
  point: LibraryPoint;
}
/** Internal approval/commit snapshot; asset paths and saved bodies must not be exposed to agents. */
export interface SavedPlacementPlan {
  input: SavedPlacementInput;
  destinationProjectId: string;
  command: Command;
  nodeIds: string[];
  edgeIds: string[];
  assetIds: string[];
  groupId?: string;
  source: {
    projectId: string;
    revision: number;
    record: ElementRecord | TemplateRecord;
    assets: MediaAsset[];
  };
}
/** A fresh catalog snapshot is the compare-and-swap basis for this attachment. */
export interface LibraryElementAttachment {
  projectId: string;
  targetNodeId: string;
  point: LibraryPoint;
  expectedTargetFingerprint: string;
  /** Picker selection order becomes provider reference order. */
  elements: {
    sourceProjectId: string;
    elementId: string;
    expectedElement: ElementRecord;
  }[];
}
