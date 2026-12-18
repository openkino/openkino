import { expect, it } from 'vitest';
import { interactionRenderer } from '../scripts/acceptance/phase-c.mjs';
import { spec, inventory } from '../scripts/acceptance/registry.mjs';

const interaction = spec.cases.find(c => c.id === 'R04-R14A');
const gpu = spec.cases.find(c => c.layer === 'GPU');
const software = {
  errors: [],
  blocked: [],
  viewport: spec.environment.viewportCssPx,
  dpr: spec.environment.dpr,
  gpu: { gpu_compositing: 'disabled_software', rasterization: 'disabled_software' },
};
const accelerated = { ...software, gpu: { gpu_compositing: 'enabled', rasterization: 'enabled' } };

it('keeps all cases on the reference Mac and requires acceleration there', () => {
  const plan = inventory().cases.filter(c => c.platform === 'darwin-arm64');
  expect(plan).toHaveLength(239);
  expect(plan.filter(c => c.hardware).map(c => c.id)).toEqual(spec.cases.filter(c => c.layer === 'GPU').map(c => c.id));
  for (const item of [interaction, gpu]) {
    expect(interactionRenderer(item, spec, software, 'darwin-arm64')).toBeNull();
    expect(interactionRenderer(item, spec, accelerated, 'darwin-arm64')).toBe('accelerated');
  }
});

it.each(['darwin-x64', 'linux-x64', 'win32-x64'])(
  'labels software interaction traces on %s without granting hardware credit',
  platform => {
    expect(interactionRenderer(interaction, spec, software, platform)).toBe('software');
    expect(interactionRenderer(gpu, spec, software, platform)).toBeNull();
    for (const patch of [
      { gpu: {} },
      { gpu: { ...software.gpu, rasterization: 'blocked' } },
      { dpr: 1 },
      { viewport: [800, 600] },
      { errors: ['crash'] },
      { blocked: ['external'] },
      { blocked: undefined },
    ]) {
      expect(interactionRenderer(interaction, spec, { ...software, ...patch }, platform)).toBeNull();
    }
  },
);
