import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { applyCommand, createNode } from "../../../../packages/shared/domain/domain";
import type { Command, MediaAsset } from "../../../../packages/shared/ipc/types";
import type { TrimRange } from "../../../../packages/shared/media/media-edits";
import type {
  ShotAnalysis,
  ShotPlacement,
  ShotSource,
} from "../../../../packages/shared/media/video-shots";
import { analyzeVideoShots, renderVideoShots } from "./smart-clip";
import { ProjectStore, readProject } from "./storage";

/** Native-only orchestration: output files first, then one undoable document change. */
export class ShotWorkflow {
  constructor(
    private readonly store: ProjectStore,
    private readonly media = { analyzeVideoShots, renderVideoShots },
  ) {}

  private source(input: ShotSource): MediaAsset {
    if (!input || input.projectId !== this.store.currentId)
      throw new Error("画布已切换，请重新选择视频。");
    const project = this.store.current;
    const node = project.nodes.find((n) => n.id === input.nodeId);
    const asset = project.assets[input.assetId];
    if (
      !node ||
      node.kind !== "video" ||
      node.assetId !== input.assetId ||
      node.locked ||
      !asset ||
      asset.kind !== "video"
    )
      throw new Error("来源视频已改变或锁定，请重新打开编辑器。");
    return structuredClone(asset);
  }

  async analyze(
    input: ShotSource & { threshold?: number },
  ): Promise<ShotAnalysis> {
    const source = this.source(input);
    const binding = {
      projectId: input.projectId,
      nodeId: input.nodeId,
      assetId: input.assetId,
    };
    const result = await this.media.analyzeVideoShots(
      source,
      { threshold: input.threshold },
      this.store.assetDirectory,
    );
    this.source(binding);
    return result;
  }

  private async recoverFailedRegistration(
    results: MediaAsset[],
    source: MediaAsset,
  ): Promise<number> {
    // A write error can occur after rename. Read every durable project before deleting
    // anything; uncertainty leaves recoverable files rather than breaking a project.
    try {
      const root = await fs.realpath(this.store.assetDirectory);
      const files = await fs.readdir(path.join(this.store.root, "projects"));
      const diskProjects = await Promise.all(
        files
          .filter(
            (name) => name.endsWith(".json") || name.endsWith(".json.bak"),
          )
          .map(async (name) => {
            let recovered = false;
            const project = await readProject(
              path.join(this.store.root, "projects", name),
              () => {
                recovered = true;
              },
            );
            if (recovered)
              throw new Error("Primary project cannot be inspected safely");
            return project;
          }),
      );
      const registered = [...diskProjects, ...this.store.all()].flatMap(
        (project) => Object.values(project.assets),
      );
      const registeredIds = new Set(registered.map((asset) => asset.id));
      const registeredPaths = new Set(
        await Promise.all(
          registered.map((asset) =>
            fs.realpath(asset.path).catch(() => path.resolve(asset.path)),
          ),
        ),
      );
      const sourcePath = await fs
        .realpath(source.path)
        .catch(() => path.resolve(source.path));
      let retained = 0;
      for (const asset of results) {
        const parent = await fs.realpath(path.dirname(asset.path));
        const file = path.join(parent, path.basename(asset.path));
        if (
          registeredIds.has(asset.id) ||
          registeredPaths.has(file) ||
          asset.id === source.id ||
          file === sourcePath ||
          asset.source !== "edit" ||
          asset.sourceAssetId !== source.id ||
          asset.kind !== "video" ||
          parent !== root
        ) {
          retained++;
          continue;
        }
        const stat = await fs
          .lstat(file)
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code === "ENOENT") return undefined;
            throw error;
          });
        if (!stat) continue;
        if (!stat.isFile() || stat.isSymbolicLink()) {
          retained++;
          continue;
        }
        await fs.unlink(file);
      }
      return retained;
    } catch {
      return results.length;
    }
  }

  async render(
    input: ShotSource & { segments: TrimRange[] },
  ): Promise<ShotPlacement> {
    const source = this.source(input);
    const binding: ShotSource = {
      projectId: input.projectId,
      nodeId: input.nodeId,
      assetId: input.assetId,
    };
    // The native media service independently validates coverage, duration and segment limits.
    const results = await this.media.renderVideoShots(
      source,
      structuredClone(input.segments),
      this.store.assetDirectory,
    );
    if (!results.length) throw new Error("没有可拆分的镜头。");
    const assets: Command[] = results.map((asset) => ({
      type: "add_asset",
      asset,
    }));
    // Even if the source changes during encoding, all completed media remain recoverable.
    try {
      await this.store.updateDocument(binding.projectId, (project) =>
        applyCommand(project, { type: "batch", commands: assets }),
      );
    } catch {
      const retained = await this.recoverFailedRegistration(results, source);
      throw new Error(
        retained
          ? `分镜文件已生成，但项目保存失败；${retained} 个结果可能已保存或保留在本地素材目录，请检查磁盘后重试。未创建节点。`
          : "分镜项目保存失败；未登记的临时结果已回收，原视频未修改。请检查磁盘空间后重试。",
      );
    }
    let nodeIds: string[] = [];
    const project = await this.store.updateDocument(
      binding.projectId,
      (project) => {
        const node = project.nodes.find((n) => n.id === binding.nodeId);
        if (
          this.store.currentId !== binding.projectId ||
          !node ||
          node.locked ||
          node.kind !== "video" ||
          node.assetId !== binding.assetId
        )
          return project;
        const commands: Command[] = [];
        let y = node.y;
        for (let i = 0; i < results.length; i++) {
          const asset = results[i];
          const output = createNode("video", node.x + node.width + 120, y);
          output.assetId = asset.id;
          output.title = `${node.title} · 镜头 ${i + 1}`;
          output.width = node.width;
          output.height =
            asset.width && asset.height
              ? Math.max(
                  80,
                  Math.min(1200, (node.width * asset.height) / asset.width),
                )
              : node.height;
          y += output.height + 80;
          nodeIds.push(output.id);
          commands.push(
            { type: "create_node", node: output },
            {
              type: "connect",
              edge: {
                id: randomUUID(),
                source: node.id,
                target: output.id,
                role: "derived",
              },
            },
          );
        }
        return applyCommand(project, { type: "batch", commands });
      },
    );
    return { project, nodeIds, assetIds: results.map((asset) => asset.id) };
  }
}
