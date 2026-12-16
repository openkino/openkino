import { z } from 'zod';

export const desktopPowerCommandSchema = z.object({ action: z.enum(['status', 'enable', 'disable']) }).strict();
export type DesktopPowerCommand = z.infer<typeof desktopPowerCommandSchema>;
export interface DesktopPowerStatus {
  supported: boolean;
  enabled: boolean;
  systemSleepDisabled: boolean;
  /** Disabling our session must preserve an already-enabled system setting. */
  previouslyEnabled: boolean;
}
export interface DesktopPowerReceipt {
  state: 'active' | 'stopped' | 'failed';
  previouslyEnabled: boolean;
  error?: string;
}
