import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { atomicWrite, type ProjectStore } from "../canvas/storage";
import { FalClient } from "../generation/fal";
import { BytePlusClient, bytePlusFileHash, type BytePlusCredential } from "../generation/byteplus";
import type { PortraitAssetStatus } from "../../../../packages/shared/models/byteplus";

interface RecordEntry { scope: string; hash: string; status: PortraitAssetStatus["status"]; remoteId?: string }
/** Native sidecar: no project edits, secrets or expiring signed URLs in canvas JSON. */
export class PortraitAssets {
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private readonly file: string, private readonly store: ProjectStore,
    private readonly credential: () => BytePlusCredential,
    private readonly uploadKey: () => string | undefined,
    private readonly clientFactory: (c: BytePlusCredential) => Pick<BytePlusClient, "asset" | "createAsset" | "getAsset"> = c => new BytePlusClient(c),
    private readonly uploader: (key: string) => Pick<FalClient, "prepareInput"> = key => new FalClient(key)) {}
  private async locked<T>(run: () => Promise<T>): Promise<T> {
    const result = this.chain.then(run); this.chain = result.catch(() => {}); return result;
  }
  private scope(c: BytePlusCredential) { return createHash("sha256").update(JSON.stringify([c.accessKeyId, c.projectName, c.assetGroupId])).digest("hex"); }
  private async read(): Promise<RecordEntry[]> {
    try {
      const data = JSON.parse(await fs.readFile(this.file, "utf8"));
      if (!Array.isArray(data) || data.some(r => !r || !/^[a-f0-9]{64}$/.test(r.hash) || !/^[a-f0-9]{64}$/.test(r.scope) ||
        !["Registering", "Processing", "Active", "Failed", "Uncertain"].includes(r.status) ||
        (r.remoteId !== undefined && !/^[A-Za-z0-9_-]{1,256}$/.test(r.remoteId)))) throw new Error("corrupt");
      return data;
    } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return []; throw new Error("人像登记记录损坏，请先核对 BytePlus 控制台，不能自动重新登记"); }
  }
  private async identity(projectId: string, assetId: string) {
    const asset = this.store.get(projectId).assets[assetId];
    if (!asset || asset.kind !== "image") throw new Error("请先选择当前项目的图片素材");
    const file = await fs.realpath(asset.path), root = await fs.realpath(this.store.assetDirectory);
    if (!file.startsWith(root + path.sep)) throw new Error("只可登记当前应用管理的图片");
    const stat = await fs.stat(file);
    if (!stat.isFile() || stat.size <= 0 || stat.size >= 30 * 1024 ** 2) throw new Error("BytePlus 图片须小于 30 MB");
    const meta = await sharp(file, { limitInputPixels: 36_000_000 }).metadata();
    const w = meta.width ?? 0, h = meta.height ?? 0;
    if (w <= 300 || h <= 300 || w >= 6000 || h >= 6000 || w / h <= .4 || w / h >= 2.5) throw new Error("BytePlus 图片边长须在 300–6000 像素之间，比例在 0.4–2.5 之间");
    return { file, hash: await bytePlusFileHash(file), format: meta.format };
  }
  async status(projectId: string, assetId: string): Promise<PortraitAssetStatus> {
    return this.locked(async () => {
      const c = this.credential(), identity = await this.identity(projectId, assetId);
      const records = await this.read(), record = records.find(r => r.scope === this.scope(c) && r.hash === identity.hash);
      if (!record) return { assetId, status: "Unregistered" };
      if (record.remoteId) {
        record.status = await this.clientFactory(c).getAsset(record.remoteId);
        await atomicWrite(this.file, records);
      } else if (record.status === "Registering") {
        record.status = "Uncertain"; await atomicWrite(this.file, records);
      }
      return { assetId, status: record.status, remoteId: record.remoteId };
    });
  }
  async register(projectId: string, assetId: string): Promise<PortraitAssetStatus> {
    return this.locked(async () => {
      const c = this.credential(), identity = await this.identity(projectId, assetId);
      const records = await this.read(), scope = this.scope(c);
      const previous = records.find(r => r.scope === scope && r.hash === identity.hash);
      if (previous) return { assetId, status: previous.status === "Registering" ? "Uncertain" : previous.status, remoteId: previous.remoteId };
      const key = this.uploadKey();
      if (!key) throw new Error("登记本地图片需要已配置的 fal Key 上传原始文件；不会发起图片生成");
      // Validate the configured group before uploading local bytes.
      const client = this.clientFactory(c);
      const group = await client.asset("GetAssetGroup", { Id: c.assetGroupId });
      if (group.Id !== c.assetGroupId || group.GroupType !== "AIGC" || (group.ProjectName !== undefined && group.ProjectName !== c.projectName)) throw new Error("BytePlus 资产组不是当前项目的虚拟人像组");
      const bytes = await fs.readFile(identity.file);
      const mime = identity.format === "jpeg" ? "image/jpeg" : identity.format === "webp" ? "image/webp" : identity.format === "png" ? "image/png" : undefined;
      if (!mime) throw new Error("当前原图上传仅支持 PNG、JPEG、WebP，请保留原图并使用支持的格式");
      const uploaded = await this.uploader(key).prepareInput({ image_urls: [`data:${mime};base64,${bytes.toString("base64")}`] });
      const urls = uploaded.image_urls as string[];
      if (!urls?.[0]) throw new Error("原图上传未返回可用地址");
      const record: RecordEntry = { scope, hash: identity.hash, status: "Registering" };
      records.push(record); await atomicWrite(this.file, records); // durable intent before exactly one CreateAsset
      try {
        record.remoteId = await client.createAsset(urls[0]); record.status = "Processing";
        await atomicWrite(this.file, records); // receipt before any status query
      } catch {
        record.status = "Uncertain"; await atomicWrite(this.file, records);
        throw new Error("人像登记结果未确认，请先在 BytePlus 控制台核对；不会自动重复上传登记");
      }
      return { assetId, status: record.status, remoteId: record.remoteId };
    });
  }
  async reference(projectId: string, assetId: string) {
    const record = await this.status(projectId, assetId);
    if (record.status !== "Active" || !record.remoteId) throw new Error("参考图尚未通过 BytePlus 资产审核，请先在设置中登记并刷新状态");
    return `asset://${record.remoteId}`;
  }
  /** Explicit reconciliation of an unknown create, never another CreateAsset. */
  async reconcile(projectId: string, assetId: string, remoteId: string): Promise<PortraitAssetStatus> {
    if (typeof remoteId !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(remoteId)) throw new Error("无效 BytePlus 资产 ID");
    return this.locked(async () => {
      const c = this.credential(), identity = await this.identity(projectId, assetId);
      const records = await this.read(), record = records.find(r => r.scope === this.scope(c) && r.hash === identity.hash);
      if (!record || record.remoteId || !["Registering", "Uncertain"].includes(record.status)) throw new Error("只能核对此原图尚未确认的登记");
      const status = await this.clientFactory(c).getAsset(remoteId);
      record.remoteId = remoteId; record.status = status; await atomicWrite(this.file, records);
      return { assetId, status, remoteId };
    });
  }
}
