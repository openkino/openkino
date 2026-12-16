import type { Messages } from '@lingui/core';
import type { AgentActivityMessageId } from './agent-activity.en';

export const agentActivityMessages = {
  'agentActivity.errorHide': ['隐藏详情'],
  'agentActivity.invalidInput.empty': ['参数有误，本次请求未执行，没有扣费。'],
  'agentActivity.invalidInput.summary': ['参数有误：', ['issues'], '。本次请求未执行，没有扣费。'],
  'agentActivity.invalidInput.whole': ['(整个请求)'],
  'agentActivity.invalidInput.field': [['field'], '：', ['problem']],
  'agentActivity.invalidInput.more': ['另有 ', ['count'], ' 处'],
  'agentActivity.invalidInput.missing': ['缺少必填字段'],
  'agentActivity.invalidInput.type': ['类型应为 ', ['type']],
  'agentActivity.invalidInput.keys': ['不认识的字段 ', ['keys'], '，请删除'],
  'agentActivity.invalidInput.minimum': [['kind'], '不能小于 ', ['limit']],
  'agentActivity.invalidInput.maximum': [['kind'], '不能大于 ', ['limit']],
  'agentActivity.invalidInput.count': ['数量'],
  'agentActivity.invalidInput.length': ['长度'],
  'agentActivity.invalidInput.value': ['取值'],
  'agentActivity.invalidInput.choices': ['只能是 ', ['values']],
  'agentActivity.invalidInput.union': ['不符合任何一种允许的参数组合，请对照该 action 的参数'],
  'agentActivity.invalidInput.pattern': ['格式不对（应为匹配 ', ['pattern'], '）'],
  'agentActivity.invalidInput.format': ['格式不对（应为 ', ['format'], '）'],
  'agentActivity.invalidInput.unknown': ['参数无效'],
  'agentActivity.errorShow': ['查看详情'],
  'agentActivity.failed': ['失败'],
  'agentActivity.failures': [['count'], ' 项失败'],
  'agentActivity.parallelTasks': ['并行任务 · ', ['count']],
  'agentActivity.subagentReport': ['子 Agent 报告'],
  'agentActivity.image': ['工具查看的图片'],
  'agentActivity.step.agent.runCommand': [
    ['state', 'select', { running: ['正在运行命令'], done: ['已运行命令'], other: ['运行命令'] }],
  ],
  'agentActivity.step.agent.readFile': [
    ['state', 'select', { running: ['正在读取文件'], done: ['已读取文件'], other: ['读取文件'] }],
  ],
  'agentActivity.step.agent.viewMedia': [
    ['state', 'select', { running: ['正在查看媒体文件'], done: ['已查看媒体文件'], other: ['查看媒体文件'] }],
  ],
  'agentActivity.step.agent.editFile': [
    ['state', 'select', { running: ['正在修改文件'], done: ['已修改文件'], other: ['修改文件'] }],
  ],
  'agentActivity.step.agent.writeFile': [
    ['state', 'select', { running: ['正在写入文件'], done: ['已写入文件'], other: ['写入文件'] }],
  ],
  'agentActivity.step.agent.searchFiles': [
    ['state', 'select', { running: ['正在查找文件'], done: ['已查找文件'], other: ['查找文件'] }],
  ],
  'agentActivity.step.agent.searchWeb': [
    ['state', 'select', { running: ['正在搜索网络'], done: ['已搜索网络'], other: ['搜索网络'] }],
  ],
  'agentActivity.step.agent.fetchPage': [
    ['state', 'select', { running: ['正在获取网页'], done: ['已获取网页'], other: ['获取网页'] }],
  ],
  'agentActivity.step.agent.loadSkill': [
    ['state', 'select', { running: ['正在加载技能'], done: ['已加载技能'], other: ['加载技能'] }],
  ],
  'agentActivity.step.agent.manageSkills': [
    ['state', 'select', { running: ['正在管理技能'], done: ['已管理技能'], other: ['管理技能'] }],
  ],
  'agentActivity.step.agent.findTools': [
    ['state', 'select', { running: ['正在查找可用工具'], done: ['已查找可用工具'], other: ['查找可用工具'] }],
  ],
  'agentActivity.step.agent.delegate': [
    [
      'state',
      'select',
      { running: ['正在交给子 Agent 处理'], done: ['已交给子 Agent 处理'], other: ['交给子 Agent 处理'] },
    ],
  ],
  'agentActivity.step.agent.checkBackground': [
    ['state', 'select', { running: ['正在查看后台任务'], done: ['已查看后台任务'], other: ['查看后台任务'] }],
  ],
  'agentActivity.step.agent.stopBackground': [
    ['state', 'select', { running: ['正在停止后台任务'], done: ['已停止后台任务'], other: ['停止后台任务'] }],
  ],
  'agentActivity.step.agent.askUser': [
    ['state', 'select', { running: ['正在征求你的意见'], done: ['已征求你的意见'], other: ['征求你的意见'] }],
  ],
  'agentActivity.step.agent.updateTodos': [
    ['state', 'select', { running: ['正在更新待办清单'], done: ['已更新待办清单'], other: ['更新待办清单'] }],
  ],
  'agentActivity.step.project.connect': [
    ['state', 'select', { running: ['正在连接项目'], done: ['已连接项目'], other: ['连接项目'] }],
  ],
  'agentActivity.step.project.list': [
    ['state', 'select', { running: ['正在查看项目'], done: ['已查看项目'], other: ['查看项目'] }],
  ],
  'agentActivity.step.project.create': [
    ['state', 'select', { running: ['正在新建项目'], done: ['已新建项目'], other: ['新建项目'] }],
  ],
  'agentActivity.step.project.release': [
    ['state', 'select', { running: ['正在断开项目连接'], done: ['已断开项目连接'], other: ['断开项目连接'] }],
  ],
  'agentActivity.step.project.openView': [
    [
      'state',
      'select',
      { running: ['正在在对话旁打开 OpenKino'], done: ['已在对话旁打开 OpenKino'], other: ['在对话旁打开 OpenKino'] },
    ],
  ],
  'agentActivity.step.project.confirm': [
    ['state', 'select', { running: ['正在提交你的确认'], done: ['已提交你的确认'], other: ['提交你的确认'] }],
  ],
  'agentActivity.step.project.readLanguage': [
    ['state', 'select', { running: ['正在查看界面语言'], done: ['已查看界面语言'], other: ['查看界面语言'] }],
  ],
  'agentActivity.step.project.setLanguage': [
    ['state', 'select', { running: ['正在切换界面语言'], done: ['已切换界面语言'], other: ['切换界面语言'] }],
  ],
  'agentActivity.step.project.renameCanvas': [
    ['state', 'select', { running: ['正在重命名画布'], done: ['已重命名画布'], other: ['重命名画布'] }],
  ],
  'agentActivity.step.chat.read': [
    [
      'state',
      'select',
      { running: ['正在查看其他 Agent 对话'], done: ['已查看其他 Agent 对话'], other: ['查看其他 Agent 对话'] },
    ],
  ],
  'agentActivity.step.chat.send': [
    [
      'state',
      'select',
      {
        running: ['正在给其他 Agent 对话发消息'],
        done: ['已给其他 Agent 对话发消息'],
        other: ['给其他 Agent 对话发消息'],
      },
    ],
  ],
  'agentActivity.step.chat.wait': [
    [
      'state',
      'select',
      { running: ['正在等待其他 Agent 对话'], done: ['已等待其他 Agent 对话'], other: ['等待其他 Agent 对话'] },
    ],
  ],
  'agentActivity.step.chat.stop': [
    [
      'state',
      'select',
      { running: ['正在停止其他 Agent 对话'], done: ['已停止其他 Agent 对话'], other: ['停止其他 Agent 对话'] },
    ],
  ],
  'agentActivity.step.chat.approvals': [
    [
      'state',
      'select',
      { running: ['正在查看待确认的卡片'], done: ['已查看待确认的卡片'], other: ['查看待确认的卡片'] },
    ],
  ],
  'agentActivity.step.chat.respondApproval': [
    ['state', 'select', { running: ['正在答复审批卡'], done: ['已答复审批卡'], other: ['答复审批卡'] }],
  ],
  'agentActivity.step.canvas.overview': [
    ['state', 'select', { running: ['正在读取画布'], done: ['已读取画布'], other: ['读取画布'] }],
  ],
  'agentActivity.step.canvas.search': [
    ['state', 'select', { running: ['正在搜索画布'], done: ['已搜索画布'], other: ['搜索画布'] }],
  ],
  'agentActivity.step.canvas.readNodes': [
    ['state', 'select', { running: ['正在读取节点详情'], done: ['已读取节点详情'], other: ['读取节点详情'] }],
  ],
  'agentActivity.step.canvas.view': [
    ['state', 'select', { running: ['正在调整画布视图'], done: ['已调整画布视图'], other: ['调整画布视图'] }],
  ],
  'agentActivity.step.canvas.createNode': [
    ['state', 'select', { running: ['正在新建节点'], done: ['已新建节点'], other: ['新建节点'] }],
  ],
  'agentActivity.step.canvas.updateNode': [
    ['state', 'select', { running: ['正在更新节点'], done: ['已更新节点'], other: ['更新节点'] }],
  ],
  'agentActivity.step.canvas.batchEdit': [
    ['state', 'select', { running: ['正在批量更新节点'], done: ['已批量更新节点'], other: ['批量更新节点'] }],
  ],
  'agentActivity.step.canvas.arrange': [
    ['state', 'select', { running: ['正在整理画布'], done: ['已整理画布'], other: ['整理画布'] }],
  ],
  'agentActivity.step.canvas.references': [
    ['state', 'select', { running: ['正在设置参考输入'], done: ['已设置参考输入'], other: ['设置参考输入'] }],
  ],
  'agentActivity.step.canvas.adoptVersion': [
    ['state', 'select', { running: ['正在切换素材版本'], done: ['已切换素材版本'], other: ['切换素材版本'] }],
  ],
  'agentActivity.step.canvas.plan': [
    ['state', 'select', { running: ['正在整理制作计划'], done: ['已整理制作计划'], other: ['整理制作计划'] }],
  ],
  'agentActivity.step.canvas.review': [
    ['state', 'select', { running: ['正在记录评审意见'], done: ['已记录评审意见'], other: ['记录评审意见'] }],
  ],
  'agentActivity.step.history.read': [
    ['state', 'select', { running: ['正在查看撤销记录'], done: ['已查看撤销记录'], other: ['查看撤销记录'] }],
  ],
  'agentActivity.step.history.undo': [
    ['state', 'select', { running: ['正在撤销一步'], done: ['已撤销一步'], other: ['撤销一步'] }],
  ],
  'agentActivity.step.history.redo': [
    ['state', 'select', { running: ['正在重做一步'], done: ['已重做一步'], other: ['重做一步'] }],
  ],
  'agentActivity.step.media.import': [
    ['state', 'select', { running: ['正在导入文件'], done: ['已导入文件'], other: ['导入文件'] }],
  ],
  'agentActivity.step.media.addToEdit': [
    [
      'state',
      'select',
      { running: ['正在把画布素材加入剪辑'], done: ['已把画布素材加入剪辑'], other: ['把画布素材加入剪辑'] },
    ],
  ],
  'agentActivity.step.media.download': [
    ['state', 'select', { running: ['正在从链接下载'], done: ['已从链接下载'], other: ['从链接下载'] }],
  ],
  'agentActivity.step.media.stage': [
    ['state', 'select', { running: ['正在准备本地副本'], done: ['已准备本地副本'], other: ['准备本地副本'] }],
  ],
  'agentActivity.step.media.inspect': [
    ['state', 'select', { running: ['正在检查素材'], done: ['已检查素材'], other: ['检查素材'] }],
  ],
  'agentActivity.step.media.skimVideo': [
    ['state', 'select', { running: ['正在浏览视频'], done: ['已浏览视频'], other: ['浏览视频'] }],
  ],
  'agentActivity.step.media.studyVideo': [
    ['state', 'select', { running: ['正在细看视频'], done: ['已细看视频'], other: ['细看视频'] }],
  ],
  'agentActivity.step.media.process': [
    ['state', 'select', { running: ['正在处理素材'], done: ['已处理素材'], other: ['处理素材'] }],
  ],
  'agentActivity.step.media.runSteps': [
    [
      'state',
      'select',
      { running: ['正在执行素材处理步骤'], done: ['已执行素材处理步骤'], other: ['执行素材处理步骤'] },
    ],
  ],
  'agentActivity.step.media.transcribe': [
    ['state', 'select', { running: ['正在转写语音'], done: ['已转写语音'], other: ['转写语音'] }],
  ],
  'agentActivity.step.media.captureWebpage': [
    ['state', 'select', { running: ['正在截取网页画面'], done: ['已截取网页画面'], other: ['截取网页画面'] }],
  ],
  'agentActivity.step.media.renderWebpage': [
    [
      'state',
      'select',
      { running: ['正在把网页渲染成视频'], done: ['已把网页渲染成视频'], other: ['把网页渲染成视频'] },
    ],
  ],
  'agentActivity.step.media.shareWebpage': [
    ['state', 'select', { running: ['正在分享网页'], done: ['已分享网页'], other: ['分享网页'] }],
  ],
  'agentActivity.step.connector.list': [
    ['state', 'select', { running: ['正在查看连接器'], done: ['已查看连接器'], other: ['查看连接器'] }],
  ],
  'agentActivity.step.connector.manage': [
    ['state', 'select', { running: ['正在管理连接器'], done: ['已管理连接器'], other: ['管理连接器'] }],
  ],
  'agentActivity.step.connector.driveList': [
    [
      'state',
      'select',
      {
        running: ['正在读取 Google Drive 文件'],
        done: ['已读取 Google Drive 文件'],
        other: ['读取 Google Drive 文件'],
      },
    ],
  ],
  'agentActivity.step.connector.driveImport': [
    [
      'state',
      'select',
      { running: ['正在从 Google Drive 导入'], done: ['已从 Google Drive 导入'], other: ['从 Google Drive 导入'] },
    ],
  ],
  'agentActivity.step.connector.driveUpload': [
    [
      'state',
      'select',
      { running: ['正在上传到 Google Drive'], done: ['已上传到 Google Drive'], other: ['上传到 Google Drive'] },
    ],
  ],
  'agentActivity.step.media.browser': [
    ['state', 'select', { running: ['正在使用浏览器'], done: ['已使用浏览器'], other: ['使用浏览器'] }],
  ],
  'agentActivity.step.media.fonts': [
    ['state', 'select', { running: ['正在准备字体'], done: ['已准备字体'], other: ['准备字体'] }],
  ],
  'agentActivity.step.media.multicam': [
    ['state', 'select', { running: ['正在同步多机位'], done: ['已同步多机位'], other: ['同步多机位'] }],
  ],
  'agentActivity.step.generate.media': [
    ['state', 'select', { running: ['正在发起生成'], done: ['已发起生成'], other: ['发起生成'] }],
  ],
  'agentActivity.step.generate.image': [
    ['state', 'select', { running: ['正在发起图片生成'], done: ['已发起图片生成'], other: ['发起图片生成'] }],
  ],
  'agentActivity.step.generate.video': [
    ['state', 'select', { running: ['正在发起视频生成'], done: ['已发起视频生成'], other: ['发起视频生成'] }],
  ],
  'agentActivity.step.generate.audio': [
    ['state', 'select', { running: ['正在发起音频生成'], done: ['已发起音频生成'], other: ['发起音频生成'] }],
  ],
  'agentActivity.step.generate.text': [
    ['state', 'select', { running: ['正在用模型撰写文本'], done: ['已用模型撰写文本'], other: ['用模型撰写文本'] }],
  ],
  'agentActivity.step.generate.previewPrompt': [
    ['state', 'select', { running: ['正在预览最终提示词'], done: ['已预览最终提示词'], other: ['预览最终提示词'] }],
  ],
  'agentActivity.step.generate.platform': [
    [
      'state',
      'select',
      { running: ['正在查看平台模型与积分'], done: ['已查看平台模型与积分'], other: ['查看平台模型与积分'] },
    ],
  ],
  'agentActivity.step.generate.voice': [
    ['state', 'select', { running: ['正在发起配音生成'], done: ['已发起配音生成'], other: ['发起配音生成'] }],
  ],
  'agentActivity.step.generate.customVoice': [
    ['state', 'select', { running: ['正在管理自定义声音'], done: ['已管理自定义声音'], other: ['管理自定义声音'] }],
  ],
  'agentActivity.step.generate.avatar': [
    ['state', 'select', { running: ['正在发起数字人视频'], done: ['已发起数字人视频'], other: ['发起数字人视频'] }],
  ],
  'agentActivity.step.generate.lipsync': [
    ['state', 'select', { running: ['正在发起口型同步'], done: ['已发起口型同步'], other: ['发起口型同步'] }],
  ],
  'agentActivity.step.generate.translate': [
    ['state', 'select', { running: ['正在发起视频翻译'], done: ['已发起视频翻译'], other: ['发起视频翻译'] }],
  ],
  'agentActivity.step.task.check': [
    ['state', 'select', { running: ['正在查看进度'], done: ['已查看进度'], other: ['查看进度'] }],
  ],
  'agentActivity.step.task.wait': [
    ['state', 'select', { running: ['正在等待任务完成'], done: ['已等待任务完成'], other: ['等待任务完成'] }],
  ],
  'agentActivity.step.task.cancel': [
    ['state', 'select', { running: ['正在取消任务'], done: ['已取消任务'], other: ['取消任务'] }],
  ],
  'agentActivity.step.editor.create': [
    ['state', 'select', { running: ['正在新建剪辑'], done: ['已新建剪辑'], other: ['新建剪辑'] }],
  ],
  'agentActivity.step.editor.list': [
    ['state', 'select', { running: ['正在列出剪辑'], done: ['已列出剪辑'], other: ['列出剪辑'] }],
  ],
  'agentActivity.step.editor.open': [
    ['state', 'select', { running: ['正在打开剪辑台'], done: ['已打开剪辑台'], other: ['打开剪辑台'] }],
  ],
  'agentActivity.step.editor.read': [
    ['state', 'select', { running: ['正在读取剪辑内容'], done: ['已读取剪辑内容'], other: ['读取剪辑内容'] }],
  ],
  'agentActivity.step.editor.library': [
    ['state', 'select', { running: ['正在浏览效果库'], done: ['已浏览效果库'], other: ['浏览效果库'] }],
  ],
  'agentActivity.step.editor.preview': [
    ['state', 'select', { running: ['正在预览时间线'], done: ['已预览时间线'], other: ['预览时间线'] }],
  ],
  'agentActivity.step.editor.check': [
    ['state', 'select', { running: ['正在导出前检查剪辑'], done: ['已导出前检查剪辑'], other: ['导出前检查剪辑'] }],
  ],
  'agentActivity.step.editor.analyze': [
    ['state', 'select', { running: ['正在分析素材'], done: ['已分析素材'], other: ['分析素材'] }],
  ],
  'agentActivity.step.editor.split': [
    ['state', 'select', { running: ['正在分割片段'], done: ['已分割片段'], other: ['分割片段'] }],
  ],
  'agentActivity.step.editor.tracks': [
    ['state', 'select', { running: ['正在编辑轨道'], done: ['已编辑轨道'], other: ['编辑轨道'] }],
  ],
  'agentActivity.step.editor.organize': [
    ['state', 'select', { running: ['正在更新剪辑工程'], done: ['已更新剪辑工程'], other: ['更新剪辑工程'] }],
  ],
  'agentActivity.step.editor.script': [
    ['state', 'select', { running: ['正在修改口播文稿'], done: ['已修改口播文稿'], other: ['修改口播文稿'] }],
  ],
  'agentActivity.step.editor.captions': [
    ['state', 'select', { running: ['正在编辑字幕'], done: ['已编辑字幕'], other: ['编辑字幕'] }],
  ],
  'agentActivity.step.editor.audio': [
    ['state', 'select', { running: ['正在处理音频'], done: ['已处理音频'], other: ['处理音频'] }],
  ],
  'agentActivity.step.editor.clipEffect': [
    ['state', 'select', { running: ['正在给片段加效果'], done: ['已给片段加效果'], other: ['给片段加效果'] }],
  ],
  'agentActivity.step.editor.recreation': [
    ['state', 'select', { running: ['正在制作复刻'], done: ['已制作复刻'], other: ['制作复刻'] }],
  ],
  'agentActivity.step.editor.pullFile': [
    ['state', 'select', { running: ['正在取出原始文件'], done: ['已取出原始文件'], other: ['取出原始文件'] }],
  ],
  'agentActivity.step.editor.export': [
    ['state', 'select', { running: ['正在导出视频'], done: ['已导出视频'], other: ['导出视频'] }],
  ],
  'agentActivity.step.editor.timeline': [
    [
      'state',
      'select',
      { running: ['正在修改时间线'], done: ['已做 ', ['count'], ' 处时间线修改'], other: ['修改时间线'] },
    ],
  ],
  'agentActivity.step.unknown': [
    ['state', 'select', { running: ['正在运行 ', ['name']], done: ['已运行 ', ['name']], other: [['name']] }],
  ],
  'agentActivity.summary.separator': [' · '],
  'agentActivity.summary.repeat': [['label'], ' ×', ['count']],
  'agentActivity.summary.more': ['另 ', ['count'], ' 项'],
  'agentActivity.summary.none': ['没有完成的步骤'],
} satisfies Record<AgentActivityMessageId, Messages[string]>;
