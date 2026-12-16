import type { Command } from '../ipc/types';
export type AnnotationImportCommand = Extract<Command, { type: 'set_node_annotation' }>;
export interface AnnotationImportRequest {
  projectId: string;
  operationId: string;
  commands: AnnotationImportCommand[];
}
export interface AnnotationImportReceipt {
  projectId: string;
  operationId: string;
  state: 'pending' | 'completed' | 'uncertain' | 'failed' | 'not_found';
  nodeIds: string[];
  revision?: number;
  recovered?: boolean;
  message?: string;
}
