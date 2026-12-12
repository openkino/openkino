import { byokService } from '../../../../packages/shared/ipc/byok';
import { setOpenkinoCatalog, type OpenkinoCatalog } from '../../../../packages/shared/models/openkino-catalog';
import { byokFetch } from './byok-door';

export async function fetchOpenkinoCatalog(options: { apiKey: string; fetchImpl: typeof fetch }): Promise<OpenkinoCatalog> {
  const response = await byokFetch({ service: 'openkino', apiKey: options.apiKey, url: `${byokService('openkino').defaultBaseUrl}/models`, fetchImpl: options.fetchImpl, signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(await response.text());
  const catalog = await response.json() as OpenkinoCatalog;
  setOpenkinoCatalog(catalog);
  return catalog;
}
