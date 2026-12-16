import { desktopMessage } from './desktop-i18n';
import type { DesktopLocale } from '../ipc/desktop-language';

// Translate catalog descriptors, not provider/model names or endpoint IDs.
const enModelLabelParts = new Map(
  Object.entries({
    'Codex 生图': 'Codex image generation',
    文生视频: 'Text to video',
    首帧视频: 'First frame to video',
    首尾帧视频: 'First and last frames to video',
    首帧: 'First frame',
    图生视频: 'Image to video',
    多模态参考: 'Multimodal reference',
    全能参考: 'Multimodal reference',
    '全能参考（非 US）': 'Multimodal reference (non-US)',
    参考图: 'Reference images',
    参考图视频: 'Reference images to video',
    参考生视频: 'Reference to video',
    多图角色参考: 'Multi-image character reference',
    视频编辑: 'Video editing',
    视频延长: 'Video extension',
    数字人: 'Avatar',
    抢先体验: 'Early access',
    '视频超分（保真，推荐）': 'Video upscaling (high fidelity, recommended)',
    '视频超分（生成型）': 'Generative video upscaling',
    视频补帧: 'Video frame interpolation',
    视频去背景: 'Video background removal',
    文字分割视频: 'Text-guided video segmentation',
    视频译制: 'Video translation',
    视频口型同步: 'Video lip sync',
    视频扩画: 'Video reframing',
    音频降噪: 'Audio noise reduction',
    图层分离: 'Layer separation',
    移除背景: 'Background removal',
    图片放大: 'Image upscaling',
    扩图: 'Image expansion',
    多人对话: 'Multi-speaker dialogue',
    人声分离: 'Voice isolation',
    逐词转写: 'Word-level transcription',
    配音: 'Voiceover',
    视频配乐: 'Video scoring',
    音乐: 'Music',
    声音克隆与试听: 'Voice cloning and preview',
    音效: 'Sound effects',
    歌曲: 'Song',
    写歌: 'Songwriting',
    纯音乐: 'Instrumental',
    视频: 'Video',
  }),
);

const en = {
  localCliProvider: desktopMessage('en', 'desktop.model.settings.localCliProvider'),
  modelLabel: (label: string) =>
    label
      .split(' · ')
      .map(part => enModelLabelParts.get(part) ?? part)
      .join(' · '),
};

const zh: typeof en = {
  localCliProvider: desktopMessage('zh-CN', 'desktop.model.settings.localCliProvider'),
  modelLabel: label => label,
};

export const desktopModelSettingsCopy = (locale: DesktopLocale) => (locale === 'en' ? en : zh);
