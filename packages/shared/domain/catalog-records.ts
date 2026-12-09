import type {
  ElementRecord,
  ElementReference,
  LibraryEntry,
  Project,
} from "../ipc/types";

/** Compatibility view only: callers never mutate the persisted record via this result. */
export function projectLibraryEntries(
  project: Pick<Project, "library" | "libraryEntries" | "assets">,
): LibraryEntry[] {
  return project.libraryEntries === undefined
    ? project.library.map((assetId) => ({
        id: assetId,
        name: project.assets[assetId]?.name ?? assetId,
        assetId,
      }))
    : structuredClone(project.libraryEntries);
}

/** Legacy media-only elements retain their original order and stable asset-based IDs. */
export function elementReferences(
  element: Pick<ElementRecord, "assetIds" | "references">,
): ElementReference[] {
  return element.references === undefined
    ? element.assetIds.map((assetId) => ({
        id: assetId,
        kind: "media",
        assetId,
      }))
    : structuredClone(element.references);
}
