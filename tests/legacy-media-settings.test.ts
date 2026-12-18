import { it, expect } from 'vitest';
import { defaultConfig } from '../packages/shared/domain/domain';
import { textAdmission } from '../packages/shared/models/text-admission';
it('offers a way out of an unavailable model with incompatible media without authorizing generation', () => {
  const replacement = { ...defaultConfig('text'), provider: 'local_cli' as const, model: 'local/codex/text' };
  const original = { ...replacement, model: 'retired' };
  const media = [{ role: 'reference' as const, sourceNodeId: 'image', edgeId: 'edge', assetId: 'asset' }];
  expect(textAdmission(original, 'story', media)).toMatchObject({
    action: 'manage',
    code: 'unknown',
    canSubmit: false,
    selectable: false,
  });
  expect(textAdmission(original, 'story', [])).toMatchObject({ action: 'choose', canSubmit: false });
  expect(textAdmission(replacement, 'story', media)).toMatchObject({ action: 'manage', canSubmit: false });
  expect(textAdmission(replacement, 'story', [])).toMatchObject({ action: 'none', canSubmit: true });
});
