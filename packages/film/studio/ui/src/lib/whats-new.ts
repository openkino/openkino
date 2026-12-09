/**
 * What this release brings, said to the person after an update, in every language Studio speaks (a release without them
 * all does not compile), grouped as new, improved and fixed. Only this release's: the dialog tells what the version now
 * running brings, and the changelog on GitHub keeps every release's.
 *
 * Written when a release is made (the "Version packages" pull request), in place of the release before's: the
 * changesets say everything that changed, for the changelog; these say every change a person would notice, in their
 * words, one line each (at most 24). A version without them fails the tests (whats-new.test.ts), so that pull request
 * cannot be merged until they are written.
 *
 * After an update they appear once (Studio's prefs keep `seenVersion`). A new install shows none: there is nothing it
 * was updated from.
 */
import type { Language } from '@/i18n';

export type NoteKind = 'new' | 'improved' | 'fixed';
export interface ReleaseNote { kind: NoteKind; text: string }
export interface ReleaseNotes { version: string; date: string; notes: Record<Language, ReleaseNote[]> }

export const RELEASE: ReleaseNotes = {
  "version": "0.4.1",
  "date": "2026-11-19",
  "notes": {
    "en": [
      {
        "kind": "new",
        "text": "Mark a timeline range with I and O or the Time Range menu, then export just that range."
      },
      {
        "kind": "new",
        "text": "Stop a task and continue with the selected model. Switch agents to pass the request and saved progress to the next agent in the same conversation."
      },
      {
        "kind": "improved",
        "text": "Drag a clip onto the center of another to preview a replacement, then confirm it. Drop by an edge to insert, and use the timeline boundary to collapse track controls."
      },
      {
        "kind": "improved",
        "text": "Linked clips follow the main track during a drag. Selecting a marker previews its frame, and playback starts from the marker."
      },
      {
        "kind": "improved",
        "text": "Library menus open the first Community subcategory and mark media already on the timeline."
      },
      {
        "kind": "improved",
        "text": "Turn off music or sound-effect generation in Services. OpenFilm keeps track of paid requests whose outcomes are uncertain so it can recover them."
      },
      {
        "kind": "improved",
        "text": "Long films open and scrub more smoothly. Studio can use playback copies for hard-to-decode footage and restores the preview when moving between editors."
      },
      {
        "kind": "improved",
        "text": "Drag the playhead to preview available frames. Releasing it prioritizes the selected position, and cached frames can appear while a slower chapter opens."
      },
      {
        "kind": "fixed",
        "text": "Play can start from a cached frame after a jump. Studio prepares upcoming pages earlier and keeps the last picture visible while the preview catches up, without the loading message."
      },
      {
        "kind": "improved",
        "text": "Exports keep the timeline as it was when queued. Progress shows the current stage, including mixing, muxing and saving."
      },
      {
        "kind": "fixed",
        "text": "The chat stays steady as processing, commands and replies come in. The conversation title opens history and new-chat actions."
      },
      {
        "kind": "fixed",
        "text": "OpenFilm retries interrupted model requests and shows connection details if a request fails. Studio can reconnect after a failed restart and copy diagnostics while disconnected."
      },
      {
        "kind": "fixed",
        "text": "On Windows, closing the window while a task, export or generation is running minimizes it. Installer updates protect projects and media."
      },
      {
        "kind": "fixed",
        "text": "The project list can recover from a damaged index, and personal assets can move with the projects folder."
      },
      {
        "kind": "fixed",
        "text": "Doubao has more voice previews. Seedream sends small reference images directly, and completed media failures stop polling."
      }
    ],
    "zh-CN": [
      {
        "kind": "new",
        "text": "用 I、O 或「时间区域」菜单选定片段，只导出标记的时间范围。"
      },
      {
        "kind": "new",
        "text": "停止任务后可用当前选择的模型继续。切换智能体时，原请求和已记录的进度会交给新智能体，在同一轮接着做。"
      },
      {
        "kind": "improved",
        "text": "把片段拖到另一个片段中间可预览并确认替换，拖到边缘可插入。也可以从时间轴边界收起轨道控制。"
      },
      {
        "kind": "improved",
        "text": "拖动主轨时，关联片段实时跟随。选择标记可预览画面，播放时从标记位置开始。"
      },
      {
        "kind": "improved",
        "text": "打开社区分类会选中第一个子分类。时间轴上已使用的素材会标为「已添加」。"
      },
      {
        "kind": "improved",
        "text": "可以在服务设置里关闭音乐或音效生成。付费请求结果未明时，OpenFilm 会保留原请求以便恢复。"
      },
      {
        "kind": "improved",
        "text": "长项目打开和拖动预览更流畅。难解码的素材可用播放副本，切换编辑器后会恢复预览。"
      },
      {
        "kind": "improved",
        "text": "拖动播放头时会预览可用画面，松手后优先绘制选中的位置。章节加载较慢时，可以先显示缓存画面。"
      },
      {
        "kind": "fixed",
        "text": "跳转后可以从缓存画面开始播放。Studio 会提前准备接下来要播放的页面，等待新画面时保留上一帧，并移除了加载提示。"
      },
      {
        "kind": "improved",
        "text": "导出以加入队列时的时间轴为准，进度会显示混音、封装、保存等阶段。"
      },
      {
        "kind": "fixed",
        "text": "思考、运行命令和回复切换时，聊天位置更稳定。点击会话标题可打开历史或新建会话。"
      },
      {
        "kind": "fixed",
        "text": "模型连接中断可自动重试，失败时可查看连接详情。Studio 重启失败后可重连，断线期间也能复制诊断信息。"
      },
      {
        "kind": "fixed",
        "text": "Windows 上关闭窗口时，运行中的任务、导出和生成会继续。安装更新时会保护项目和个人素材。"
      },
      {
        "kind": "fixed",
        "text": "项目索引损坏时可以恢复列表，个人素材库也可以随项目文件夹移动。"
      },
      {
        "kind": "fixed",
        "text": "豆包语音补充了试听。Seedream 可直接发送小参考图，媒体任务确认失败后会停止轮询。"
      }
      ],
  }
};

/** -1, 0 or 1 as `a` is older than, the same as or newer than `b` (x.y.z; a pre-release is older than its release). */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const at = v.indexOf('-');
    return { parts: (at < 0 ? v : v.slice(0, at)).split('.').map((n) => Number(n) || 0), pre: at < 0 ? '' : v.slice(at + 1) };
  };
  const x = parse(a), y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.parts[i] ?? 0) - (y.parts[i] ?? 0);
    if (d) return Math.sign(d);
  }
  if (x.pre === y.pre) return 0;
  if (!x.pre) return 1;
  if (!y.pre) return -1;
  return Math.sign(x.pre.localeCompare(y.pre, 'en', { numeric: true }));
}

/** This release's notes when `version` is this release, else null. */
export function releaseNotes(version: string, release: ReleaseNotes = RELEASE): ReleaseNotes | null {
  return compareVersions(release.version, version) === 0 ? release : null;
}

/** Said on the window to show this release's notes again (Settings → About, Developer's preview). */
export const WHATS_NEW_EVENT = 'openfilm:whats-new';
export function showWhatsNew(): void {
  window.dispatchEvent(new CustomEvent(WHATS_NEW_EVENT));
}
