import type { AgentMessageAttachment } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { RuntimeContext } from './runtime';

// The formats model providers accept as image blocks; anything else is read by path.
const IMAGE_BLOCK_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

export const promptImages = (context: RuntimeContext) =>
  (context.attachments ?? []).filter(file => IMAGE_BLOCK_TYPES.has(file.mimeType));

// The abstract "user's language" rule lost to English Skills and tool results: after the first one, a Chinese turn
// switched to English for every progress update and the final answer (t1097 case 5). Name the language concretely,
// in that language, on every Chinese turn. Kana means Japanese, which the general rule covers.
const CHINESE_REPLY =
  '<reply_language>中文：本轮每一条进度更新和最终回复都用中文（跟随用户的简体或繁体），读到英文的 Skill 或工具结果之后也一样。</reply_language>';

const writesChinese = (text: string) =>
  /\p{Script=Han}/u.test(text) && !/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text);

/** `handoff` carries the chat's messages this agent has not seen (formatHandoff), ahead of the request they lead up to. */
export function promptText(text: string, context: RuntimeContext, handoff?: string) {
  const files = (context.attachments ?? []).filter(file => !IMAGE_BLOCK_TYPES.has(file.mimeType));
  const fileList = files.length
    ? `\n\n用户附加的文件：\n${files.map(file => `- ${file.name}: ${file.path}`).join('\n')}`
    : '';
  const language = writesChinese(text) ? `${CHINESE_REPLY}\n\n` : '';
  return `${handoff ? `${handoff}\n\n` : ''}${context.turnContext ? `${context.turnContext}\n\n` : ''}${language}${text}${fileList}`;
}

export function messageAttachments(context: RuntimeContext): { attachments?: AgentMessageAttachment[] } {
  return context.attachments?.length
    ? {
        attachments: context.attachments.map(({ name, mimeType, path, digest, attachmentId, data }, order) => ({
          name,
          mimeType,
          path,
          ...(digest ? { digest, attachmentId, order, size: Buffer.byteLength(data, 'base64') } : {}),
        })),
      }
    : {};
}
