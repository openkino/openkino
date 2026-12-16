import type { Project } from "../ipc/types";

/** Content identity of one uploaded asset file in the account blob store. */
export interface CloudAssetFile {
  hash: string;
  ext: string;
  bytes: number;
}
export interface CloudFile {
  relativePath: string;
  hash: string;
  bytes: number;
}
export interface CloudManifest {
  kind: "openkino-cloud-snapshot";
  schemaVersion: 1;
  createdAt: string;
  project: Project;
}

/** Analysis sidecars travel under this folder, mirroring the portable export layout. */
export const CLOUD_ANALYSIS_DIR = "analysis";
const HASH = /^[a-f0-9]{64}$/;
const ABSOLUTE = [
  /\/Users\//,
  /\/home\//,
  /\/private\/var\//,
  /file:\/\//i,
  /[A-Za-z]:(?:\\\\|\/)/,
  /\\\\\\\\[^\\/\s"]+\\\\/,
];

export function assertNoLocalPaths(text: string) {
  const hit = ABSOLUTE.find(pattern => pattern.test(text));
  if (hit) throw new Error("云端快照包含本机绝对路径，已停止同步");
}

/** Full-fidelity backup of the project. Every asset path is replaced by its
 * content identity, so the manifest never carries this machine's layout. */
export function buildCloudSnapshotManifest(
  project: Project,
  files: Map<string, CloudAssetFile>,
  createdAt = new Date().toISOString(),
): CloudManifest {
  const copy: Project = structuredClone(project);
  for (const [id, asset] of Object.entries(copy.assets)) {
    const file = files.get(id);
    if (!file || !HASH.test(file.hash)) throw new Error(`素材 ${asset.name || id} 缺少云端文件信息`);
    Object.assign(asset, {
      path: "",
      url: `studio-media://asset/${id}`,
      cloud: { hash: file.hash, ext: file.ext, bytes: file.bytes },
    });
  }
  const manifest: CloudManifest = { kind: "openkino-cloud-snapshot", schemaVersion: 1, createdAt, project: copy };
  assertNoLocalPaths(JSON.stringify(manifest));
  return manifest;
}

/** Turn a downloaded manifest into a portable-project layout that
 * installPortableProject accepts: relative asset paths plus the file list. */
export function snapshotToPortableProject(manifest: CloudManifest): { project: Project; files: CloudFile[] } {
  if (manifest?.kind !== "openkino-cloud-snapshot" || manifest.schemaVersion !== 1)
    throw new Error("不支持的云端快照格式");
  const project: Project = structuredClone(manifest.project);
  const files = new Map<string, CloudFile>();
  for (const [id, asset] of Object.entries(project.assets)) {
    const cloud = (asset as { cloud?: CloudAssetFile }).cloud;
    if (!cloud || !HASH.test(cloud.hash) || !/^(\.[a-z0-9]{1,8})?$/i.test(cloud.ext))
      throw new Error(`云端快照里的素材 ${id} 信息无效`);
    const relativePath = `assets/${cloud.hash}${cloud.ext.toLowerCase()}`;
    asset.path = relativePath;
    delete (asset as { cloud?: CloudAssetFile }).cloud;
    files.set(relativePath, { relativePath, hash: cloud.hash, bytes: cloud.bytes });
  }
  return { project, files: [...files.values()] };
}

export function restoredProjectName(name: string, date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date,
    pad = (n: number) => String(n).padStart(2, "0");
  return `${name}（云端恢复 ${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}）`;
}
