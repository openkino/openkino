import { insertAreaSchema } from '../ipc/insert-intent';
import { z } from 'zod';
import { videoComparisonRequestSchema, videoComparisonStateSchema } from '../media/video-comparison';

const nodeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const canvasViewSchema = z
  .object({
    action: z
      .enum([
        'get_state',
        'select',
        'focus',
        'locate',
        'fit',
        'set_zoom',
        'set_options',
        'open_panel',
        'video_compare',
        'open_folder',
      ])
      .default('get_state'),
    comparison: videoComparisonRequestSchema.optional(),
    nodeIds: z.array(nodeId).max(50).optional(),
    zoom: z.number().finite().min(0.05).max(8).optional(),
    minimap: z.boolean().optional(),
    edges: z.boolean().optional(),
    snap: z.boolean().optional(),
    agentOpen: z.boolean().optional(),
    panel: z.enum(['search', 'assets', 'templates', 'elements', 'trash', 'favorites', 'edits']).nullable().optional(),
  })
  .strict();
export type CanvasViewRequest = z.infer<typeof canvasViewSchema>;
export function parseCanvasView(input: unknown): CanvasViewRequest {
  const request = canvasViewSchema.parse(input);
  const fields: Record<CanvasViewRequest['action'], string[]> = {
    get_state: [],
    select: ['nodeIds'],
    focus: ['nodeIds'],
    locate: ['nodeIds'],
    fit: [],
    video_compare: ['comparison'],
    set_zoom: ['zoom'],
    set_options: ['minimap', 'edges', 'snap', 'agentOpen'],
    open_panel: ['panel'],
    open_folder: ['nodeIds'],
  };
  const supplied = Object.keys(request).filter(key => key !== 'action');
  if (request.action === 'video_compare' && !request.comparison) throw Error('缺少同步视频比较请求');
  if (supplied.some(key => !fields[request.action].includes(key))) throw new Error('画布视图操作含不适用的参数');
  if (
    ['select', 'focus'].includes(request.action) &&
    (!request.nodeIds || new Set(request.nodeIds).size !== request.nodeIds.length)
  )
    throw new Error('必须提供不重复的 nodeIds');
  if (request.action === 'focus' && !request.nodeIds?.length) throw new Error('定位至少需要一个节点');
  if (request.action === 'open_folder' && (request.nodeIds?.length ?? 0) > 1)
    throw new Error('open_folder 最多提供一个文件夹 ID；不提供则回到画布');
  if (request.action === 'locate' && request.nodeIds?.length !== 1) throw new Error('locate 必须提供一个明确的节点 ID');
  if (
    (request.action === 'set_zoom' && request.zoom === undefined) ||
    (request.action === 'open_panel' && request.panel === undefined) ||
    (request.action === 'set_options' && !supplied.length)
  )
    throw new Error('画布视图操作缺少参数');
  return request;
}
export const canvasViewStateSchema = z
  .object({
    comparison: videoComparisonStateSchema.optional(),
    projectId: nodeId,
    selectedNodeIds: z.array(nodeId),
    insertionArea: insertAreaSchema.optional(),
    locatedNodeId: nodeId.optional(),
    viewingNodeId: nodeId
      .optional()
      .describe(
        'The node the user has open over the canvas right now (media preview, text document or edit timeline): what they are looking at while talking to you.',
      ),
    openFolder: z
      .object({ nodeId, title: z.string() })
      .strict()
      .nullable()
      .optional()
      .describe('The folder the canvas is inside; null at the board root.'),
    viewport: z
      .object({ x: z.number().finite(), y: z.number().finite(), zoom: z.number().finite().min(0.05).max(8) })
      .strict(),
    minimap: z.boolean(),
    edges: z.boolean(),
    snap: z.boolean(),
    minimapVisible: z
      .boolean()
      .optional()
      .describe(
        'Effective minimap visibility; minimap is the retained preference. Hidden or empty canvases do not display the minimap.',
      ),
    agentOpen: z.boolean().optional(),
    panel: canvasViewSchema.shape.panel.unwrap(),
  })
  .strict();
export type CanvasViewState = z.infer<typeof canvasViewStateSchema>;
export type CanvasViewHandler = (
  projectId: string,
  request: CanvasViewRequest,
  signal: AbortSignal,
) => Promise<CanvasViewState>;
