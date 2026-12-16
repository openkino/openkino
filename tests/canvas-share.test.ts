import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";
import { ShareService } from "../apps/desktop/main/canvas/canvas-share";
import { createNode, createProject } from "../packages/shared/domain/domain";

vi.mock("../apps/desktop/main/canvas/canvas-html", () => ({ captureCanvasHtml: vi.fn() }));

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
