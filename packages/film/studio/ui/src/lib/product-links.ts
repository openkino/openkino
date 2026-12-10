import type { Language } from '@/i18n';

/** Public destinations used by the embedded timeline studio menu. */
export const PRODUCT_LINKS = {
  docs: 'https://openkino.app/docs/',
  github: 'https://github.com/openkino/openkino',
  feedback: 'https://github.com/openkino/openkino/issues/new/choose',
} as const;

export function communityChannels(_language: Language) {
  return [
    { id: 'discord', href: 'https://discord.gg/cH8pR3c5kM' },
    { id: 'github', href: 'https://github.com/openkino/openkino/discussions' },
  ] as const;
}

export const CREATOR_HANDLE = '';

export const CREATOR_CHANNELS: ReadonlyArray<{ id: 'rednote' | 'bilibili' | 'douyin' | 'instagram' | 'youtube'; href: string }> = [];
