import type { LocalCliMediaDescriptor } from '../media/local-cli-media';

export const ANTIGRAVITY_IMAGE_MODEL = 'local/antigravity/image-generation';

export const ANTIGRAVITY_LOCAL_CLI: LocalCliMediaDescriptor = {
  cli: 'antigravity',
  label: '本机 Antigravity',
  presets: [
    {
      id: ANTIGRAVITY_IMAGE_MODEL,
      aliases: [],
      label: 'Antigravity Image',
      kind: 'image',
      provider: 'local_cli',
      ratios: ['auto'],
      resolutions: ['1K'],
      durations: [5],
      counts: [1],
      modes: ['标准'],
      references: 'images',
    },
  ],
  assertInput(kind, config, prompt, references) {
    if (
      kind !== 'image' ||
      config.provider !== 'local_cli' ||
      config.model !== ANTIGRAVITY_IMAGE_MODEL ||
      config.count !== 1 ||
      config.ratio !== 'auto' ||
      config.resolution !== '1K' ||
      config.mode !== '标准' ||
      config.inpaint ||
      config.draft !== undefined
    )
      throw new Error('本机 Antigravity 支持单张图片、自动比例和普通参考图编辑。');
    if (!prompt.trim()) throw new Error('Antigravity 图片提示词不能为空。');
    const images = references.filter(reference => reference.text === undefined);
    if (images.length > 8 || images.some(reference => !reference.assetId || reference.role !== 'reference'))
      throw new Error('本机 Antigravity 仅接受最多 8 张已保存图片的普通参考连线。');
  },
  billingText: () => '本机 Antigravity 额度 · 1 张',
};
