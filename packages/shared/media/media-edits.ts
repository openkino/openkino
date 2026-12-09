import { createNode } from "../domain/domain";
import type { Command, MediaAsset, Project } from "../ipc/types";

export interface TrimRange {
  in: number;
  out: number;
}
/** Shortest video clip a trim or split may produce. Clips are re-encoded, so a cut is exact to the frame;
 * 0.1 s (3 frames at 30 fps) keeps the quick cuts of an edited film as their own shots. */
export const MIN_VIDEO_CLIP_SECONDS = 0.1;
export function validAudioTrim(range: TrimRange, duration: number): boolean {
  return [range.in, range.out, duration].every(Number.isFinite) &&
    range.in >= 0 && range.out <= duration + 1e-9 && range.out - range.in >= .1 - 1e-9;
}
export function validTrim(range: TrimRange, duration: number): boolean {
  return (
    [range.in, range.out, duration].every(Number.isFinite) &&
    duration >= MIN_VIDEO_CLIP_SECONDS &&
    range.in >= 0 &&
    range.out <= duration &&
    range.out - range.in >= MIN_VIDEO_CLIP_SECONDS - 1e-9
  );
}

export function moveTrimBoundary(
  range: TrimRange,
  boundary: "in" | "out",
  time: number,
  duration: number,
): TrimRange {
  if (!validTrim(range, duration) || !Number.isFinite(time)) return range;
  return boundary === "in"
    ? { ...range, in: Math.max(0, Math.min(range.out - MIN_VIDEO_CLIP_SECONDS, time)) }
    : { ...range, out: Math.max(range.in + MIN_VIDEO_CLIP_SECONDS, Math.min(duration, time)) };
}

/** Only attach a persisted native result to the source the user actually edited. */
export function derivedMediaCommand(
  project: Project,
  source: { projectId: string; nodeId: string; assetId: string },
  result: MediaAsset,
  title: string,
): Command {
  const node = project.nodes.find((n) => n.id === source.nodeId);
  if (
    project.id !== source.projectId ||
    !node ||
    node.assetId !== source.assetId
  )
    throw new Error("来源节点已改变，结果已保存，但未附加到错误的画布或节点。");
  const persisted = project.assets[result.id];
  if (
    !persisted ||
    persisted.path !== result.path ||
    persisted.sourceAssetId !== source.assetId
  )
    throw new Error("编辑结果尚未持久保存，不能写入画布。");
  if (persisted.kind === "font" || persisted.kind === "model") throw Error("字体或模型不能作为媒体编辑结果");
  const output = createNode(persisted.kind, node.x + node.width + 120, node.y);
  output.assetId = persisted.id;
  output.title = `${node.title} · ${title}`;
  output.width = node.width;
  output.height =
    persisted.width && persisted.height
      ? Math.max(
          80,
          Math.min(1200, (node.width * persisted.height) / persisted.width),
        )
      : node.height;
  return {
    type: "batch",
    commands: [
      { type: "create_node", node: output },
      {
        type: "connect",
        edge: {
          id: crypto.randomUUID(),
          source: node.id,
          target: output.id,
          role: "derived",
        },
      },
    ],
  };
}
