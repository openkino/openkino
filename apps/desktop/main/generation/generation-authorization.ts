import type { SettingsStore } from './providers';

/** Agent-initiated non-video AI: the Settings switch skips the question; "ask every time" asks on every call and never grants. */
export class NonVideoAuthorization {
  constructor(
    private settings: Pick<SettingsStore, 'generationApprovals'>,
    private confirmInHost: () => Promise<boolean>,
  ) {}

  /** `confirm` is the caller's own card (an Agent's approval in its chat); without one the host dialog asks. */
  async ensure(confirm: () => Promise<boolean> = this.confirmInHost): Promise<boolean> {
    return this.settings.generationApprovals().nonVideo || confirm();
  }
}

/** One operation asks once, however many technical parts it runs as (a long transcription is cut into parts). */
export function askOnce(ask: () => Promise<boolean>): () => Promise<boolean> {
  let consent: Promise<boolean> | undefined;
  return () => (consent ??= ask());
}
