import path from 'node:path';
import { HistoryService } from '../../apps/desktop/main/canvas/history';
import { CanvasAgentTools } from '../../apps/desktop/main/agent/canvas-agent-tools';
import { defaultCanvasGrant } from '../../packages/shared/domain/canvas-agent';
import { hostedGenerationConfig } from '../../packages/shared/ipc/platform-generation';

const session = 'probe-operator';
const operationId = 'probe-write';

function toolsFor(store, generate) {
  return new CanvasAgentTools({
    store,
    generate,
    receiptRoot: path.join(store.root, 'receipts'),
    imageDefaults: () => hostedGenerationConfig('image'),
  });
}

export async function saveReceipt(store, projectId, nodeId, generate) {
  const tools = toolsFor(store, generate);
  const binding = tools.bind(
    {
      id: session,
      title: 'Probe',
      cwd: store.root,
      permissionMode: 'acceptEdits',
      canvasContext: { projectId, selectedNodeIds: [], access: 'edit', grant: defaultCanvasGrant(projectId, 'edit') },
    },
    { approve: async () => ({ allow: false }) },
    new AbortController().signal,
  );
  try {
    const result = await binding.call('canvas_update_node', { operationId, nodeId, patch: { text: 'A1' } });
    if (result.isError) throw new Error(result.content[0].text);
  } finally {
    binding.dispose();
    tools.disposeQueries();
  }
}

export async function manifest(store, project, generate) {
  const tools = toolsFor(store, generate);
  try {
    const history = await new HistoryService(store).query({ projectId: project.id, scope: 'current' });
    const receipt = await tools.backgroundProgress(session, project.id, { operationId }, new AbortController().signal);
    return {
      id: project.id,
      nodes: project.nodes.map(n => [n.id, n.title, n.text, n.popProjectPath ?? null]),
      references: project.edges.map(e => [e.source, e.target, e.role]),
      history: history.items.map(t => [
        t.sourceProjectId,
        t.taskId,
        t.nodeId,
        t.status,
        t.resultText ?? null,
        t.canResume,
      ]),
      receipt: [receipt.projectId, receipt.operationId, receipt.state],
    };
  } finally {
    tools.disposeQueries();
  }
}
