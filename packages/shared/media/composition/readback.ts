import { z } from 'zod';
import type { CompositionDocument } from './document';

export const compositionPageSchema = z
  .object({
    part: z.enum(['summary', 'shots', 'hits', 'looks', 'printPresets', 'energy', 'audio', 'graphics', 'timeMap']),
    offset: z.number().int().nonnegative().default(0),
    limit: z.number().int().positive().default(20),
    shotIndex: z.number().int().nonnegative().optional(),
  })
  .strict()
  .superRefine((page, ctx) => {
    if (page.part === 'timeMap' && page.shotIndex === undefined)
      ctx.addIssue({ code: 'custom', path: ['shotIndex'], message: 'timeMap 分页需要镜头索引' });
  });
/** A version accompanies every page at the tool boundary. Never silently
 * truncate a full document; callers explicitly request a collection page. */
export function compositionReadPage(doc: CompositionDocument | undefined, page: z.infer<typeof compositionPageSchema>) {
  if (!doc) return null;
  const { part, offset, limit } = page;
  const summary = {
    schemaVersion: doc.schemaVersion,
    width: doc.width,
    height: doc.height,
    fps: doc.fps,
    timeOffset: doc.timeOffset,
    seed: doc.seed,
    finish: doc.finish,
    effectSettings: doc.effectSettings,
    quality: doc.quality,
    counts: {
      shots: doc.shots.length,
      hits: doc.hits?.length ?? 0,
      looks: Object.keys(doc.looks ?? {}).length,
      printPresets: Object.keys(doc.printPresets ?? {}).length,
      energy: doc.energy?.length ?? 0,
      audio: doc.audio.length,
      graphics: doc.graphics.length,
    },
  };
  if (part === 'summary') return { ...summary, part, complete: false };
  if (part === 'timeMap' && !doc.shots[page.shotIndex!]) throw Error('合成镜头索引不存在');
  const collection =
    part === 'shots'
      ? doc.shots.map(({ timeMap, ...shot }, index) => ({ ...shot, index, timeMapPointCount: timeMap?.length ?? 0 }))
      : part === 'looks'
        ? Object.entries(doc.looks ?? {}).map(([name, look]) => ({ name, ...look }))
        : part === 'printPresets'
          ? Object.entries(doc.printPresets ?? {}).map(([name, preset]) => ({ name, ...preset }))
          : part === 'timeMap'
            ? (doc.shots[page.shotIndex!].timeMap ?? [])
            : (doc[part] ?? []);
  return {
    ...summary,
    part,
    offset,
    totalCount: collection.length,
    nextOffset: offset + limit < collection.length ? offset + limit : null,
    ...(part === 'timeMap' ? { shotIndex: page.shotIndex } : {}),
    items: collection.slice(offset, offset + limit),
    complete: false,
  };
}
