import { expect, it } from 'vitest';
import ELK from 'elkjs/lib/elk.bundled.js';
import { applyCommand, createNode, createProject } from '../packages/shared/domain/domain';
import { createAutoLayout, layoutFootprints } from '../packages/shared/domain/auto-layout';
import { canvasHtmlContent } from '../packages/shared/domain/canvas-html';
import { organizeSelection } from '../packages/shared/domain/canvas-shortcuts';

function board() {
  const page = createNode('html');
  page.html = { source: '<div style="height:1800px">Page</div>' };
  const project = createProject('Long webpage');
  project.nodes = [
    page,
    createNode('text'),
    createNode('image'),
    createNode('video'),
    createNode('text'),
    createNode('text'),
  ];
  return { project, page };
}

it('packs the live webpage footprint above documents without persisting a resize', async () => {
  const { project, page } = board();
  const layout = await layoutFootprints(
    project,
    async () => {
      throw new Error('unexpected offscreen load');
    },
    { [page.id]: { content: canvasHtmlContent(page.html!), width: page.width, height: 1830 } },
  );
  const arrange = async (input: typeof project) =>
    applyCommand(project, (await createAutoLayout(input, new ELK(), new Set(), undefined, 0.5)).command);
  const overlaps = (result: typeof project) => {
    const [first, ...others] = result.nodes;
    return others.filter(
      n =>
        n.x < first.x + first.width && first.x < n.x + n.width && n.y - 32 < first.y + 1830 && first.y < n.y + n.height,
    );
  };
  expect(overlaps(await arrange(project)).length).toBeGreaterThan(0);
  const result = await arrange(layout);
  expect(overlaps(result)).toEqual([]);
  expect(result.nodes[0].height).toBe(page.height);
});

it('remeasures stale widths and keeps selected documents clear of the webpage', async () => {
  const { project, page } = board();
  const layout = await layoutFootprints(
    project,
    async () => 1830,
    { [page.id]: { content: canvasHtmlContent(page.html!), width: page.width * 2, height: 320 } },
    {},
  );
  const command = organizeSelection(layout, {
    action: 'organize',
    scope: 'selection',
    nodeIds: project.nodes.map(n => n.id),
  });
  const result = applyCommand(project, command);
  expect(layout.nodes[0].height).toBe(1830);
  const [first, ...others] = result.nodes;
  for (const n of others) {
    expect(
      n.x >= first.x + first.width ||
        n.x + n.width <= first.x ||
        n.y - 32 >= first.y + 1830 ||
        n.y + n.height <= first.y - 32,
    ).toBe(true);
  }
  expect(result.nodes[0].height).toBe(page.height);
});
