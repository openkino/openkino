import type { CanvasNode, Command, Project } from "../ipc/types";
import type { DesktopMessage } from "../i18n/desktop-i18n";

export const MAX_NODE_PINS = 16;
/** Provisional palette: only the legacy yellow is established in this app.
 * Default palette values for canvas pin markers. */
export const PIN_COLORS = Object.freeze([
  Object.freeze({ id: "yellow", label: "黄色", color: "#efd291" }),
  Object.freeze({ id: "red", label: "红色", color: "#e78d8d" }),
  Object.freeze({ id: "orange", label: "橙色", color: "#eab579" }),
  Object.freeze({ id: "green", label: "绿色", color: "#94c9a5" }),
  Object.freeze({ id: "blue", label: "蓝色", color: "#8eb8e5" }),
  Object.freeze({ id: "purple", label: "紫色", color: "#b8a0dd" }),
]);

export function pinColorMessage(color: string): DesktopMessage {
  const preset = PIN_COLORS.find(entry => entry.color === color);
  return preset ? { id: `pin.color.${preset.id}` } : { id: "pin.color.custom", values: { color } };
}

export interface PinGroup {
  readonly color: string;
  readonly label: string;
  readonly nodeIds: readonly string[];
}
export type PinCommand = Extract<Command, { type: "toggle_node_pin" }>;
export const isPinColor = (value: unknown): value is string =>
  typeof value === "string" && /^#[0-9a-f]{6}$/.test(value);
export function isPinColors(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length > MAX_NODE_PINS) return false;
  const seen = new Set<string>();
  for (const color of value) {
    if (!isPinColor(color) || seen.has(color)) return false;
    seen.add(color);
  }
  return true;
}
const legacyColor = (value: string): string | undefined => {
  if (/^#[0-9a-f]{6}$/i.test(value)) return value.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(value))
    return (
      "#" +
      [...value.slice(1).toLowerCase()].map((part) => part + part).join("")
    );
};

/** New pins are authoritative, including []. Unknown legacy values stay stored
 * for compatibility but never enter CSS or navigation groups as color strings. */
export function nodePins(
  node: Pick<CanvasNode, "pin" | "pins">,
): readonly string[] {
  if (node.pins !== undefined) {
    if (!isPinColors(node.pins)) throw new Error("节点颜色标记数据无效");
    return Object.freeze([...node.pins]);
  }
  const color =
    typeof node.pin === "string" ? legacyColor(node.pin) : undefined;
  return Object.freeze(color ? [color] : []);
}

/** Only nonempty groups, palette order first then custom colors; node order is
 * stable canvas order. The same node may occur in several independent groups. */
export function pinGroups(nodes: readonly CanvasNode[]): readonly PinGroup[] {
  const groups = new Map<string, string[]>();
  const ids = new Set<string>();
  for (const node of nodes) {
    if (ids.has(node.id)) throw new Error("节点 ID 重复，无法聚合颜色标记");
    ids.add(node.id);
    for (const color of nodePins(node)) {
      const group = groups.get(color) ?? [];
      group.push(node.id);
      groups.set(color, group);
    }
  }
  const palette = new Map<string, { label: string; index: number }>(
    PIN_COLORS.map((color, index) => [color.color, { ...color, index }]),
  );
  return Object.freeze(
    [...groups.entries()]
      .sort(([a], [b]) => {
        const rankA = palette.get(a)?.index ?? PIN_COLORS.length,
          rankB = palette.get(b)?.index ?? PIN_COLORS.length;
        return rankA - rankB || (a < b ? -1 : a > b ? 1 : 0);
      })
      .map(([color, nodeIds]) =>
        Object.freeze({
          color,
          label: palette.get(color)?.label ?? `自定义 ${color}`,
          nodeIds: Object.freeze(nodeIds),
        }),
      ),
  );
}

/** Shared by command construction and native execution. A locked ancestor also
 * protects descendant markers; malformed ancestry must not bypass that check. */
export function assertPinTarget(project: Project, nodeId: string): CanvasNode {
  if (
    !Array.isArray(project?.nodes) ||
    project.nodes.length > 10_000 ||
    typeof nodeId !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(nodeId) ||
    ["constructor", "prototype", "__proto__"].includes(nodeId)
  )
    throw new Error("颜色标记目标无效");
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  if (byId.size !== project.nodes.length)
    throw new Error("颜色标记目标身份重复");
  const node = byId.get(nodeId);
  if (!node) throw new Error("节点已不存在，请重新选择颜色标记");
  const visited = new Set<string>();
  let current: CanvasNode | undefined = node;
  while (current) {
    if (visited.has(current.id)) throw new Error("颜色标记目标包含循环分组");
    visited.add(current.id);
    if (current.locked)
      throw new Error("节点或所属分组已锁定，请先解锁后修改标记");
    if (!current.parentId) break;
    const parent = byId.get(current.parentId);
    if (!parent || parent.kind !== "group")
      throw new Error("颜色标记目标所属分组无效");
    current = parent;
  }
  return node;
}

export function toggledPinColors(
  node: Pick<CanvasNode, "pin" | "pins">,
  color: string | null,
): string[] {
  if (color === null) return [];
  if (!isPinColor(color)) throw new Error("颜色标记必须是小写六位十六进制颜色");
  const current = nodePins(node);
  if (current.includes(color)) return current.filter((item) => item !== color);
  if (current.length >= MAX_NODE_PINS)
    throw new Error(`每个节点最多保留 ${MAX_NODE_PINS} 个颜色标记`);
  return [...current, color];
}

/** Captures only marker state for native compare-and-swap. Unrelated node edits
 * do not invalidate this intent. The caller must separately bind project ID at
 * dispatch; this command is not permission to mutate another active project. */
export function createPinCommand(
  project: Project,
  nodeId: string,
  color: string | null,
): PinCommand {
  const node = assertPinTarget(project, nodeId);
  if (
    node.pin !== undefined &&
    (typeof node.pin !== "string" ||
      node.pin.length > 100 ||
      node.pin.includes("\0"))
  )
    throw new Error("旧颜色标记数据无效");
  if (node.pins !== undefined && !isPinColors(node.pins))
    throw new Error("颜色标记数据无效");
  toggledPinColors(node, color);
  return {
    type: "toggle_node_pin",
    id: nodeId,
    color,
    expected: {
      pin: node.pin ?? null,
      pins: node.pins === undefined ? null : [...node.pins],
    },
  };
}
