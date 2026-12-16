import { hostMessage } from "../app/host-message";
import { localCliStage } from "../../../../packages/shared/models/generation-stage";
import { promises as fs } from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { CodexImageRpc } from "./codex-image";
import { discoverExecutable, localCliEnvironment } from "../app/discover-executable";
import { atomicWrite } from "../canvas/storage";

export interface CodexTextRequest {
  taskId: string;
  directory: string;
  prompt: string;
  signal: AbortSignal;
  onStage: (stage: string) => Promise<void>;
  onIdentity: (id: string) => Promise<void>;
  beforeSubmit: () => void;
}
export interface CodexTextResult {
  text: string;
  requestId: string;
  model: string;
}

const clean = (value: unknown) =>
  String(value ?? hostMessage("localCli.unknownError")).replace(
    /(?:Bearer\s+\S+|api[_-]?key\s*[=:]\s*\S+)/gi,
    "[REDACTED]",
  );

export async function readCodexTextResult(directory: string): Promise<CodexTextResult> {
  const value = JSON.parse(await fs.readFile(path.join(directory, "result.json"), "utf8"));
  if (
    typeof value.text !== "string" ||
    !value.text.trim() ||
    typeof value.requestId !== "string" ||
    typeof value.model !== "string"
  )
    throw new Error(hostMessage("localCli.textReceiptInvalid"));
  return value;
}

export async function runCodexText(request: CodexTextRequest): Promise<CodexTextResult> {
  request.signal.throwIfAborted();
  const executable = await discoverExecutable("codex");
  if (!executable) throw new Error(hostMessage("localCli.notFound", { cli: "Codex" }));
  await fs.mkdir(request.directory, { recursive: false, mode: 0o700 });
  const rpc = new CodexImageRpc(executable, homedir(), await localCliEnvironment(executable));
  let threadId = "",
    turnId = "",
    model = "",
    text = "",
    submitted = false;
  let resolveDone!: () => void, rejectDone!: (error: Error) => void;
  const done = new Promise<void>((resolve, reject) => {
    resolveDone = resolve;
    rejectDone = reject;
  });
  rpc.onFailure = rejectDone;
  rpc.onEvent = async (method, params) => {
    if (params.threadId && params.threadId !== threadId) return;
    if (params.turnId && turnId && params.turnId !== turnId) return;
    if (method === "item/completed" && params.item?.type === "agentMessage") {
      const content = params.item.content;
      text += Array.isArray(content)
        ? content
            .filter((part: any) => part?.type === "text")
            .map((part: any) => part.text)
            .join("")
        : typeof params.item.text === "string"
          ? params.item.text
          : "";
    }
    if (method === "turn/completed") {
      if (params.turn?.status !== "completed")
        throw new Error(
          `${hostMessage("localCli.textUnfinished", { cli: "Codex" })}${hostMessage("localCli.providerOriginal")}${clean(params.turn?.error)}`,
        );
      resolveDone();
    }
  };
  try {
    await rpc.initialize();
    const models = await rpc.request("model/list", {});
    model = models.data?.find((item: any) => item.isDefault)?.model ?? models.data?.[0]?.model ?? "";
    if (!model) throw new Error(hostMessage("localCli.noTextModel"));
    const thread = await rpc.request("thread/start", {
      cwd: homedir(),
      model,
      ephemeral: true,
      approvalPolicy: "never",
      sandbox: "read-only",
      config: {
        "features.shell_tool": false,
        "features.multi_agent": false,
        web_search: "disabled",
        project_doc_max_bytes: 0,
      },
    });
    threadId = thread.thread?.id;
    if (typeof threadId !== "string" || !threadId) throw new Error(hostMessage("localCli.invalidThread"));
    await request.onIdentity(threadId);
    await atomicWrite(path.join(request.directory, "request.json"), {
      taskId: request.taskId,
      threadId,
      model,
      prompt: request.prompt,
      submitted: false,
    });
    request.signal.throwIfAborted();
    request.beforeSubmit();
    await request.onStage(localCliStage("submit", "Codex", "text"));
    request.signal.throwIfAborted();
    request.beforeSubmit();
    await atomicWrite(path.join(request.directory, "request.json"), {
      taskId: request.taskId,
      threadId,
      model,
      prompt: request.prompt,
      submitted: true,
    });
    submitted = true;
    const turn = await rpc.request("turn/start", { threadId, input: [{ type: "text", text: request.prompt }] });
    turnId = turn.turn?.id ?? "";
    await request.onStage(localCliStage("generating", "Codex", "text"));
    await done;
    request.signal.throwIfAborted();
    if (!text.trim()) throw new Error(hostMessage("localCli.emptyText", { cli: "Codex" }));
    const result = { text: text.trim(), requestId: threadId, model };
    await atomicWrite(path.join(request.directory, "result.json"), result);
    return result;
  } catch (error) {
    throw new Error(
      `${clean(error)}${submitted ? hostMessage("localCli.mayBeCharged", { cli: "Codex" }) : hostMessage("localCli.textNotSubmitted")}`,
    );
  } finally {
    await rpc.close();
  }
}
