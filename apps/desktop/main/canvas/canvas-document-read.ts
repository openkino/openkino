import { createHash } from 'node:crypto';
import { z } from 'zod';
import { ToolRecoveryError } from '../../../../packages/shared/ipc/agent-tool-errors';

/** Per-page wire budget; the agent picks the page size with `limit`. */
export const contentPageByteBudget = 512 * 1024;

export const contentPageSchema = z
  .object({
    field: z
      .enum(['text', 'composition', 'html'])
      .describe(
        'text is verbatim; composition and html are complete JSON documents. Concatenate page.text before JSON.parse.',
      ),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().positive().default(8000),
    expectedVersion: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    contentHash: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .superRefine((page, ctx) => {
    if (page.offset > 0 && (!page.expectedVersion || !page.contentHash))
      ctx.addIssue({
        code: 'custom',
        message:
          'Continuation pages require both expectedVersion and contentHash from the first page; restart at offset=0 after a conflict.',
      });
  });

/** Serialization is lossless. Offsets are UTF-16 code units, including split
 * surrogate pairs; concatenate page.text before decoding/parsing or UTF-8 encoding. */
export function readDocumentPage(
  content: unknown,
  version: string,
  input: z.infer<typeof contentPageSchema>,
  byteBudget = contentPageByteBudget,
) {
  if (input.expectedVersion && input.expectedVersion !== version)
    throw new ToolRecoveryError('VERSION_CONFLICT', '节点已变化；丢弃旧分页，从 offset=0 重新读取');
  if (content === undefined) throw Error(`节点没有 ${input.field}；请读取存在的字段`);
  const text = input.field === 'text' ? String(content) : JSON.stringify(content);
  const contentHash = createHash('sha256').update(text).digest('hex');
  if (input.contentHash && input.contentHash !== contentHash)
    throw new ToolRecoveryError('VERSION_CONFLICT', 'contentHash 已变化；丢弃旧分页，从 offset=0 重新读取');
  if (input.offset > text.length) throw Error(`offset 超出 totalLength=${text.length}`);
  // The caller chose `limit`; the page only shrinks to keep one response under
  // byteBudget (contentPageByteBudget for explicit pages). Escapes and CJK/emoji count as serialized UTF-8 bytes.
  let low = 0,
    high = Math.min(input.limit, text.length - input.offset);
  while (low < high) {
    const count = Math.ceil((low + high) / 2);
    if (Buffer.byteLength(JSON.stringify(text.slice(input.offset, input.offset + count))) <= byteBudget) low = count;
    else high = count - 1;
  }
  const end = input.offset + low;
  return {
    field: input.field,
    format: input.field === 'text' ? 'text' : 'json',
    offsetUnit: 'utf16',
    offset: input.offset,
    text: text.slice(input.offset, end),
    totalLength: text.length,
    totalBytes: Buffer.byteLength(text),
    contentHash,
    nextOffset: end < text.length ? end : null,
  };
}
