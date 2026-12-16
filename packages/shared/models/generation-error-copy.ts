import { desktopCopy } from '../i18n/desktop-copy';
import type { DesktopLocale } from '../ipc/desktop-language';

/** The provider's original text is always shown separately and verbatim. */
export type GenerationErrorCategory =
  | 'moderation'
  | 'credits'
  | 'auth'
  | 'rateLimit'
  | 'timeout'
  | 'invalidParams'
  | 'unknown'
  | 'upload'
  | 'login'
  | 'cancelled'
  | 'submissionUnknown';
export type GenerationErrorAction = 'settings' | 'account' | 'login' | 'references' | null;
export interface GenerationErrorDescription {
  category: GenerationErrorCategory;
  headline: string;
  billing?: string;
  charged: 'no' | 'unknown' | 'maybe';
  retry: 'useless' | 'ok' | 'check-first';
  action?: GenerationErrorAction;
  actionLabel?: string;
}

function providerName(text: string, provider: string | undefined, unnamed: string): string {
  const names: Array<[RegExp, string]> = [[/\bopenkino\b/i, 'OpenKino']];
  return (
    names.find(([pattern]) => pattern.test(text))?.[1] ??
    names.find(([pattern]) => pattern.test(provider ?? ''))?.[1] ??
    unnamed
  );
}

export function describeGenerationError(
  error?: string,
  provider?: string,
  locale: DesktopLocale = 'zh-CN',
): GenerationErrorDescription {
  const copy = desktopCopy(locale).generationError;
  const text = error ?? '';
  // The host's uncertain-handoff receipt outranks provider errors in its original-error suffix.
  if (
    /提交(?:结果|状态)(?:不明|未知|未确认)|请求可能已提交|勿直接再次点击生成|(?:不要|勿)(?:直接)?重新生成|请(?:先)?(?:恢复或)?核对原任务|可恢复查询原请求|结果未知.{0,30}(?:费用|扣费|计费)|submission[_\s-]?(?:unknown|uncertain)|unknown[_\s-]?submission/i.test(
      text,
    )
  ) {
    return {
      category: 'submissionUnknown',
      headline: copy.headlines.submissionUnknown,
      charged: 'maybe',
      retry: 'check-first',
    };
  }
  const upload =
    /上传.{0,30}(?:失败|出错)|(?:upload|uploading).{0,40}(?:fail|error)|(?:failed|error).{0,30}upload/i.test(text);
  const notSubmitted = /未提交|尚未提交|not[\s_-]+submitted|GENERATION_NOT_SUBMITTED/i.test(text) || upload;
  const charged = notSubmitted ? ('no' as const) : ('unknown' as const);
  const billing = notSubmitted ? copy.notSubmitted : copy.checkAccount;
  const result = (
    category: GenerationErrorCategory,
    retry: GenerationErrorDescription['retry'],
    action?: GenerationErrorAction,
  ): GenerationErrorDescription => {
    const headline =
      category === 'auth' ? copy.headlines.auth(providerName(text, provider, copy.provider)) : copy.headlines[category];
    return { category, headline, billing, charged, retry, ...(action ? { action, actionLabel: copy[action] } : {}) };
  };

  // The user stopped this run, so there is no provider failure to explain.
  if (/已停止等待|已取消本次|stopped waiting|cancelled this/i.test(text)) return result('cancelled', 'ok');
  // Explicit platform login notices outrank status codes; Unauthorized alone is provider auth.
  if (
    /未登录|尚未登录|请先登录|not[\s_-]+logged[\s_-]+in|login[\s_-]+required|sign[\s_-]+in[\s_-]+required/i.test(text)
  ) {
    return result('login', 'useless', 'login');
  }
  if (
    /unauthori[sz]ed|invalid[_\s-]?(?:api[_\s-]?)?key|api key|authentication|forbidden|permission denied|令牌|密钥|未授权|鉴权|(?:HTTP[\s_:-]*|\b)40[13]\b/i.test(
      text,
    )
  ) {
    return result('auth', 'useless', 'settings');
  }
  if (
    /insufficient|余额不足|积分不足|额度不足|额度已用尽|out of credits|quota exceeded|quota is exhausted|payment required|(?:HTTP[\s_:-]*|\b)402\b/i.test(
      text,
    )
  ) {
    return result('credits', 'useless', 'account');
  }
  if (
    /content[_\s-]?policy|moderation|safety|sensitive|prohibited|审核|敏感|违规|不合规|reject(?:ed)?\s+(?:the\s+)?(?:reference|image|input)|\bface\b|nsfw/i.test(
      text,
    )
  ) {
    return result('moderation', 'useless', 'references');
  }
  if (upload) return result('upload', 'ok', 'references');
  if (/rate[_\s-]?limit|too many requests|throttl|限流|请求过于频繁|(?:HTTP[\s_:-]*|\b)429\b/i.test(text)) {
    return result('rateLimit', 'ok');
  }
  if (
    /time(?:d)?[\s_-]?out|ETIMEDOUT|ECONNRESET|ENOTFOUND|ECONNREFUSED|network|fetch failed|socket hang up|超时|网络|连接|HTTP[\s_:-]*5\d\d\b|service unavailable|downstream/i.test(
      text,
    )
  ) {
    return result('timeout', 'ok');
  }
  if (
    /invalid[_\s-]?(?:param|request|argument|input)|bad request|unprocessable|validation|unsupported|参数|HTTP[\s_:-]*4(?:00|22)\b/i.test(
      text,
    )
  ) {
    return result('invalidParams', 'useless');
  }
  return result('unknown', 'ok');
}
