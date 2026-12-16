import { afterEach, describe, expect, it, vi } from "vitest";
import { canvasTranscriptionRequest } from "../packages/shared/domain/canvas-transcript";
import { platformCommandSchema } from "../packages/shared/ipc/platform";

vi.mock("../apps/desktop/main/media/media", () => ({
  probe: vi.fn(async () => ({ duration: 10, audio: true })),
  runMedia: vi.fn(async () => undefined),
}));
vi.mock("../apps/desktop/main/media/local-asr", () => ({ transcribeWords: vi.fn() }));
import { transcribeWords } from "../apps/desktop/main/media/local-asr";
import { transcribeForEditor } from "../apps/desktop/main/editor/video-editor-asr";

afterEach(() => vi.clearAllMocks());

describe("local-only transcription", () => {
  it("rejects retired account generation actions before any request", () => {
    for (const action of ["catalog", "quote", "jobs", "generate", "refresh", "import"]) {
      expect(() => platformCommandSchema.parse({ action })).toThrow();
    }
  });
  it("defaults new requests to local and rejects removed cloud selection", () => {
    const input = { projectId: "project", nodeId: "node", assetId: "asset", operationId: "operation" };
    expect(canvasTranscriptionRequest.parse(input).engine).toBe("local");
    expect(() => canvasTranscriptionRequest.parse({ ...input, engine: "cloud" })).toThrow();
  });

  it("records local engine and source range without a platform call", async () => {
    vi.mocked(transcribeWords).mockResolvedValue({ language: "en", model: "whisper", words: [], segments: [] });
    const result = await transcribeForEditor({
      file: "/source.wav",
      language: "en",
      runtimeRoot: "/runtime",
      dataRoot: "/data",
      signal: new AbortController().signal,
    });
    expect(result.metadata).toEqual({ engine: "local", provider: "local" });
    expect(result.parts).toEqual([{ start: 0, end: 10000, engine: "local:whisper" }]);
    expect(transcribeWords).toHaveBeenCalledTimes(1);
  });

  it("propagates the local recognizer error unchanged", async () => {
    const error = Error("Whisper runtime failed");
    vi.mocked(transcribeWords).mockRejectedValue(error);
    await expect(
      transcribeForEditor({
        file: "/source.wav",
        language: "en",
        runtimeRoot: "/runtime",
        dataRoot: "/data",
        signal: new AbortController().signal,
      }),
    ).rejects.toBe(error);
  });
});
