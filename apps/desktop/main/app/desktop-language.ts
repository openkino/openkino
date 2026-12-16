import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  desktopLanguageCommand,
  desktopLocale,
  type DesktopLanguage,
} from '../../../../packages/shared/ipc/desktop-language';
import { atomicWrite } from '../canvas/storage';

export async function openDesktopLanguage(
  root: string,
  _systemLanguages: readonly string[],
  publish: (state: DesktopLanguage) => void,
) {
  const file = path.join(root, 'settings', 'desktop-language.json');
  let locale: DesktopLanguage['locale'] = 'en';
  try {
    locale = desktopLocale.parse(JSON.parse(await fs.readFile(file, 'utf8')));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
  let pending = Promise.resolve();
  const read = (): DesktopLanguage => ({ locale });
  const command = async (input: unknown): Promise<DesktopLanguage> => {
    const request = desktopLanguageCommand.parse(input);
    if (request.action === 'read') return read();
    const write = pending.then(async () => {
      await atomicWrite(file, request.locale);
      if (locale === request.locale) return read();
      locale = request.locale;
      const state = read();
      publish(state);
      return state;
    });
    pending = write.then(
      () => undefined,
      () => undefined,
    );
    return write;
  };
  return { read, command };
}
