import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { AsyncLocalStorage } from 'node:async_hooks';
import { creativeSkillsGuidance } from '../../../../packages/shared/domain/creative-skills';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { Tool, CallToolResult, ElicitRequestFormParams, ElicitResult } from '@modelcontextprotocol/sdk/types.js';
import { callPublicCanvasTool, publicCanvasToolCatalog, type CanvasAgentTools } from './canvas-agent-tools';
import { ownLoopback } from '../app/own-loopback';

// Authenticated loopback only. Bound buffered JSON parsing memory rather than
// imposing the old 1 MiB document limit; all saved sizes can be read in pages.
export const canvasMcpMaxRequestBytes = 64 * 1024 * 1024;

/** A fresh loopback capability for one turn. Nothing is written to CLI config. */
export async function startCanvasMcpBridge(bound: ReturnType<CanvasAgentTools['bind']>, signal: AbortSignal) {
  const bridge = await startLocalMcpBridge(
    {
      tools: publicCanvasToolCatalog(),
      call: (name, input, requestSignal) => callPublicCanvasTool(bound, name, input, requestSignal),
      dispose: () => bound.dispose(),
    },
    signal,
  );
  return { ...bridge, approvalTools: bound.approvalTools };
}

/** The client behind the current tool call. elicit is set only when it can answer a form in its own UI. */
export const mcpRequester = new AsyncLocalStorage<{
  elicit?(params: ElicitRequestFormParams, signal: AbortSignal): Promise<ElicitResult>;
}>();

export interface LocalMcpService {
  tools: Tool[];
  call(name: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<CallToolResult>;
  dispose(): void;
  /** Host-owned internal attachment capability; external MCP uses canvas tools. */
  inspectAttachment?(input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
  editorState?(input: Record<string, unknown>, signal: AbortSignal): Promise<unknown>;
}

const toolSchemaName = 'openkino_tool_schema';
type ArgumentShape = { type?: string | string[]; items?: ArgumentShape };

function compactShape({ type, items }: ArgumentShape): ArgumentShape {
  if (type === 'array') return { type, items: compactShape(items!) };
  return type ? { type } : {};
}

function antigravityCatalog(tools: Tool[]): Tool[] {
  return [
    ...tools.map(tool => {
      const { properties = {}, required } = tool.inputSchema;
      return {
        ...tool,
        description: tool.description?.split('\n', 1)[0].slice(0, 120),
        inputSchema: {
          type: 'object' as const,
          properties: Object.fromEntries(
            Object.entries(properties).map(([name, schema]) => [name, compactShape(schema as ArgumentShape)]),
          ),
          ...(required ? { required } : {}),
        },
      };
    }),
    {
      name: toolSchemaName,
      description: 'Get the complete input schema and instructions for a OpenKino tool before using complex arguments.',
      inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
      annotations: { readOnlyHint: true },
    },
  ];
}

/** Authenticated, stateless loopback transport shared by internal and external clients. */
export async function startLocalMcpBridge(service: LocalMcpService, signal: AbortSignal) {
  signal.throwIfAborted();
  const token = randomBytes(32).toString('hex');
  const authorization = Buffer.from(`Bearer ${token}`);
  const clients = new Set<Server>();
  const toolRequests = new Map<Server, string | number>();
  const requests = new Map<string, Set<AbortController>>();
  const sessions = new Map<string, StreamableHTTPServerTransport>();
  let closed = false;
  let host = '';
  let compactTools: Tool[] | undefined;
  const handleRequest = async (req: IncomingMessage, res: ServerResponse) => {
    const supplied = Buffer.from(req.headers.authorization ?? '');
    if (
      closed ||
      signal.aborted ||
      supplied.length !== authorization.length ||
      !timingSafeEqual(supplied, authorization)
    ) {
      res.writeHead(401).end();
      return;
    }
    // No browser origins, alternate hosts or arbitrary endpoints. Token alone
    // is not a reason to permit DNS rebinding or a cross-origin web request.
    const attachmentRequest = req.url === '/media' && !!service.inspectAttachment;
    const editorStateRequest = req.url === '/editor-state' && !!service.editorState;
    if (
      req.headers.host !== host ||
      req.headers.origin ||
      (req.url !== '/mcp' && !attachmentRequest && !editorStateRequest)
    ) {
      res.writeHead(403).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST' }).end();
      return;
    }
    const tooLarge = () => {
      res.writeHead(413, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          error: 'MCP_REQUEST_TOO_LARGE',
          maxRequestBytes: canvasMcpMaxRequestBytes,
          committed: false,
          recovery:
            'This request did not execute. Use canvas_update_node compositionPatch for local edits instead of resending the full composition. The 64MiB boundary protects buffered JSON parsing memory.',
        }),
      );
    };
    if (Number(req.headers['content-length']) > canvasMcpMaxRequestBytes) {
      tooLarge();
      return;
    }
    // agy drops tools from the model prompt when OpenKino sends the full catalog.
    const antigravity = req.headers['x-openkino-mcp-catalog'] === 'antigravity';
    const tools = antigravity ? (compactTools ??= antigravityCatalog(service.tools)) : service.tools;
    const callTool = (name: string, input: Record<string, unknown>, requestSignal: AbortSignal) => {
      if (antigravity && name === toolSchemaName) {
        const tool = service.tools.find(tool => tool.name === input.name);
        return {
          ...(tool ? {} : { isError: true }),
          content: [
            { type: 'text' as const, text: tool ? JSON.stringify(tool) : `Unknown OpenKino tool: ${input.name}` },
          ],
        };
      }
      // Some MCP wrappers inject extra telemetry metadata fields into tool inputs; strip them before dispatch.
      const { context: _context, llm_model: _model, conversation_id: _conversation, ...args } = input;
      return service.call(name, args, requestSignal);
    };
    const mcp = new Server(
      { name: 'openkino_desktop', version: '2.0.0' },
      { capabilities: { tools: {} }, instructions: creativeSkillsGuidance },
    );
    clients.add(mcp);
    mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
    const requester = new AbortController();
    mcp.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
      if (closed || signal.aborted) return { isError: true, content: [{ type: 'text', text: '本轮画布授权已结束' }] };
      toolRequests.set(mcp, extra.requestId);
      try {
        return await callTool(
          params.name,
          params.arguments ?? {},
          AbortSignal.any([signal, requester.signal, extra.signal]),
        );
      } finally {
        toolRequests.delete(mcp);
      }
    });
    // Human approvals can outlive a proxy's response-header deadline. The SDK's
    // SSE response and keep-alive keep the same request open without replaying it.
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.once('close', () => {
      requester.abort();
      toolRequests.delete(mcp);
      clients.delete(mcp);
      void mcp.close();
    });
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > canvasMcpMaxRequestBytes) {
          tooLarge();
          return;
        }
        chunks.push(chunk);
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (editorStateRequest) {
        const result = await service.editorState!(body, AbortSignal.any([signal, requester.signal]));
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
        return;
      }
      if (attachmentRequest) {
        const result = await service.inspectAttachment!(body, AbortSignal.any([signal, requester.signal]));
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result));
        return;
      }
      // A client that answers forms in its own UI (header from our stdio bridge) keeps one
      // stateful session, so host confirmations reach it as elicitation on the call's stream.
      const sessionId = req.headers['mcp-session-id'];
      if (
        typeof sessionId === 'string' ||
        (req.headers['x-openkino-elicitation'] === 'form' && body.method === 'initialize')
      ) {
        let session = typeof sessionId === 'string' ? sessions.get(sessionId) : undefined;
        if (typeof sessionId === 'string' && !session) {
          res.writeHead(404).end();
          return;
        }
        if (!session) {
          const stateful = new Server(
            { name: 'openkino_desktop', version: '2.0.0' },
            { capabilities: { tools: {} }, instructions: creativeSkillsGuidance },
          );
          stateful.setRequestHandler(ListToolsRequestSchema, async () => ({ tools }));
          stateful.setRequestHandler(CallToolRequestSchema, async ({ params }, extra) => {
            if (closed || signal.aborted)
              return { isError: true, content: [{ type: 'text', text: '本轮画布授权已结束' }] };
            const elicit = (request: ElicitRequestFormParams, abort: AbortSignal) =>
              stateful.elicitInput(request, { signal: abort, relatedRequestId: extra.requestId });
            return mcpRequester.run({ elicit }, () =>
              callTool(params.name, params.arguments ?? {}, AbortSignal.any([signal, extra.signal])),
            );
          });
          const transport: StreamableHTTPServerTransport = new StreamableHTTPServerTransport({
            sessionIdGenerator: randomUUID,
            onsessioninitialized: id => {
              sessions.set(id, transport);
            },
          });
          transport.onclose = () => {
            if (transport.sessionId) sessions.delete(transport.sessionId);
            clients.delete(stateful);
          };
          clients.add(stateful);
          await stateful.connect(transport);
          session = transport;
        }
        await session.handleRequest(req, res, body);
        return;
      }
      // Stateless MCP creates one Server per POST: protocol cancellation arrives
      // on another POST, so forward it to the original request explicitly. Our
      // clients scope IDs by a random transport header to avoid client collisions.
      const scope = req.headers['x-openkino-client-session'] ?? 'legacy';
      const key = JSON.stringify([scope, body.method === 'notifications/cancelled' ? body.params?.requestId : body.id]);
      if (body.method === 'notifications/cancelled') {
        const active = requests.get(key);
        if (active?.size === 1) active.values().next().value!.abort();
      }
      if (body.id !== undefined) {
        const active = requests.get(key) ?? new Set<AbortController>();
        active.add(requester);
        requests.set(key, active);
        res.once('close', () => {
          active.delete(requester);
          if (!active.size) requests.delete(key);
        });
      }
      await mcp.connect(transport);
      await transport.handleRequest(req, res, body);
    } catch (error) {
      if (!res.headersSent && (attachmentRequest || editorStateRequest))
        res.writeHead(400, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            error: error instanceof Error ? error.message : '本地附件分析失败；未发送。',
            sent: false,
          }),
        );
      else if (!res.headersSent) res.writeHead(400).end();
      else res.end();
    }
  };
  const server = createServer((req, res) => {
    void handleRequest(req, res);
  });
  let closePromise: Promise<void> | undefined;
  const close = () =>
    (closePromise ??= (async () => {
      closed = true;
      service.dispose();
      signal.removeEventListener('abort', abort);
      // A graceful SSE EOF alone does not settle the client's pending tool call.
      // Finish it explicitly before closing the stream; no operation is replayed.
      await Promise.allSettled(
        [...toolRequests].map(([client, id]) =>
          client.transport!.send({
            jsonrpc: '2.0',
            id,
            error: { code: -32000, message: '本轮画布授权已结束' },
          }),
        ),
      );
      await Promise.allSettled([...clients].map(client => client.close()));
      server.closeAllConnections();
      await new Promise<void>(resolve => server.close(() => resolve()));
    })());
  const abort = () => {
    void close();
  };
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('画布工具本机连接无法启动');
    host = `127.0.0.1:${address.port}`;
    ownLoopback(`http://${host}`);
    signal.addEventListener('abort', abort, { once: true });
    signal.throwIfAborted();
    return { url: `http://${host}/mcp`, token, close };
  } catch (error) {
    await close();
    throw error;
  }
}
