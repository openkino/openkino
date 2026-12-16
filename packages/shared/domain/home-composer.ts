import { z } from 'zod';

export const homeNodeIdsSchema = z.array(z.string().min(1).max(200));
/** `name` names the new project; without it the task text does. */
export type HomeTaskOptions = { paths: string[]; name?: string };
