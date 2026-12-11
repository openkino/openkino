/**
 * OpenKino's cloud Agent: pi (`@earendil-works/pi-coding-agent`, MIT) embedded through its SDK in a process of its own
 * (the app's bundled Node), speaking ACP on stdin/stdout so AcpRuntime drives it exactly like the local CLI adapters.
 *
 * OPENKINO_PI (JSON, PiAgentConfig) carries everything but the platform token, which arrives on fd 3 and stays in this
 * process's memory: commands pi runs (bash) inherit the environment, never the token. Models come from the platform's
 * catalog and all go through its Anthropic Messages endpoint (the platform translates for non-Claude models). openkino_desktop
 * attaches through pi's MCP extension with deferred exposure: the model sees a few everyday tools directly and finds the rest
 * with tool_search, instead of paying for every schema on every request.
 */
import { createReadStream } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable, Writable } from "node:stream";
import { agent as acpAgent, methods, ndJsonStream, PROTOCOL_VERSION, RequestError } from "@agentclientprotocol/sdk";
import { DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager, createAgentSession, createMcpExtension, type AgentSession } from "@earendil-works/pi-coding-agent";
import { EnvHttpProxyAgent, setGlobalDispatcher } from "undici";
import { createOpenKinoToolSearchExtension } from "./pi-tool-search";
import { redactSecrets } from "../generation/byok-door";
import type { ByokAuthScheme, ByokServiceId } from "../../../../packages/shared/ipc/byok";

export interface PiAgentModel { id: string; name: string; contextWindow: number; maxOutputTokens: number }
export interface PiAgentConfig {
  /** pi's own folder (models.json, settings), never the user's ~/.pi. */
  agentDir: string;
  /** Endpoint root for either OpenKino Cloud (anthropic-messages) or BYOK (openai-completions). */
  baseUrl: string;
  /** Protocol spoken by the provider; defaults to anthropic-messages for OpenKino Cloud. */
  api?: "anthropic-messages" | "openai-completions";
  /** Authorization header scheme; fal.ai uses "key" ("Authorization: Key <token>"). */
  authScheme?: ByokAuthScheme;
  /** Present when running via a user-supplied BYOK service. */
  service?: ByokServiceId;
  models: PiAgentModel[];
  model: string;
  systemPrompt: string;
  /** OpenKino's shared media: tools may read it, never edit or write it. */
  readDirectories: string[];
  /** openkino_desktop tools shown to the model on every request; the rest are found with tool_search. */
  directTools: string[];
}

const PROVIDER = "openkino";
/** As the Claude Code path did (CLAUDE_CODE_AUTO_COMPACT_WINDOW): compact at 256K instead of near a 1M window. */
const COMPACT_WINDOW = 256_000;
/** Generation waits on the user's payment card: openkino_desktop calls may take as long. */
const MCP_TIMEOUT_SECONDS = 1800;
const WAIT_MS = 10 * 60_000;

// stdout is the protocol's.
console.log = console.info = console.warn = console.debug = (...args: unknown[]) => process.stderr.write(`${args.map(String).join(" ")}\n`);
// Node's fetch ignores HTTP(S)_PROXY and gives up on a silent stream after 5 minutes.
setGlobalDispatcher(new EnvHttpProxyAgent({ headersTimeout: WAIT_MS, bodyTimeout: WAIT_MS }));

const config = JSON.parse(process.env.OPENKINO_PI!) as PiAgentConfig;
delete process.env.OPENKINO_PI;
const token = await new Promise<string>((resolve, reject) => {
  const chunks: Buffer[] = [];
  createReadStream("", { fd: 3 }).on("data", chunk => chunks.push(chunk as Buffer)).on("end", () => resolve(Buffer.concat(chunks).toString("utf8"))).on("error", reject);
});

const providerApi = config.api ?? "anthropic-messages";
const providerOrigin = new URL(config.baseUrl).origin;
const rawFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const targetUrl = typeof input === "string"
    ? input
    : input instanceof URL
      ? input.href
      : input.url;
  let targetOrigin = "";
  try {
    targetOrigin = new URL(targetUrl).origin;
  } catch {
    targetOrigin = "";
  }
  const headers = new Headers(
    init?.headers ?? (typeof input !== "string" && !(input instanceof URL) ? input.headers : undefined),
  );
  if (targetOrigin === providerOrigin) {
    if (config.authScheme === "key" && token.trim()) {
      headers.set("Authorization", `Key ${token.trim()}`);
    }
    const response = await rawFetch(input, { ...init, headers, redirect: "manual" });
    if ((response.status >= 300 && response.status <= 399) || response.type === "opaqueredirect") {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("Blocked unexpected HTTP redirect from model provider.");
    }
    return response;
  }
  // Defense in depth: never allow the provider token to leak to any non-provider origin.
  const auth = headers.get("Authorization");
  if (auth && token.trim() && auth.includes(token.trim())) {
    throw new Error(`Blocked provider token transmission to unexpected origin ${targetOrigin}.`);
  }
  return rawFetch(input, init);
};

await mkdir(config.agentDir, { recursive: true });
const modelsPath = path.join(config.agentDir, "models.json");
const useAdaptiveThinking = (modelId: string) => providerApi === "anthropic-messages" && modelId.startsWith("claude-");
await writeFile(modelsPath, JSON.stringify({ providers: { [PROVIDER]: {
  baseUrl: config.baseUrl, api: providerApi,
  // Current Claude models on Anthropic Messages reject thinking.type "enabled"; they take adaptive thinking plus an effort.
  models: config.models.map(model => ({ id: model.id, name: model.name, reasoning: useAdaptiveThinking(model.id),
    ...(useAdaptiveThinking(model.id) && { compat: { forceAdaptiveThinking: true } }), input: ["text", "image"],
    contextWindow: Math.min(model.contextWindow, COMPACT_WINDOW), maxTokens: model.maxOutputTokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 } })),
} } }, null, 2));
const modelRuntime = await ModelRuntime.create({ authPath: path.join(config.agentDir, "auth.json"), modelsPath });
await modelRuntime.setRuntimeApiKey(PROVIDER, token);
const piModel = (id: string) => { const model = modelRuntime.getModel(PROVIDER, id); if (!model) throw new Error(`Cloud Agent has no model ${id}`); return model; };

type Send = (update: Record<string, unknown>) => void;
const sessions = new Map<string, { session: AgentSession; model: string; turnError?: string }>();
const configOptions = (model: string) => [{ id: "model", name: "Model", category: "model", type: "select" as const, currentValue: model, options: config.models.map(item => ({ value: item.id, name: item.name })) }];
const inside = (directory: string, file: string) => { const relative = path.relative(directory, path.resolve(file)); return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative)); };
const textOf = (result: any) => (result?.content ?? []).filter((block: any) => block.type === "text").map((block: any) => block.text).join("\n");

async function open(client: any, params: { cwd: string; mcpServers: any[]; sessionId?: string }) {
  const sessionDir = path.join(params.cwd, ".openkino", "agent-sessions");
  const sessionManager = params.sessionId ? SessionManager.open(SessionManager.findById(params.cwd, params.sessionId, sessionDir)!, sessionDir) : SessionManager.create(params.cwd, sessionDir);
  const settingsManager = SettingsManager.inMemory({ httpIdleTimeoutMs: WAIT_MS, retry: { enabled: true, maxRetries: 2 } } as never);
  // Stock Windows machines have PowerShell, not Git Bash; pi-coding-agent's default bash tool fails without bash.exe.
  const defaultTools = process.platform === "win32"
    ? ["-bash", "+powershell", "+grep", "+find", "+ls"]
    : ["+grep", "+find", "+ls"];
  settingsManager.applyOverrides({ defaultTools } as never);
  let sessionId = "";
  const send: Send = update => { void client.notify(methods.client.session.update, { sessionId, update }); };
  const resourceLoader = new DefaultResourceLoader({
    cwd: params.cwd, agentDir: config.agentDir, settingsManager, noExtensions: true, noPromptTemplates: true, noThemes: true,
    // OpenKino's Skills are openkino_desktop's load_skill; pi finds none of its own.
    noSkills: true,
    systemPromptOverride: () => config.systemPrompt, appendSystemPromptOverride: () => [], agentsFilesOverride: () => ({ agentsFiles: [] }),
    extensionFactories: [
      createOpenKinoToolSearchExtension(),
      createMcpExtension(),
      { name: "openkino", factory: (pi: any) => {
        for (const server of params.mcpServers) pi.registerMcpServer(server.name, {
          url: server.url, headers: Object.fromEntries(server.headers.map((header: { name: string; value: string }) => [header.name, header.value])),
          timeout: MCP_TIMEOUT_SECONDS, exposure: "deferred",
          ...(server.name === "openkino_desktop" ? { toolExposure: Object.fromEntries(config.directTools.map(name => [name, "direct"])) } : {}),
        });
        // Shared media is read-only for tools: derived files go under the working directory and are imported through openkino_desktop.
        pi.on("tool_call", (event: any) => {
          const file = (event.toolName === "edit" || event.toolName === "write") ? event.input?.path : undefined;
          if (typeof file === "string" && config.readDirectories.some(directory => inside(directory, file)))
            return { block: true, reason: `${file} is in OpenKino's shared media storage, which is read-only for tools. Write derived files under the working directory and import them through openkino_desktop tools.` };
        });
      } },
    ],
  } as never);
  await resourceLoader.reload();
  const { session } = await createAgentSession({ cwd: params.cwd, agentDir: config.agentDir, modelRuntime, model: piModel(config.model), thinkingLevel: useAdaptiveThinking(config.model) ? "medium" : "off", resourceLoader, sessionManager, settingsManager } as never);
  sessionId = session.sessionId;
  const entry: { session: AgentSession; model: string; turnError?: string } = { session, model: session.model!.id };
  session.subscribe((event: any) => {
    if (event.type === "message_update") {
      const delta = event.assistantMessageEvent;
      if (delta.type === "text_delta") send({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: delta.delta } });
      else if (delta.type === "thinking_delta") send({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: delta.delta } });
    } else if (event.type === "message_end" && event.message?.role === "assistant" && event.message.stopReason === "error") entry.turnError = String(event.message.errorMessage);
    else if (event.type === "tool_execution_start") send({ sessionUpdate: "tool_call", toolCallId: event.toolCallId, title: event.toolName, kind: "other", status: "in_progress", rawInput: event.args });
    else if (event.type === "tool_execution_end") send({ sessionUpdate: "tool_call_update", toolCallId: event.toolCallId, status: event.isError ? "failed" : "completed", rawOutput: textOf(event.result) });
  });
  // Connects the MCP servers (session_start).
  await session.bindExtensions({});
  sessions.set(sessionId, entry);
  return { sessionId, configOptions: configOptions(entry.model) };
}

const promptOf = (blocks: any[]) => ({
  text: blocks.filter(block => block.type === "text").map(block => block.text).join("\n"),
  images: blocks.filter(block => block.type === "image").map(block => ({ type: "image" as const, data: block.data, mimeType: block.mimeType })),
});
const entryOf = (id: string) => { const entry = sessions.get(id); if (!entry) throw new Error(`No cloud Agent session ${id}`); return entry; };

const app = acpAgent({ name: "openkino-pi" })
  .onRequest(methods.agent.initialize, () => ({ protocolVersion: PROTOCOL_VERSION, agentCapabilities: { loadSession: true, promptCapabilities: { image: true }, mcpCapabilities: { http: true } }, authMethods: [], _meta: { steering: { supported: true } } }))
  .onRequest(methods.agent.session.new, ({ params, client }: any) => open(client, params))
  .onRequest(methods.agent.session.load, async ({ params, client }: any) => { const { configOptions } = await open(client, params); return { configOptions }; })
  .onRequest(methods.agent.session.prompt, async ({ params }: any) => {
    const entry = entryOf(params.sessionId);
    entry.turnError = undefined;
    const { text, images } = promptOf(params.prompt);
    await entry.session.prompt(text, images.length ? { images } : undefined);
    const last = [...entry.session.messages].reverse().find((message: any) => message.role === "assistant") as any;
    if (last?.stopReason === "aborted") return { stopReason: "cancelled" };
    if (entry.turnError) {
      const safeError = redactSecrets(entry.turnError, [token]);
      // The platform refuses an expired sign-in with 401: the panel offers the login, as for the local CLIs.
      if (/\b401\b/.test(safeError)) throw RequestError.authRequired(undefined, safeError);
      // A plain Error crosses ACP as a bare "Internal error"; the provider's own text (credits, model refusals) must reach the user.
      throw RequestError.internalError(undefined, safeError);
    }
    return { stopReason: last?.stopReason === "length" ? "max_tokens" : "end_turn" };
  })
  .onNotification(methods.agent.session.cancel, async ({ params }: any) => { await entryOf(params.sessionId).session.abort(); })
  .onRequest(methods.agent.session.setConfigOption, async ({ params }: any) => {
    if (params.configId !== "model") throw new Error(`Cloud Agent has no config option ${params.configId}`);
    const entry = entryOf(params.sessionId);
    await entry.session.setModel(piModel(String(params.value)));
    entry.session.setThinkingLevel(useAdaptiveThinking(entry.session.model!.id) ? "medium" : "off");
    entry.model = String(params.value);
    return { configOptions: configOptions(entry.model) };
  })
  .onRequest("_session/steering", { parse: (params: any) => params }, async ({ params }: any) => {
    const entry = entryOf(params.sessionId);
    if (!entry.session.isStreaming) return { outcome: "promptRequired" };
    await entry.session.steer(promptOf(params.prompt).text);
    return { outcome: "steered" };
  });

const connection = app.connect(ndJsonStream(Writable.toWeb(process.stdout) as any, Readable.toWeb(process.stdin) as any));
await connection.closed;
for (const { session } of sessions.values()) session.dispose();
process.exit(0);
