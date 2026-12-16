import { z } from 'zod';
import { doodleMarksSchema } from './image-doodle';
import type { DoodleMark } from './image-doodle';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const annotationSaveSourceSchema = z.object({ projectId: id, nodeId: id, assetId: id }).strict();
export const annotationSaveCommitSchema = annotationSaveSourceSchema
  .extend({ expectedVersion: z.string().regex(/^[a-f0-9]{64}$/), operationId: id, marks: doodleMarksSchema })
  .strict();
export const annotationSaveStatusSchema = z.object({ projectId: id, nodeId: id, operationId: id }).strict();
export const annotationSaveToolSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('read'), nodeId: id }).strict(),
  z.object({ action: z.enum(['status', 'cancel', 'acknowledge']), nodeId: id, operationId: id }).strict(),
]);
export type AnnotationSaveSource = z.infer<typeof annotationSaveSourceSchema>;
export type AnnotationSaveCommit = Omit<z.infer<typeof annotationSaveCommitSchema>, 'marks'> & { marks: DoodleMark[] };
export type AnnotationSaveStatus = z.infer<typeof annotationSaveStatusSchema>;
export interface AnnotationSaveResult {
  state: 'completed' | 'failed' | 'uncertain' | 'pending' | 'not_found';
  nodeIds?: string[];
  message?: string;
}
export interface AnnotationSaveInfo extends AnnotationSaveSource {
  expectedVersion: string;
  pendingSave?: AnnotationSaveStatus & { result: AnnotationSaveResult };
}
