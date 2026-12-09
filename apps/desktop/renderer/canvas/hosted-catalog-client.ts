import { useSyncExternalStore } from 'react';
import { hostedCatalog, setHostedCatalog, subscribeHostedCatalog } from '../../../../packages/shared/models/hosted-catalog';

/** Boot: the catalog the main process cached from the last signed-in session. */
export async function loadHostedCatalog() {
  const { catalog } = await window.studio.platformCommand({ action: 'catalog' });
  setHostedCatalog(catalog);
}
/** Signed-in refresh; the main process persists the same payload for the next launch. */
export async function refreshHostedCatalog() {
  const result = await window.studio.platformCommand({ action: 'models' });
  setHostedCatalog(result.models);
  return result;
}
export const useHostedCatalog = () => useSyncExternalStore(subscribeHostedCatalog, hostedCatalog);
