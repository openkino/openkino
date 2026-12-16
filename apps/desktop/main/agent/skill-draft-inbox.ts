import { skillDraftPrompt } from '../../../../packages/shared/domain/skill-drafts';

export function createSkillDraftInbox() {
  let pending: { skillId: string; prompt: string } | undefined;
  return {
    offer(skillId: string): 'accepted' | 'unknown' {
      const prompt = skillDraftPrompt(skillId);
      if (prompt === undefined) return 'unknown';
      pending = { skillId, prompt };
      return 'accepted';
    },
    take() {
      const draft = pending;
      pending = undefined;
      return draft;
    },
  };
}
