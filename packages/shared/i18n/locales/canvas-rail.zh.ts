import type { Messages } from "@lingui/core";

// Canvas left rail (short names under each tool icon, group labels) and the empty-canvas guide.
export const canvasRailMessages = {
  "canvasRail.library": ["素材"],
  "canvasRail.templates": ["模板"],
  "canvasRail.favorites": ["收藏"],
  "canvasRail.subjects": ["主体"],
  "canvasRail.add": ["添加节点"],
  "canvasRail.search": ["搜索"],
  "canvasRail.history": ["资产库"],
  "canvasRail.trash": ["回收站"],
  "canvasRail.settings": ["设置"],
  "canvasRail.edits": ["剪辑"],
  "canvasRail.thisCanvas": ["本画布"],
  "canvasRail.resources": ["资源"],
  "canvasEmpty.doubleClick": ["双击画布"],
  "canvasEmpty.create": ["创建节点"],
  "canvasEmpty.import": ["导入本地素材"],
  "canvasEmpty.image": ["生成图片"],
  "canvasEmpty.video": ["生成视频"],
  "canvasEmpty.edit": ["视频剪辑"],
  "canvasEmpty.prompt": ["帮我做一个 10 秒的创意视频"],
  "canvasEmpty.send": ["发送给 Agent"],
} satisfies Messages;
