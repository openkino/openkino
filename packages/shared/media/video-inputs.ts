import {falV7ForModel} from '../models/fal-models-v7';
import { defaultConfig } from "../domain/domain";
import { effectiveMediaNode } from "./media-slot";
import { videoEditingConfig } from "./video-editing-config";
import type {
  CanvasEdge,
  Command,
  GenerationConfig,
  NodeKind,
  Project,
} from "../ipc/types";

export type VideoInputAction =
  | { type: "mode"; config: GenerationConfig }
  | { type: "add"; sourceId: string; sourceMemberId?: string; sourceOutputIndex?: number; slot?: 0 | 1 }
  | { type: "remove"; edgeId: string }
  | { type: "swap" };

export function videoFrameCount(mode: string | undefined): 0 | 1 | 2 {
  return mode === "首帧" ? 1 : mode === "首尾帧" ? 2 : 0;
}

function context(project: Project, nodeId: string) {
  const node = project.nodes.find((item) => item.id === nodeId);
  if (node?.kind !== "video") throw new Error("视频输入目标不存在。");
  const nodes = new Map(project.nodes.map((item) => [item.id, item]));
  const kindOf = (edge: Pick<CanvasEdge, "source" | "sourceMemberId">): NodeKind | undefined => {
    if (edge.sourceMemberId) {
      const source = nodes.get(edge.source), member = nodes.get(edge.sourceMemberId);
      return source?.kind === "stack" && member?.stackId === source.id ? member.kind : undefined;
    }
    const source = nodes.get(edge.source);
    return source ? effectiveMediaNode(project, source).kind : undefined;
  };
  return {
    node,
    config: node.config ?? defaultConfig("video"),
    inputs: project.edges.filter(
      (edge) => edge.target === nodeId && edge.role !== "derived",
    ),
    kindOf,
  };
}

function uniqueConnections(edges: CanvasEdge[]) {
  const seen = new Set<string>();
  for (const edge of edges) {
    const key = `${edge.source}\0${edge.role}\0${edge.sourceMemberId ?? ""}\0${edge.sourceOutputIndex ?? ""}`;
    if (seen.has(key))
      throw new Error(
        "切换后会产生重复引用，已保留原输入；请先手动调整重复来源。",
      );
    seen.add(key);
  }
}

/** Only an explicit manual edit changes roles. Import/load/history stay verbatim. */
function frameInputs(
  edges: CanvasEdge[],
  kindOf: (edge: Pick<CanvasEdge, "source" | "sourceMemberId">) => NodeKind | undefined,
  count: 0 | 1 | 2,
  preserveSlots: boolean,
  allowAudio: boolean,
  keyframes: boolean,
): CanvasEdge[] {
  for (const edge of edges) {
    const kind = kindOf(edge);
    if (!kind || !["image", "video", "audio", "text"].includes(kind))
      throw new Error("输入来源不存在或不是图片、视频、音频、文本。");
    if (keyframes && kind !== "image" && kind !== "text") throw new Error("关键帧模式只接受图片和文本。");
    if (count && kind !== "image" && kind !== "text" && !(allowAudio&&kind==="audio"))
      throw new Error("首尾帧模式只接受图片和文本，请先移除视频或音频引用。");
  }
  if (!count && keyframes) return edges.map(edge => ({...edge}));
  if (!count) {
    const ordinary = edges.map((edge) => ({
      ...edge,
      role: "reference" as const,
    }));
    uniqueConnections(ordinary);
    return ordinary;
  }
  const images = edges.filter((edge) => kindOf(edge) === "image");
  if (images.length > count)
    throw new Error(
      `当前有 ${images.length} 张图片，所选模式最多接受 ${count} 张。`,
    );
  const slots: Array<CanvasEdge | undefined> = Array(count).fill(undefined);
  const remaining: CanvasEdge[] = [];
  for (const edge of images) {
    const slot =
      edge.role === "first-frame" ? 0 : edge.role === "last-frame" ? 1 : -1;
    if (preserveSlots && slot >= 0 && slot < count && !slots[slot])
      slots[slot] = edge;
    else remaining.push(edge);
  }
  for (const edge of remaining) slots[slots.findIndex((item) => !item)] = edge;
  const frames = slots.flatMap((edge, slot) =>
    edge
      ? [
          {
            ...edge,
            role:
              slot === 0 ? ("first-frame" as const) : ("last-frame" as const),
          },
        ]
      : [],
  );
  let index = 0;
  // Keep Text positions while storing image slots in first/last order.
  const result = edges.map((edge) =>
    kindOf(edge) === "image"
      ? frames[index++]
      : { ...edge, role: "reference" as const },
  );
  uniqueConnections(result);
  return result;
}

export function videoInputModeError(
  project: Project,
  nodeId: string,
  mode: string | undefined,
  overrideConfig?: GenerationConfig,
): string | undefined {
  try {
    const { inputs, kindOf, config: currentConfig } = context(project, nodeId);
    const config = overrideConfig ?? currentConfig;
    videoEditingConfig(project, nodeId, { ...config, mode: mode ?? config.mode });
    frameInputs(inputs, kindOf, videoFrameCount(mode), mode === currentConfig.mode, falV7ForModel(config.model)?.startsWith('minimax-h3-max')??false, (mode ?? config.mode) === '关键帧');
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** Reuse the existing atomic batch/history path, with no new command protocol. */
export function videoInputCommand(
  project: Project,
  nodeId: string,
  action: VideoInputAction,
): Command {
  const { node, config, inputs, kindOf } = context(project, nodeId);
  const nextConfig =
    action.type === "mode" ? { ...action.config } : { ...config };
  const count = videoFrameCount(nextConfig.mode);
  const allowAudio=falV7ForModel(nextConfig.model)?.startsWith('minimax-h3-max')??false;
  let next: CanvasEdge[];
  if (action.type === "mode") {
    next = frameInputs(inputs, kindOf, count, config.mode === nextConfig.mode,allowAudio, nextConfig.mode === '关键帧');
  } else if (action.type === "remove") {
    const removed = inputs.find((edge) => edge.id === action.edgeId);
    if (!removed) throw new Error("待移除的输入不存在。");
    next = inputs.filter((edge) => edge.id !== action.edgeId);
    // Removing Text must not move a lone tail into the empty first slot.
    if (count && kindOf(removed) === "image")
      next = frameInputs(next, kindOf, count, false,allowAudio, nextConfig.mode === '关键帧');
  } else if (action.type === "swap") {
    if (count !== 2) throw new Error("只有首尾帧模式可以交换帧槽。");
    next = frameInputs(inputs, kindOf, count, true,allowAudio, nextConfig.mode === '关键帧');
    if (
      !next.some((edge) => edge.role === "first-frame") ||
      !next.some((edge) => edge.role === "last-frame")
    )
      throw new Error("首帧和尾帧都有图片后才能交换。");
    next = next.map((edge) => ({
      ...edge,
      role:
        edge.role === "first-frame"
          ? ("last-frame" as const)
          : edge.role === "last-frame"
            ? ("first-frame" as const)
            : edge.role,
    }));
    next = frameInputs(next, kindOf, count, true,allowAudio, nextConfig.mode === '关键帧');
  } else {
    const kind = kindOf({ source: action.sourceId, sourceMemberId: action.sourceMemberId });
    if (
      action.sourceId === nodeId ||
      !kind ||
      ["group", "playlist"].includes(kind)
    )
      throw new Error("请选择其它图片、视频、音频或文本节点作为输入。");
    if (
      action.slot !== undefined &&
      (!count || kind !== "image" || action.slot >= count)
    )
      throw new Error("该帧槽不可用；帧槽只接受图片。");
    next = frameInputs(inputs, kindOf, count, true,allowAudio, nextConfig.mode === '关键帧');
    let role: CanvasEdge["role"] = "reference";
    if (count && kind === "image") {
      const available = Array.from({ length: count }, (_, slot) => slot).filter(
        (slot) =>
          !next.some(
            (edge) => edge.role === (slot === 0 ? "first-frame" : "last-frame"),
          ),
      );
      const slot = action.slot ?? available[0];
      if (slot === undefined || !available.includes(slot))
        throw new Error("帧槽已占用，请先移除图片，或选择另一个空槽。");
      else role = slot === 0 ? "first-frame" : "last-frame";
    } else if (count && kind !== "text" && !(allowAudio&&kind==='audio')) {
      throw new Error("首尾帧模式只接受图片和文本。");
    }
    next.push({
      id: crypto.randomUUID(),
      source: action.sourceId,
      target: nodeId,
      role,
      ...(action.sourceMemberId ? { sourceMemberId: action.sourceMemberId } : {}),
      ...(action.sourceOutputIndex !== undefined ? { sourceOutputIndex: action.sourceOutputIndex } : {}),
    });
    next = frameInputs(next, kindOf, count, true,allowAudio, nextConfig.mode === '关键帧');
  }
  uniqueConnections(next);
  const commands: Command[] = [];
  if (JSON.stringify(node.config) !== JSON.stringify(nextConfig))
    commands.push({
      type: "patch_node",
      id: nodeId,
      patch: { config: nextConfig },
    });
  if (JSON.stringify(inputs) !== JSON.stringify(next)) {
    if (inputs.length)
      commands.push({
        type: "delete_edges",
        ids: inputs.map((edge) => edge.id),
      });
    commands.push(...next.map((edge): Command => ({ type: "connect", edge })));
  }
  return { type: "batch", commands };
}
