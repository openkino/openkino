/** Bridge the existing desktop network configuration to native CLI children. */
export async function agentNetworkEnvironment(
  endpoint: string,
  resolveProxy: (url: string) => Promise<string>,
  inherited: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const env = { ...inherited };
  // Explicit HTTP(S) proxy configuration wins over the desktop/system configuration.
  // Do not let ALL_PROXY (often socks5://) suppress HTTP proxy resolution: undici's EnvHttpProxyAgent only honors HTTP(S)_PROXY.
  if (['HTTPS_PROXY', 'https_proxy'].some(key => env[key])) return env;
  const entries = (await resolveProxy(endpoint))
    .split(';')
    .map(entry => entry.trim())
    .filter(Boolean);
  if (!entries.length || entries.every(entry => entry === 'DIRECT')) return env;
  const httpEntry = entries.map(entry => /^(PROXY|HTTPS)\s+([^\s/]+:\d+)$/.exec(entry)).find(Boolean);
  if (!httpEntry) {
    if (env.ALL_PROXY || env.all_proxy) return env;
    throw new Error('当前系统代理类型无法用于 Claude CLI；请为应用配置 HTTP 或 HTTPS 代理');
  }
  env.HTTPS_PROXY = `${httpEntry[1] === 'HTTPS' ? 'https' : 'http'}://${httpEntry[2]}`;
  return env;
}

/** Minimal network-only environment for the embedded server and its CLI children.
 * A Finder/Dock launch doesn't inherit the terminal's proxy exports. Resolve the
 * same system configuration Electron uses, without copying ambient credentials.
 */
export async function embeddedAgentNetworkEnvironment(
  resolveProxy: (url: string) => Promise<string>,
  inherited: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const keys = [
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'ALL_PROXY',
    'NO_PROXY',
    'http_proxy',
    'https_proxy',
    'all_proxy',
    'no_proxy',
  ];
  const selected = Object.fromEntries(keys.filter(key => inherited[key]).map(key => [key, inherited[key]]));
  let env = await agentNetworkEnvironment('https://api.anthropic.com', resolveProxy, selected);
  if (!env.HTTPS_PROXY && !env.https_proxy) {
    env = await agentNetworkEnvironment('https://desktop.openkino.app', resolveProxy, env);
  }
  // Bun/Claude/undici use HTTPS_PROXY for external APIs; HTTP_PROXY also covers tools
  // fetching ordinary HTTP URLs. Keep any explicit protocol-specific value.
  const proxy = env.https_proxy || env.HTTPS_PROXY;
  if (proxy && !env.http_proxy && !env.HTTP_PROXY) env.HTTP_PROXY = proxy;
  // The backend, Canvas MCP, OAuth callbacks and local model gateways must not
  // take a trip through the VPN. Preserve the user's existing bypasses as well.
  const bypasses = [
    ...new Set(
      [env.NO_PROXY, env.no_proxy, 'localhost,127.0.0.1,::1'].filter(Boolean).flatMap(value =>
        value!
          .split(',')
          .map(part => part.trim())
          .filter(Boolean),
      ),
    ),
  ].join(',');
  env.NO_PROXY = bypasses;
  env.no_proxy = bypasses;
  return env;
}
