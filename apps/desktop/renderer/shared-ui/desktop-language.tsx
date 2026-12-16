import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopMessageId } from '../../../../packages/shared/i18n/locales/desktop.en';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { desktopCopy } from '../../../../packages/shared/i18n/desktop-copy';
import type { DesktopLanguage } from '../../../../packages/shared/ipc/desktop-language';

const DesktopLanguageContext = createContext<DesktopLanguage | undefined>(undefined);
export const useDesktopLanguage = () => useContext(DesktopLanguageContext);
export const useDesktopCopy = () => desktopCopy(useDesktopLanguage()?.locale ?? 'en');

export function useDesktopMessage() {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  return useCallback(
    (id: DesktopMessageId, values?: Record<string, unknown>) => desktopMessage(locale, id, values),
    [locale],
  );
}

export function DesktopLanguageProvider({ children }: { children: ReactNode }) {
  const api = window.studio as typeof window.studio | undefined;
  const [state, setState] = useState<DesktopLanguage>();
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (!api) return;
    let active = true;
    let receivedUpdate = false;
    const unsubscribe = api.onDesktopLanguage(next => {
      receivedUpdate = true;
      setState(next);
    });
    void api.desktopLanguage({ action: 'read' }).then(
      next => {
        if (active && !receivedUpdate) setState(next);
      },
      cause => {
        if (active) setError(cause);
      },
    );
    return () => {
      active = false;
      unsubscribe();
    };
  }, [api]);
  const locale = state?.locale ?? 'en';
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  if (error)
    return (
      <div className='fatal' role='alert'>
        <h2>{desktopCopy(locale).workspaceFailed}</h2>
        <p>{String(error)}</p>
      </div>
    );
  if (api && !state) return null;
  return <DesktopLanguageContext.Provider value={state ?? { locale }}>{children}</DesktopLanguageContext.Provider>;
}
