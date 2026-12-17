import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { CONNECTORS, type ConnectorId, type ConnectorStatus } from '../../../../packages/shared/ipc/connectors';
import type { PermissionApprovalPayload } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { ApprovalDecision } from './approval-bridge';
import type { ProjectTurn } from './project-turn';
import type { RuntimeMcpServer } from './runtime';
import { ownLoopback } from '../app/own-loopback';

type Connector = { readonly id: ConnectorId; readonly name: string; readonly url: string; readonly homepage: string };
/** What one authorization leaves behind: the dynamically registered client, its tokens and the discovered servers. */
interface Grant {
  client?: OAuthClientInformationMixed;
  tokens?: OAuthTokens;
  expiresAt?: number;
  discovery?: OAuthDiscoveryState;
}

export interface ConnectorServiceOptions {
  /** Directory of the encrypted grants, one file per connector. */
  root: string;
  crypt: { encryptString(text: string): Buffer; decryptString(data: Buffer): string };
  openBrowser(url: string): Promise<void>;
  /** A permission card in the chat whose Agent made the call. */
  approve(chatId: string, payload: PermissionApprovalPayload): Promise<ApprovalDecision>;
  onChange?(): void;
  connectors?: readonly Connector[];
  fetch?: typeof fetch;
  authorizationTimeoutMs?: number;
}

/** The grant is gone or was refused on refresh: only the user can authorize again. */
class AuthorizationRequired extends Error {}
/** The user gave up on the browser authorization from OpenKino. */
class AuthorizationCancelled extends Error {}

const forwardedRequestHeaders = ['content-type', 'accept', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'];
const forwardedResponseHeaders = ['content-type', 'mcp-session-id', 'cache-control'];

/**
 * Remote MCP creative services for every Agent session. The main process owns the OAuth grant;
 * sessions reach each service through a loopback proxy that adds a fresh access token, so no Agent process holds a
 * provider credential and one authorization serves Claude, Codex, Antigravity and the cloud SDK alike. The proxy is also
 * the single gate for paid work: any tool the service does not mark read-only asks in the calling chat first.
 */
export function createConnectorService(options: ConnectorServiceOptions) {
  const connectors = options.connectors ?? CONNECTORS;
  const fetchFn = options.fetch ?? fetch;
  const grants = new Map<ConnectorId, Grant>();
  /** Not stored: an authorization in progress, a refresh the provider refused, and the last authorization error. */
  const transient = new Map<ConnectorId, { connecting?: boolean; expired?: boolean; error?: string }>();
  const catalogs = new Map<ConnectorId, Map<string, Tool>>();
  const refreshing = new Map<ConnectorId, Promise<string>>();
  type Session = { chatId: string; turn: ProjectTurn };
  const chatTokens = new Map<string, Session>();
  const alwaysAllowed = new Set<string>();
  /** Ends a browser authorization that is still waiting for its callback. */
  const cancels = new Map<ConnectorId, () => void>();
  let proxy: Promise<{ server: Server; host: string }> | undefined;

  const connector = (id: ConnectorId) =>
    connectors.find(item => item.id === id) ??
    (() => {
      throw new Error(`Unknown connector ${id}`);
    })();
  const grantFile = (id: ConnectorId) => path.join(options.root, `${id}.grant`);
  const loadGrant = async (id: ConnectorId): Promise<Grant> => {
    const cached = grants.get(id);
    if (cached) return cached;
    const data = await fs.readFile(grantFile(id)).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return undefined;
      throw error;
    });
    const grant: Grant = data ? JSON.parse(options.crypt.decryptString(data)) : {};
    grants.set(id, grant);
    return grant;
  };
  const saveGrant = async (id: ConnectorId, grant: Grant) => {
    grants.set(id, grant);
    await fs.mkdir(options.root, { recursive: true, mode: 0o700 });
    const temp = `${grantFile(id)}.${process.pid}.tmp`;
    await fs.writeFile(temp, options.crypt.encryptString(JSON.stringify(grant)), { mode: 0o600 });
    await fs.rename(temp, grantFile(id));
  };
  const changed = () => options.onChange?.();

  /** `interactive` is a browser authorization in progress; without it the provider can only refresh. */
  const provider = (
    id: ConnectorId,
    grant: Grant,
    interactive?: { redirectUrl: string; state: string; verifier: { value?: string } },
  ): OAuthClientProvider => {
    const registered = () => (grant.client as { redirect_uris?: string[] } | undefined)?.redirect_uris;
    const redirectUrl = interactive?.redirectUrl ?? registered()?.[0];
    if (!redirectUrl) throw new AuthorizationRequired(`${connector(id).name} has no registered client`);
    return {
      get redirectUrl() {
        return redirectUrl;
      },
      get clientMetadata() {
        return {
          client_name: 'OpenKino',
          redirect_uris: [redirectUrl],
          grant_types: ['authorization_code', 'refresh_token'],
          response_types: ['code'],
          token_endpoint_auth_method: 'none',
        };
      },
      state: () => {
        if (!interactive) throw new AuthorizationRequired(`${connector(id).name} needs browser authorization`);
        return interactive.state;
      },
      // A loopback port is chosen per authorization; a client registered for another port is registered again.
      clientInformation: () => (interactive && !registered()?.includes(redirectUrl) ? undefined : grant.client),
      saveClientInformation: async client => {
        grant.client = client;
        await saveGrant(id, grant);
      },
      tokens: () => grant.tokens,
      saveTokens: async tokens => {
        grant.tokens = tokens;
        grant.expiresAt = tokens.expires_in === undefined ? undefined : Date.now() + tokens.expires_in * 1000;
        await saveGrant(id, grant);
      },
      redirectToAuthorization: async url => {
        if (!interactive) throw new AuthorizationRequired(`${connector(id).name} needs browser authorization`);
        await options.openBrowser(url.toString());
      },
      saveCodeVerifier: value => {
        interactive!.verifier.value = value;
      },
      codeVerifier: () => interactive!.verifier.value!,
      // The SDK drops what the provider rejected (a refused refresh token, an unknown client) and runs the flow again.
      invalidateCredentials: async scope => {
        if (scope === 'all') {
          delete grant.client;
          delete grant.tokens;
          delete grant.expiresAt;
          delete grant.discovery;
        }
        if (scope === 'client') delete grant.client;
        if (scope === 'tokens') {
          delete grant.tokens;
          delete grant.expiresAt;
        }
        if (scope === 'discovery') delete grant.discovery;
        await saveGrant(id, grant);
      },
      discoveryState: () => grant.discovery,
      saveDiscoveryState: async state => {
        grant.discovery = state;
        await saveGrant(id, grant);
      },
    };
  };

  /** A token the service accepts now: refreshed a minute before it expires, or on demand after a 401. */
  const accessToken = async (id: ConnectorId, force = false): Promise<string> => {
    const grant = await loadGrant(id);
    if (!grant.tokens) throw new AuthorizationRequired(`${connector(id).name} is not connected`);
    if (!force && (grant.expiresAt === undefined || grant.expiresAt - 60_000 > Date.now()))
      return grant.tokens.access_token;
    let pending = refreshing.get(id);
    if (!pending) {
      pending = auth(provider(id, grant), { serverUrl: connector(id).url, fetchFn })
        .then(() => grant.tokens!.access_token)
        .catch(async error => {
          // A refused refresh leaves nothing to retry with; the user authorizes again from Settings.
          if (!(error instanceof AuthorizationRequired)) throw error;
          await saveGrant(id, { client: grant.client, discovery: grant.discovery });
          catalogs.delete(id);
          transient.set(id, { expired: true });
          changed();
          throw error;
        })
        .finally(() => refreshing.delete(id));
      refreshing.set(id, pending);
    }
    return pending;
  };

  const listTools = async (id: ConnectorId) => {
    const token = await accessToken(id);
    const client = new Client({ name: 'openkino-connectors', version: '1.0.0' });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(connector(id).url), {
        requestInit: { headers: { Authorization: `Bearer ${token}` } },
        fetch: fetchFn,
      }),
    );
    try {
      const tools = new Map<string, Tool>();
      let cursor: string | undefined;
      do {
        const page = await client.listTools(cursor ? { cursor } : {});
        for (const tool of page.tools) tools.set(tool.name, tool);
        cursor = page.nextCursor;
      } while (cursor);
      catalogs.set(id, tools);
      return tools;
    } finally {
      await client.close();
    }
  };
  const toolNamed = async (id: ConnectorId, name: string) =>
    (catalogs.get(id) ?? (await listTools(id))).get(name) ?? (await listTools(id)).get(name);

  /** Undefined lets the call through; a string is the refusal the Agent reads as the tool's result. */
  const gate = async ({ chatId, turn }: Session, item: Connector, params: { name: string; arguments?: unknown }) => {
    turn.assert(true);
    const tool = await toolNamed(item.id, params.name);
    turn.assert(true);
    if (tool?.annotations?.readOnlyHint === true) return undefined;
    const key = JSON.stringify([turn.identity.turnId, item.id, params.name]);
    if (alwaysAllowed.has(key)) return undefined;
    const decision = await options.approve(chatId, {
      toolName: `${item.name} · ${params.name}`,
      title: `${item.name}：${tool?.title ?? tool?.annotations?.title ?? params.name}`,
      description: `${item.name} 的远程工具，可能提交任务并消耗 ${item.name} 账户的积分。`,
      target: JSON.stringify(params.arguments ?? {}, null, 1).slice(0, 800),
      allowAlways: true,
      allowAdjust: true,
    });
    turn.assert(true);
    if (decision === 'always') {
      alwaysAllowed.add(key);
      return undefined;
    }
    if (decision === true) return undefined;
    if (typeof decision === 'object')
      return `用户没有批准，要求先调整：${decision.adjust}（未提交、未扣费，请按此调整后重新发起）`;
    return `用户拒绝了这次 ${item.name} 调用（未提交、未扣费）。不要自动重试，先问用户要怎么改。`;
  };

  const readBody = async (req: IncomingMessage) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk);
    return Buffer.concat(chunks);
  };
  const refusalResult = (id: unknown, text: string) =>
    JSON.stringify({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text }] } });

  /** A tool call can wait minutes on the user's approval and on the service. Like openkino_desktop, the response opens at
   * once as an SSE stream and keeps alive, so the Agent's request deadline never fires while the card is open. */
  const streamCall = async (
    res: ServerResponse,
    session: Session,
    item: Connector,
    message: { id: unknown; params: { name: string; arguments?: unknown } },
    forward: () => Promise<Response | string>,
  ) => {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' }).flushHeaders();
    const keepAlive = setInterval(() => res.write(': keep-alive\n\n'), 15_000);
    const event = (data: string) => res.end(`event: message\ndata: ${data}\n\n`);
    let upstream: Response | string;
    try {
      const refusal = await gate(session, item, message.params);
      if (refusal) {
        event(refusalResult(message.id, refusal));
        return;
      }
      upstream = await forward();
    } finally {
      clearInterval(keepAlive);
    }
    if (typeof upstream === 'string') {
      event(refusalResult(message.id, upstream));
      return;
    }
    if (upstream.headers.get('content-type')?.startsWith('text/event-stream')) {
      Readable.fromWeb(upstream.body as never)
        .on('error', error => res.destroy(error))
        .pipe(res);
      return;
    }
    const text = await upstream.text();
    event(upstream.ok ? text : refusalResult(message.id, `${item.name} 返回 HTTP ${upstream.status}：${text}`));
  };

  const handle = async (req: IncomingMessage, res: ServerResponse, host: string) => {
    const supplied = req.headers.authorization?.replace(/^Bearer /, '');
    const session = supplied ? chatTokens.get(supplied) : undefined;
    const match = /^\/([a-z0-9-]+)\/mcp$/.exec(req.url ?? '');
    const item = match ? connectors.find(candidate => candidate.id === match[1]) : undefined;
    // 403 rather than 401: a 401 would send the Agent's own MCP client looking for OAuth on this loopback address.
    if (!session || req.headers.host !== host || req.headers.origin) {
      res.writeHead(403).end();
      return;
    }
    if (!item) {
      res.writeHead(404).end();
      return;
    }
    const body = req.method === 'POST' ? await readBody(req) : undefined;
    const message = body ? JSON.parse(body.toString('utf8')) : undefined;
    if (Array.isArray(message)) {
      res.writeHead(400).end('JSON-RPC batches are not proxied');
      return;
    }
    const abort = new AbortController();
    // The Agent hung up mid-response (a cancelled call): stop the upstream request too.
    res.once('close', () => {
      if (!res.writableFinished) abort.abort();
    });
    const headers: Record<string, string> = {};
    for (const name of forwardedRequestHeaders) {
      const value = req.headers[name];
      if (typeof value === 'string') headers[name] = value;
    }
    const send = (token: string) => {
      session.turn.assert(true);
      return fetchFn(item.url, {
        method: req.method,
        headers: { ...headers, Authorization: `Bearer ${token}` },
        ...(body ? { body } : {}),
        signal: AbortSignal.any([abort.signal, session.turn.signal]),
      });
    };
    /** The service's response, or the text the Agent reads when the grant is gone. */
    const forward = async (): Promise<Response | string> => {
      try {
        const upstream = await send(await accessToken(item.id));
        if (upstream.status !== 401) return upstream;
        await upstream.body?.cancel();
        return await send(await accessToken(item.id, true));
      } catch (error) {
        if (!(error instanceof AuthorizationRequired)) throw error;
        return `${item.name} 授权已失效或未连接。请用户在 OpenKino 设置 → 创作服务 里重新连接 ${item.name}；不要索要 API key。`;
      }
    };
    if (message?.method === 'tools/call') {
      await streamCall(res, session, item, message, forward);
      return;
    }
    const upstream = await forward();
    if (typeof upstream === 'string') {
      if (message?.id !== undefined)
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(refusalResult(message.id, upstream));
      else res.writeHead(503).end(upstream);
      return;
    }
    const responseHeaders: Record<string, string> = {};
    for (const name of forwardedResponseHeaders) {
      const value = upstream.headers.get(name);
      if (value) responseHeaders[name] = value;
    }
    res.writeHead(upstream.status, responseHeaders);
    if (upstream.body)
      Readable.fromWeb(upstream.body as never)
        .on('error', error => res.destroy(error))
        .pipe(res);
    else res.end();
  };

  const listen = () =>
    (proxy ??= new Promise((resolve, reject) => {
      let host = '';
      const server = createServer((req, res) => {
        handle(req, res, host).catch(error => {
          // The proxy is the Agent's boundary with a remote service: its error goes back as the response, verbatim.
          if (res.headersSent) res.destroy(error);
          else res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' }).end(String(error?.message ?? error));
        });
      });
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        host = `127.0.0.1:${(server.address() as { port: number }).port}`;
        ownLoopback(`http://${host}`);
        resolve({ server, host });
      });
    }));

  /** Opens the provider's authorization in the browser and waits for its loopback callback. */
  const authorize = async (id: ConnectorId) => {
    const item = connector(id);
    const grant = await loadGrant(id);
    // Every browser authorization discovers again: the SDK stores a fallback (the MCP host as its own authorization
    // server) when the metadata fetch failed, and a cached fallback would fail every later attempt. It also registers
    // again: the callback port is new each time and a provider may hold the client to the redirect it registered with.
    delete grant.discovery;
    delete grant.client;
    const state = randomBytes(16).toString('hex');
    const callbackServer = createServer();
    await new Promise<void>((resolve, reject) => {
      callbackServer.once('error', reject);
      callbackServer.listen(0, '127.0.0.1', resolve);
    });
    const redirectUrl = `http://127.0.0.1:${(callbackServer.address() as { port: number }).port}/oauth/callback`;
    ownLoopback(redirectUrl);
    try {
      const code = new Promise<string>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${item.name} 授权超时：浏览器里没有完成授权`)),
          options.authorizationTimeoutMs ?? 600_000,
        );
        cancels.set(id, () => {
          clearTimeout(timer);
          reject(new AuthorizationCancelled());
        });
        callbackServer.on('request', (req, res) => {
          const url = new URL(req.url ?? '/', redirectUrl);
          // Anything else reaching the port (a favicon, a probe without the state) is not the callback.
          if (url.pathname !== '/oauth/callback' || url.searchParams.get('state') !== state) {
            res.writeHead(404).end();
            return;
          }
          const page = (text: string) =>
            res
              .writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
              .end(
                `<!doctype html><meta charset="utf-8"><title>OpenKino</title><body style="font:16px -apple-system,sans-serif;padding:48px">${text}</body>`,
              );
          clearTimeout(timer);
          const error = url.searchParams.get('error');
          if (error) {
            page(`${item.name} 没有授权。可以关闭这个页面。`);
            reject(
              new Error(
                `${item.name} 授权未完成：${error}${url.searchParams.get('error_description') ? ` ${url.searchParams.get('error_description')}` : ''}`,
              ),
            );
            return;
          }
          page(`${item.name} 已连接到 OpenKino，可以关闭这个页面回到 OpenKino。`);
          resolve(url.searchParams.get('code')!);
        });
      });
      // Cancel or timeout can settle the callback before the flow awaits it; the flow still sees the rejection below.
      code.catch(() => undefined);
      const interactive = { redirectUrl, state, verifier: {} as { value?: string } };
      const flow = provider(id, grant, interactive);
      if ((await auth(flow, { serverUrl: item.url, fetchFn })) === 'REDIRECT')
        await auth(flow, { serverUrl: item.url, authorizationCode: await code, fetchFn });
    } finally {
      cancels.delete(id);
      callbackServer.close();
      callbackServer.closeAllConnections();
    }
    // The grant is only reported connected once the service answers with its tool catalog.
    await listTools(id);
  };

  return {
    async list(): Promise<ConnectorStatus[]> {
      return Promise.all(
        connectors.map(async item => {
          const grant = await loadGrant(item.id);
          const pending = transient.get(item.id);
          return {
            id: item.id,
            name: item.name,
            homepage: item.homepage,
            kind: 'remote_mcp' as const,
            state: pending?.connecting
              ? 'connecting'
              : grant.tokens
                ? 'connected'
                : pending?.expired
                  ? 'expired'
                  : 'disconnected',
            ...(pending?.error ? { error: pending.error } : {}),
          };
        }),
      );
    },
    async connect(id: ConnectorId) {
      if (transient.get(id)?.connecting) throw new Error(`${connector(id).name} 正在授权，请在浏览器里完成`);
      const before = transient.get(id);
      transient.set(id, { connecting: true });
      changed();
      try {
        await authorize(id);
        transient.delete(id);
      } catch (error) {
        if (error instanceof AuthorizationCancelled) {
          transient.set(id, { expired: before?.expired });
          return;
        }
        transient.set(id, { expired: before?.expired, error: (error as Error).message });
        throw error;
      } finally {
        changed();
      }
    },
    /** Stops waiting for the browser; the service stays as it was before Connect. */
    cancel(id: ConnectorId) {
      cancels.get(id)?.();
    },
    async disconnect(id: ConnectorId) {
      const grant = await loadGrant(id);
      await saveGrant(id, { client: grant.client, discovery: grant.discovery });
      catalogs.delete(id);
      transient.delete(id);
      for (const key of alwaysAllowed) if (JSON.parse(key)[1] === id) alwaysAllowed.delete(key);
      changed();
    },
    /** A proxy token is usable only for the turn that requested it. */
    async sessionServers(turn: ProjectTurn): Promise<RuntimeMcpServer[]> {
      const connected = (await this.list()).filter(item => item.state === 'connected');
      if (!connected.length) return [];
      const { host } = await listen();
      turn.assert();
      const { chatId, turnId } = turn.identity;
      const token = randomBytes(32).toString('hex');
      chatTokens.set(token, { chatId, turn });
      turn.signal.addEventListener(
        'abort',
        () => {
          chatTokens.delete(token);
          for (const key of alwaysAllowed) if (JSON.parse(key)[0] === turnId) alwaysAllowed.delete(key);
        },
        { once: true },
      );
      return connected.map(item => ({
        name: item.id,
        url: `http://${host}/${item.id}/mcp`,
        headers: { Authorization: `Bearer ${token}` },
      }));
    },
    async close() {
      if (proxy) {
        const { server } = await proxy;
        server.close();
        server.closeAllConnections();
      }
    },
  };
}
export type ConnectorService = ReturnType<typeof createConnectorService>;
