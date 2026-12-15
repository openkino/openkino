export interface SkillResource {
  path: string;
  mime: string;
  role: string;
}
export interface CreativeSkillEntry {
  id: string;
  version: string;
  title: string;
  description: string;
  references: string[];
  resources?: SkillResource[];
  dependencies: string[];
}
export interface CreativeSkillRegistry {
  schemaVersion: number;
  pluginVersion: string;
  toolContract: string;
  skills: CreativeSkillEntry[];
}
export interface CreativeSkillSnapshot {
  skill: CreativeSkillEntry;
  files: Record<string, Buffer>;
  hashes: Record<string, string>;
  contentHash: string;
}
export class CreativeSkillFileError extends Error {
  code: string;
  constructor(code: string, message: string);
}
export function hashSkillBytes(bytes: string | Buffer): string;
export function registeredSkillFiles(skill: CreativeSkillEntry): string[];
export function validateCreativeSkillRegistry(registry: unknown): CreativeSkillRegistry;
export function readContainedSkillFile(root: string, relative: string): Promise<Buffer>;
export function readCreativeSkillRegistry(source: string): Promise<{ root: string; registry: CreativeSkillRegistry }>;
export function readCreativeSkillSnapshot(root: string, skill: CreativeSkillEntry): Promise<CreativeSkillSnapshot>;
