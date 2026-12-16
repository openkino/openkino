import { actionHelp } from './canvas-action-help.mjs';
import { schemaSelectors } from './canvas-schema-selectors.mjs';

// Search the live server's directory, never a cached or separate tool/schema list.
function selectors(tool) {
  const result = schemaSelectors(tool.inputSchema);
  return Object.keys(result).length ? { selectors: result } : {};
}

export function summarizeTools(tools, search) {
  const normalize = value => value.normalize('NFKC').toLowerCase();
  const terms = search === undefined ? [] : normalize(search).trim().split(/\s+/u).filter(Boolean);
  const ranked = tools
    .map(tool => {
      const meta = tool._meta?.['openkino/directory'];
      const description =
        typeof meta?.summary === 'string'
          ? meta.summary
          : (tool.description ?? '').split(/(?<=[.!?。！？])\s+/)[0].slice(0, 180);
      const category = typeof meta?.category === 'string' ? meta.category : 'other';
      const keywords = Array.isArray(meta?.keywords) ? meta.keywords.filter(x => typeof x === 'string') : [];
      const selected = selectors(tool);
      const named = [tool.name, category, description, ...keywords].map(normalize),
        selectorValues = Object.values(selected.selectors ?? {})
          .flat()
          .map(normalize);
      const fields = [...named, ...selectorValues];
      // An exact keyword outranks a tool that merely accepts the term as a parameter value.
      const score =
        terms.reduce(
          (sum, term) =>
            sum +
            Math.max(
              0,
              ...named.map(field => (field === term ? 10 : field.includes(term) ? 3 : 0)),
              ...selectorValues.map(field => (field === term ? 8 : field.includes(term) ? 3 : 0)),
            ),
          0,
        ) + (terms.length > 1 && fields.includes(normalize(search).trim()) ? 30 : 0);
      const matchedTerms = terms.filter(term => fields.some(field => field.includes(term)));
      return {
        entry: { name: tool.name, category, description, ...selected, ...(terms.length ? { matchedTerms } : {}) },
        score,
        matched: matchedTerms.length,
      };
    })
    .filter(item => !terms.length || item.matched > 0);
  if (terms.length)
    ranked.sort((a, b) => b.matched - a.matched || b.score - a.score || a.entry.name.localeCompare(b.entry.name));
  return {
    totalCount: tools.length,
    matchedCount: ranked.length,
    tools: ranked.map(item => item.entry),
    ...(terms.length ? { searchMode: 'ranked_keywords', queryTerms: terms } : {}),
    nextAction: ranked.length
      ? 'Capability-only questions: these summaries and exact selector values suffice; do not fetch full schemas or bind a project. For execution, --name TOOL --action VALUE selects an action/operation/kind; use the returned selectorField in arguments. --name TOOL gives the full reference. Prefer presets/batch; call --compact returns concise JSON.'
      : 'No keyword match. Try shorter Chinese/English keywords or tools --summary. No operation was executed.',
  };
}

// Task routes are recommendations, not a second catalog or argument contract.
// Filter through the supplied runtime tools so old/missing/new hosts stay honest.
const workflows = {
  editing: [
    '剪辑节点',
    '先 create_from_nodes 建剪辑节点；read_project 读回时间线，edit_item 编辑片段，edit_captions 编辑字幕，export 导出并 track_progress target=export 核对保存结果。多个节点时显式提供 editNodeId。',
    ['create_from_nodes', 'list_edits', 'read_project', 'edit_item', 'edit_captions', 'export', 'track_progress'],
  ],
  core: [
    '常用入口',
    '外部尚未连接时先发现窗口并精确连接；已有 bindingId 则复用。未知目标先 query，已知 ID 直接 read_nodes；已有参数可直接执行，无需重复查目录。',
    [
      'list_projects',
      'target_project',
      'canvas_query',
      'canvas_read_nodes',
      'canvas_get_context',
      'canvas_view',
      'canvas_manage_nodes',
      'canvas_edit_media',
      'create_from_nodes',
      'track_progress',
      'canvas_production_plan',
    ],
  ],
  image: [
    '图片编辑',
    '单项本地编辑用 edit_media；多项或明确多步用 run_steps。',
    ['canvas_inspect_media', 'canvas_edit_media', 'canvas_run_steps', 'canvas_adopt_media_version'],
  ],
  video: [
    '视频与剪辑',
    '普通剪辑用 create_from_nodes 建剪辑节点，再用原版时间线工具编辑；风格化 MV 的 MG、调色、混音、节拍与口型后期走 media-post 的 CompositionDocument + render_composition。overview 后按缺失片段 inspect；抽帧不等于完整审片或听审。',
    [
      'canvas_production_plan',
      'canvas_video_overview',
      'canvas_video_inspect',
      'create_from_nodes',
      'canvas_edit_media',
      'canvas_run_steps',
      'canvas_record_review',
    ],
  ],
  'media-post': [
    '风格化音视频后期',
    '普通剪辑与字幕用 create_from_nodes、edit_item、edit_captions；风格化合成先加载对应 openkino-* Skill 的方法/风格及模板、preset、参考图，再 canvas_platform action=media_runtime 核对本地能力。canvas_run_steps 的 analyze_audio 分析词时间/节拍（不是已通过口型验收），process_media 做安全滤镜处理；canvas_update_node 保存 CompositionDocument，render_composition 渲染预览/正片。复用 runId 读进度/结果，核对分析、预览画面与音轨，并与参考并排由用户验收；技术成功不等于风格或口型通过。这里不需要付费生成。',
    [
      'canvas_platform',
      'canvas_run_steps',
      'canvas_read_nodes',
      'canvas_update_node',
      'canvas_video_overview',
      'canvas_video_inspect',
      'canvas_inspect_media',
      'canvas_stage_assets',
      'canvas_import_files',
      'canvas_record_review',
    ],
  ],
  organize: [
    '画布整理',
    '整理/编号/复制先 manage_nodes 预览，再按回执提交；多字段用 batch_edit，单节点用 update_node。',
    [
      'canvas_query',
      'canvas_read_nodes',
      'canvas_manage_nodes',
      'canvas_batch_edit',
      'canvas_update_node',
      'canvas_create_node',
      'canvas_view',
      'canvas_set_references',
      'canvas_edit_history',
    ],
  ],
  generate: [
    '生成与批量运行',
    'generate_media 必须遵守既有授权。只提交一次，用 track_progress 阻塞等待终态事件或 get_task 读回任务；未知结果先查原回执，不自动重试。',
    ['canvas_generate_media', 'track_progress'],
  ],
  drawing: [
    '代码绘图',
    '新作品 save，已有作品局部 patch；动画经 composition + render_composition 渲染；保存和渲染仍遵守原有媒体权限。',
    ['canvas_generate_media', 'canvas_inspect_media'],
  ],
  recover: [
    '恢复与连接',
    '未知写入结果先用原 operationId 查 get_operation；版本回退和文档撤销是不同机制，禁止盲目重试/撤销。外部先精确发现并连接窗口。',
    ['track_progress', 'canvas_adopt_media_version', 'canvas_edit_history', 'list_projects', 'target_project'],
  ],
};
export function discoverTools(tools, args) {
  if (args.action === 'describe') {
    const tool = tools.find(tool => tool.name === args.name);
    if (!tool)
      return {
        error: 'UNKNOWN_TOOL',
        name: args.name,
        nextAction: 'Search the current directory. No operation executed.',
      };
    return args.toolAction
      ? actionHelp(tool, args.toolAction)
      : {
          detail: 'full',
          tools: [tool],
          nextAction: 'Use this exact schema with existing grants. This lookup did not execute the tool.',
        };
  }
  const workflow = args.workflow ?? (args.action === 'search' ? 'all' : 'core');
  const route = workflows[workflow];
  if (workflow !== 'all' && !route) return { error: 'UNKNOWN_WORKFLOW' };
  const byName = new Map(tools.map(tool => [tool.name, tool]));
  const available = route ? route[2].flatMap(name => (byName.has(name) ? [byName.get(name)] : [])) : tools;
  const summary = summarizeTools(available, args.query);
  const offset = args.offset ?? 0,
    limit = args.limit ?? 10;
  const page = summary.tools.slice(offset, offset + limit);
  return {
    ...summary,
    tools: page,
    workflow,
    catalogTotalCount: tools.length,
    offset,
    nextOffset: offset + page.length < summary.matchedCount ? offset + page.length : null,
    guidance: route?.[1],
    ...(args.action === 'list' && !args.workflow
      ? {
          workflows: Object.entries(workflows)
            .map(([id, [title, , names]]) => ({
              id,
              title,
              availableCount: names.filter(name => byName.has(name)).length,
            }))
            .concat([{ id: 'all', title: '完整目录（含兼容和新增工具）', availableCount: tools.length }]),
        }
      : {}),
    nextAction: page.length
      ? 'Capability questions can stop here. For execution use CLI tools --name TOOL --action VALUE. Reuse the actual selectorField. Follow nextOffset; no project read, binding or business operation occurred.'
      : 'No entries on this page/matching these keywords. Try shorter keywords, workflow=all or offset=0. No operation executed.',
  };
}
