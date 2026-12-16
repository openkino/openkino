import { z } from 'zod';

/** In-app update state shared by the main process, renderer and Agent tools. */
export type AppUpdateState =
  | { kind: 'disabled'; reason: 'unpackaged' | 'no-feed' }
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'up-to-date'; checkedAt: string }
  /** A newer release is published on the website and must be downloaded manually (no in-app feed). */
  | { kind: 'available'; version: string; downloadUrl: string; manualOnly: true }
  | { kind: 'downloading'; version: string; percent: number }
  /** The zip is downloaded; Squirrel is verifying its signature and staging it. */
  | { kind: 'staging'; version: string }
  /** Staged by Squirrel: installs on restart (or on the next normal quit). */
  | { kind: 'ready'; version: string }
  | { kind: 'installing'; version: string }
  | { kind: 'error'; phase: 'check' | 'download' | 'install'; message: string; version?: string };

/** Outcome of the previous restart-to-update, judged on the next launch. */
export type AppUpdateInstallOutcome = {
  outcome: 'installed' | 'still-old' | 'other-version';
  fromVersion: string;
  targetVersion: string;
  runningVersion: string;
  initiatedAt: string;
};

export type AppUpdateSnapshot = {
  currentVersion: string;
  state: AppUpdateState;
  lastInstall?: AppUpdateInstallOutcome;
};

export const APP_UPDATE_EVENT = 'openkino:app-update';

export const appUpdateCommandSchema = z.object({ action: z.enum(['status', 'check', 'install']) }).strict();
export type AppUpdateCommand = z.infer<typeof appUpdateCommandSchema>;
