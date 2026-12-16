import type { GenerationConfig } from '../ipc/types';

export const MOCK_PROVIDER_ENABLED = import.meta.env?.DEV === true;
export const MOCK_PROVIDER_UNAVAILABLE = '本地模拟仅在开发调试中可用，请切换模型。';
export const MOCK_TEXT_MODEL = 'Mock Text';

export function mockProviderIssue(provider: GenerationConfig['provider'] | undefined): string | undefined {
  if (!MOCK_PROVIDER_ENABLED && provider === 'mock') return MOCK_PROVIDER_UNAVAILABLE;
  return undefined;
}

export function assertMockProviderAvailable(provider: GenerationConfig['provider'] | undefined): void {
  const issue = mockProviderIssue(provider);
  if (issue) throw new Error(issue);
}
