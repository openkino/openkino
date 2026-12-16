import { openkinoCloud } from '../../../../packages/shared/ipc/openkino-cloud';
import { setOpenkinoCatalog, type OpenkinoCatalog } from '../../../../packages/shared/models/openkino-catalog';
import { openkinoFetch } from './openkino-cloud-request';

export async function fetchOpenkinoCatalog(options: {
  apiKey: string;
  fetchImpl: typeof fetch;
}): Promise<OpenkinoCatalog> {
  const response = await openkinoFetch({
    sessionToken: options.apiKey,
    url: `${openkinoCloud.defaultBaseUrl}/models`,
    fetchImpl: options.fetchImpl,
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(await response.text());
  const catalog = (await response.json()) as OpenkinoCatalog;
  setOpenkinoCatalog(catalog);
  return catalog;
}
