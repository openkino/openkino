import type { GenerationConfig } from '../ipc/types';

export const MOCK_PROVIDER_ENABLED = import.meta.env?.DEV === true;
export const MODEL_UNAVAILABLE = [
  'This node’s previous model is unavailable. Choose another before generating.',
  '此节点原用的模型当前不可用。生成前请选择其他模型。',
] as const;
export const MOCK_PROVIDER_UNAVAILABLE = MODEL_UNAVAILABLE[1];
export const MOCK_TEXT_MODEL = 'Mock Text';

export function mockProviderIssue(
  provider: GenerationConfig['provider'] | undefined,
  locale = 'zh-CN',
): string | undefined {
  if (!MOCK_PROVIDER_ENABLED && provider === 'mock') return MODEL_UNAVAILABLE[locale === 'zh-CN' ? 1 : 0];
  return undefined;
}

export function assertMockProviderAvailable(provider: GenerationConfig['provider'] | undefined): void {
  const issue = mockProviderIssue(provider);
  if (issue) throw new Error(issue);
}
