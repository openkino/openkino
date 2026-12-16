import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { beforeEach, expect, test, vi } from "vitest";
import { captureCanvasHtml } from "../apps/desktop/main/canvas/canvas-html";
import { ShareService } from "../apps/desktop/main/canvas/canvas-share";
import { createNode, createProject } from "../packages/shared/domain/domain";

vi.mock("../apps/desktop/main/canvas/canvas-html", () => ({ captureCanvasHtml: vi.fn() }));

beforeEach(() => {
  vi.mocked(captureCanvasHtml).mockReset();
});

test("the first video share can stage its display file in a fresh profile", async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), "openkino-first-share-"));
  try {
    const shares = join(dataRoot, "cloud", "shares");
    const source = join(dataRoot, "source.mp4");
    await writeFile(source, "original video");

    const project = createProject("First share");
    project.assets.video = {
      id: "video",
      name: "Source",
      kind: "video",
      path: source,
      url: "",
      createdAt: project.createdAt,
      source: "import",
    };
    const group = createNode("group");
    project.nodes.push(group, { ...createNode("video"), parentId: group.id, assetId: "video" });

    const uploadMany = vi.fn(async () => {});
    const accountFetch = vi.fn(async () => Response.json({ id: "share-1" }));
    const share = new ShareService({
      dataRoot,
      assetDirectory: dataRoot,
      sync: { transport: {}, uploadMany } as unknown as ConstructorParameters<typeof ShareService>[0]["sync"],
      platform: { accountFetch } as unknown as ConstructorParameters<typeof ShareService>[0]["platform"],
      makeDisplay: async () => {
        const temporary = await mkdtemp(join(shares, ".display-"));
        const file = join(temporary, "display.mp4");
        await writeFile(file, "display video");
        return { file, mime: "video/mp4" };
      },
    });

    const receipt = await share.publish(project, { nodeIds: [group.id] });
    expect(receipt).toMatchObject({ id: "share-1", scope: "selection" });
    expect(uploadMany).toHaveBeenCalledWith(
      expect.arrayContaining([expect.objectContaining({ file: expect.stringContaining(join(shares, "display")) })]),
      undefined,
      expect.any(Function),
    );
    expect(JSON.parse(await readFile(join(shares, `${project.id}.json`), "utf8")).records[0].id).toBe("share-1");
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("single HTML node share in page mode generates and uploads a 1200x630 JPEG social cover", async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), "openkino-webpage-share-"));
  try {
    const project = createProject("Report Project");
    const page = createNode("html");
    page.title = "微表情分析报告";
    page.width = 480;
    page.height = 720;
    page.html = {
      source: "<!doctype html><html><head><title>访谈波动报告</title></head><body><h1>Report</h1></body></html>",
    };
    project.nodes.push(page);

    vi.mocked(captureCanvasHtml).mockImplementation(async ({ width, height }) => {
      const png = await sharp({
        create: { width, height, channels: 4, background: { r: 11, g: 13, b: 18, alpha: 1 } },
      })
        .png()
        .toBuffer();
      return { png, width, height, diagnostics: [], sourceRevision: "rev-1", scope: "initial-viewport" as const };
    });

    const uploaded: Array<{ hash: string; bytes: number; mime: string; data?: Buffer }> = [];
    const uploadMany = vi.fn(async (items: typeof uploaded) => {
      uploaded.push(...items);
    });
    const accountFetch = vi.fn(async (_path: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      return Response.json({
        share: {
          id: "page-share-1",
          url: "https://desktop.openkino.app/s/page-share-1",
          title: body.title,
          scope: body.scope,
          viewMode: body.viewMode,
          description: body.description,
          coverHash: body.coverHash,
          skillId: body.skillId,
          allowAnonymous: true,
        },
      });
    });

    const service = new ShareService({
      dataRoot,
      assetDirectory: dataRoot,
      sync: { transport: {}, uploadMany } as unknown as ConstructorParameters<typeof ShareService>[0]["sync"],
      platform: { accountFetch } as unknown as ConstructorParameters<typeof ShareService>[0]["platform"],
    });

    const receipt = await service.publish(project, {
      nodeIds: [page.id],
      title: "访谈语气与微表情波动报告",
      viewMode: "page",
      description: "包含 6 个关键异常变化点与同步波形曲线。",
      skillId: "openkino-video-report",
    });

    expect(captureCanvasHtml).toHaveBeenCalledTimes(2);
    expect(captureCanvasHtml).toHaveBeenCalledWith(expect.objectContaining({ width: 1200, height: 630 }));

    const webpBlob = uploaded.find(item => item.mime === "image/webp");
    const jpegCover = uploaded.find(item => item.mime === "image/jpeg");
    expect(webpBlob).toBeDefined();
    expect(jpegCover?.data).toBeInstanceOf(Buffer);

    const coverMeta = await sharp(jpegCover!.data!).metadata();
    expect(coverMeta.format).toBe("jpeg");
    expect(coverMeta.width).toBe(1200);
    expect(coverMeta.height).toBe(630);
    const expectedCoverHash = createHash("sha256").update(jpegCover!.data!).digest("hex");
    expect(jpegCover!.hash).toBe(expectedCoverHash);

    const requestBody = JSON.parse(String(accountFetch.mock.calls[0][1]?.body ?? "{}")) as Record<string, unknown>;
    expect(requestBody).toMatchObject({
      projectLocalId: project.id,
      title: "访谈语气与微表情波动报告",
      scope: "selection",
      viewMode: "page",
      description: "包含 6 个关键异常变化点与同步波形曲线。",
      coverHash: expectedCoverHash,
      skillId: "openkino-video-report",
    });
    expect(requestBody.blobHashes).toContain(expectedCoverHash);
    expect(requestBody.blobHashes).toContain(webpBlob!.hash);

    expect(receipt).toMatchObject({
      id: "page-share-1",
      url: "https://desktop.openkino.app/s/page-share-1",
      viewMode: "page",
      description: "包含 6 个关键异常变化点与同步波形曲线。",
      coverHash: expectedCoverHash,
      skillId: "openkino-video-report",
    });

    // Re-publishing the same HTML revision reuses cached snapshot and cached 1200x630 cover.
    vi.mocked(captureCanvasHtml).mockClear();
    await service.publish(project, { nodeIds: [page.id], title: "访谈语气与微表情波动报告", viewMode: "page" });
    expect(captureCanvasHtml).not.toHaveBeenCalled();
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("HTML node share in canvas mode does not generate a 1200x630 JPEG cover", async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), "openkino-webpage-canvas-share-"));
  try {
    const project = createProject("Canvas Mode Project");
    const page = createNode("html");
    page.width = 480;
    page.height = 600;
    page.html = { source: "<!doctype html><html><body>Canvas view</body></html>" };
    project.nodes.push(page);

    vi.mocked(captureCanvasHtml).mockImplementation(async ({ width, height }) => {
      const png = await sharp({
        create: { width, height, channels: 4, background: { r: 20, g: 24, b: 32, alpha: 1 } },
      })
        .png()
        .toBuffer();
      return { png, width, height, diagnostics: [], sourceRevision: "rev-2", scope: "initial-viewport" as const };
    });

    const uploaded: Array<{ mime: string }> = [];
    const accountFetch = vi.fn(async (_path: string, _init?: RequestInit) =>
      Response.json({ share: { id: "canvas-share-1" } }),
    );
    const service = new ShareService({
      dataRoot,
      assetDirectory: dataRoot,
      sync: {
        transport: {},
        uploadMany: vi.fn(async (items: typeof uploaded) => {
          uploaded.push(...items);
        }),
      } as unknown as ConstructorParameters<typeof ShareService>[0]["sync"],
      platform: { accountFetch } as unknown as ConstructorParameters<typeof ShareService>[0]["platform"],
    });

    await service.publish(project, { nodeIds: [page.id], viewMode: "canvas" });
    expect(captureCanvasHtml).toHaveBeenCalledTimes(1);
    expect(uploaded.some(item => item.mime === "image/jpeg")).toBe(false);
    const requestBody = JSON.parse(String(accountFetch.mock.calls[0][1]?.body ?? "{}")) as Record<string, unknown>;
    expect(requestBody.viewMode).toBe("canvas");
    expect(requestBody.coverHash).toBeUndefined();
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});

test("passing description: '' explicitly sends description: '' to clear cloud description, while undefined omits it", async () => {
  const dataRoot = await mkdtemp(join(tmpdir(), "openkino-webpage-clear-desc-"));
  try {
    const project = createProject("Clear Description Project");
    const page = createNode("html");
    page.width = 480;
    page.height = 600;
    page.html = { source: "<!doctype html><html><body>Clear description test</body></html>" };
    project.nodes.push(page);

    vi.mocked(captureCanvasHtml).mockImplementation(async ({ width, height }) => {
      const png = await sharp({
        create: { width, height, channels: 4, background: { r: 20, g: 24, b: 32, alpha: 1 } },
      })
        .png()
        .toBuffer();
      return { png, width, height, diagnostics: [], sourceRevision: "rev-3", scope: "initial-viewport" as const };
    });

    const bodies: Array<Record<string, unknown>> = [];
    const accountFetch = vi.fn(async (_path: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      bodies.push(body);
      const cleared = body.description === "";
      return Response.json({
        share: {
          id: "desc-share-1",
          url: "https://desktop.openkino.app/s/desc-share-1",
          title: body.title,
          viewMode: body.viewMode,
          ...(body.description !== undefined ? { description: cleared ? null : body.description } : {}),
        },
      });
    });

    const service = new ShareService({
      dataRoot,
      assetDirectory: dataRoot,
      sync: { transport: {}, uploadMany: vi.fn(async () => {}) } as unknown as ConstructorParameters<
        typeof ShareService
      >[0]["sync"],
      platform: { accountFetch } as unknown as ConstructorParameters<typeof ShareService>[0]["platform"],
    });

    const initial = await service.publish(project, {
      nodeIds: [page.id],
      title: "Report",
      viewMode: "page",
      description: "Original summary",
    });
    expect(bodies[0]).toMatchObject({ description: "Original summary" });
    expect(initial.description).toBe("Original summary");

    // Re-publish with explicit empty string clears cloud description.
    const cleared = await service.publish(project, {
      shareId: initial.id,
      nodeIds: [page.id],
      title: "Report",
      viewMode: "page",
      description: "",
    });
    expect("description" in bodies[1]!).toBe(true);
    expect(bodies[1]!.description).toBe("");
    expect(cleared.description).toBeNull();

    // Re-publish with undefined omits description from the request body.
    await service.publish(project, {
      shareId: initial.id,
      nodeIds: [page.id],
      title: "Report",
      viewMode: "page",
    });
    expect("description" in bodies[2]!).toBe(false);
  } finally {
    await rm(dataRoot, { recursive: true, force: true });
  }
});
