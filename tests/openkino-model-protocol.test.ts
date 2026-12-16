import { sunoModeParameters } from '../packages/shared/models/suno-parameters';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HostedParameterFields } from '../apps/desktop/renderer/canvas/HostedParameterFields';
import { modelParameterFields } from '../packages/shared/ipc/platform-generation';
import { expect, it } from 'vitest';
import type { GenerationConfig, ProviderSettings } from '../packages/shared/ipc/types';
import { createNode, applyCommand, createProject } from '../packages/shared/domain/domain';
import {
  buildOpenkinoMediaInput,
  configuredGeneration,
  generationPreflightIssue,
  providerRequestPlan,
} from '../packages/shared/models/generation-ui';
import { videoEditingConfig, videoEditingUsesSourceDuration } from '../packages/shared/media/video-editing-config';
import { videoInputCommand } from '../packages/shared/media/video-inputs';
import { buildOpenkinoGenerationRequest } from '../apps/desktop/main/generation/openkino-generation-request';

const kling: GenerationConfig = {
  provider: 'openkino',
  model: 'openkino/kling-4.0',
  mode: '关键帧',
  ratio: '9:16',
  resolution: '1080p',
  duration: 24,
  count: 1,
};
const image: GenerationConfig = {
  provider: 'openkino',
  model: 'openkino/kling-image-4',
  mode: '标准',
  ratio: '1:1',
  resolution: '2K',
  duration: 0,
  count: 1,
};
const frame = (url: string, role: 'reference' | 'first-frame' | 'last-frame' = 'reference') => ({
  kind: 'image' as const,
  role,
  dataUri: url,
});
it('keeps ordered Kling intermediate frames between explicit first and last frames', () => {
  const input = buildOpenkinoMediaInput('video', 'walk through the room', kling, [
    frame('first', 'first-frame'),
    frame('middle-1'),
    frame('middle-2'),
    frame('last', 'last-frame'),
  ]);
  const { body } = buildOpenkinoGenerationRequest(kling.model, input);
  expect(body.image_with_roles).toEqual([
    { url: 'first', role: 'first_frame' },
    { url: 'middle-1', role: 'keyframe' },
    { url: 'middle-2', role: 'keyframe' },
    { url: 'last', role: 'last_frame' },
  ]);
  expect(body.duration).toBe(24);
  expect(body.aspect_ratio).toBe('9:16');
});
it('uses the first ordered image as first frame and rejects an absent first frame', () => {
  expect(buildOpenkinoMediaInput('video', 'walk', kling, [frame('first'), frame('middle')]).image_with_roles).toEqual([
    { url: 'first', role: 'first_frame' },
    { url: 'middle', role: 'keyframe' },
  ]);
  expect(() => buildOpenkinoMediaInput('video', 'walk', kling, [frame('last', 'last-frame')])).toThrow(/首帧/);
});
it('preserves Kling editing duration and ratio through UI normalization and wire construction', () => {
  const config = { ...kling, mode: '视频编辑' };
  expect(videoEditingUsesSourceDuration(config)).toBe(false);
  expect(videoEditingConfig(createProject('editing'), 'node', config)).toEqual(config);
  expect(
    buildOpenkinoMediaInput('video', 'change the sky', config, [{ kind: 'video', dataUri: 'source-video' }]),
  ).toMatchObject({ duration: 24, aspect_ratio: '9:16', omni_reference_task_type: 'edit' });
});
it('sends only draft-final output options, without resending inherited inputs', () => {
  const config = {
    ...kling,
    model: 'openkino/seedance-2.5',
    mode: '全能参考',
    resolution: '1080p',
    parameters: { draft_task_id: 'draft-123', return_last_frame: true },
  };
  const input = buildOpenkinoMediaInput('video', '', config, []);
  expect(buildOpenkinoGenerationRequest(config.model, input).body).toEqual({
    model: 'seedance-2.5',
    draft_task_id: 'draft-123',
    resolution: '1080p',
    return_last_frame: true,
  });
  expect(generationPreflightIssue('video', config, '', [], {})).toBeUndefined();
  expect(() => buildOpenkinoMediaInput('video', 'conflicting prompt', config, [])).toThrow(/继承/);
});
it('rejects an incompatible draft resolution and exposes automatic duration', () => {
  const config = {
    ...kling,
    model: 'openkino/seedance-2.5',
    mode: '全能参考',
    duration: -1,
    resolution: '480p',
    parameters: { draft: true },
  };
  expect(buildOpenkinoMediaInput('video', 'moving clouds', config, [])).toMatchObject({
    draft: true,
    duration: -1,
    resolution: '480p',
  });
  expect(generationPreflightIssue('video', config, 'moving clouds', [], {})).toBeUndefined();
  expect(() => buildOpenkinoMediaInput('video', 'moving clouds', { ...config, resolution: '720p' }, [])).toThrow(
    /480p/,
  );
});
it('follows Muse reference composition by omitting the default ratio in both media requests', () => {
  const settings = {
    provider: 'openkino',
    imageModel: 'openkino/muse-image',
    videoModel: 'openkino/muse-video',
  } as ProviderSettings;
  for (const kind of ['image', 'video'] as const) {
    const config = configuredGeneration(kind, settings);
    expect(config.ratio).toBe('auto');
    expect(buildOpenkinoMediaInput(kind, 'preserve composition', config, [frame('reference')])).not.toHaveProperty(
      'aspect_ratio',
    );
  }
});
it('keeps multiple Kling images in one request so reference fees are not repeated', () => {
  expect(providerRequestPlan('image', { ...image, count: 9 })).toEqual({ requests: 1, outputsPerRequest: 9 });
  expect(
    buildOpenkinoGenerationRequest(
      image.model,
      buildOpenkinoMediaInput('image', 'nine images', { ...image, count: 9 }, []),
    ).body.n,
  ).toBe(9);
});
it('rejects missing or out-of-range group sizes and duplicate group counts', () => {
  for (const parameters of [
    { sequential_image_generation: 'auto' },
    { sequential_image_generation: 'auto', sequential_max_images: 9 },
  ]) {
    expect(() => buildOpenkinoMediaInput('image', 'series', { ...image, parameters }, [])).toThrow(/max_images/);
  }
  expect(() =>
    buildOpenkinoMediaInput(
      'image',
      'series',
      { ...image, count: 4, parameters: { sequential_image_generation: 'auto', sequential_max_images: 3 } },
      [],
    ),
  ).toThrow(/count=1/);
});
it('requires an explicit SVG author instead of silently choosing a model', () => {
  const config = {
    ...image,
    model: 'openkino/gpt-image-2.6-flare',
    resolution: '1k',
    parameters: { output_format: 'svg' },
  };
  expect(() => buildOpenkinoMediaInput('image', 'icon', config, [])).toThrow(/svg.model/);
  expect(
    buildOpenkinoMediaInput(
      'image',
      'icon',
      { ...config, parameters: { ...config.parameters, svg_model: 'gpt-5.4' } },
      [],
    ).svg,
  ).toEqual({ model: 'gpt-5.4' });
});
it('reports unsupported catalog choices instead of changing their values', () => {
  const config = { ...kling, model: 'openkino/magi-2', mode: '全能参考', resolution: '720p' };
  expect(generationPreflightIssue('video', config, 'moving clouds', [], {})).toMatch(/不支持分辨率/);
});

it('preserves first and last frame roles when switching to keyframes and adding an intermediate image', () => {
  let project = createProject('frames');
  const first = createNode('image'),
    last = createNode('image'),
    middle = createNode('image');
  const video = { ...createNode('video'), config: { ...kling, mode: '首尾帧' } };
  project.nodes = [first, last, middle, video];
  project.edges = [
    { id: 'first-edge', source: first.id, target: video.id, role: 'first-frame' },
    { id: 'last-edge', source: last.id, target: video.id, role: 'last-frame' },
  ];
  project = applyCommand(project, videoInputCommand(project, video.id, { type: 'mode', config: kling }));
  project = applyCommand(project, videoInputCommand(project, video.id, { type: 'add', sourceId: middle.id }));
  expect(project.edges.find(edge => edge.source === first.id)!.role).toBe('first-frame');
  expect(project.edges.find(edge => edge.source === last.id)!.role).toBe('last-frame');
  expect(project.edges.find(edge => edge.source === middle.id)!.role).toBe('reference');
});

it('rejects duplicate first or last frame roles instead of discarding an input', () => {
  for (const role of ['first-frame', 'last-frame'] as const) {
    expect(() =>
      buildOpenkinoMediaInput('video', 'walk', kling, [frame('a', role), frame('b', role), frame('middle')]),
    ).toThrow(/一张首帧和一张尾帧/);
  }
});
it('renders the Seedance draft control in advanced settings', () => {
  const model = 'openkino/seedance-2.5';
  const markup = renderToStaticMarkup(
    createElement(HostedParameterFields, {
      model,
      mode: '全能参考',
      fields: modelParameterFields(model),
      value: {},
      onChange: () => {},
    }),
  );
  expect(markup).toContain('草稿预演');
  expect(markup).toContain('draft_task_id');
});
it('reports GIF aspect-ratio choices instead of silently changing them to auto', () => {
  expect(() =>
    buildOpenkinoMediaInput(
      'image',
      'animated lantern',
      { ...image, model: 'openkino/gpt-image-2.6-flare', parameters: { output_format: 'gif' } },
      [],
    ),
  ).toThrow(/GIF.*auto/);
});

it('shows Suno custom-only controls only in lyrics mode', () => {
  const model = 'openkino/suno',
    fields = modelParameterFields(model);
  const plain = renderToStaticMarkup(
    createElement(HostedParameterFields, { model, mode: '描述成曲', fields, value: {}, onChange: () => {} }),
  );
  const custom = renderToStaticMarkup(
    createElement(HostedParameterFields, { model, mode: '歌词成曲', fields, value: {}, onChange: () => {} }),
  );
  expect(plain).not.toContain('max_mode');
  expect(plain).not.toContain('音乐风格');
  expect(plain).not.toContain('duration');
  expect(custom).toContain('max_mode');
  expect(custom).toContain('duration');
  expect(custom).toContain('min="10"');
  expect(custom).toContain('max="360"');
});
it('rejects Suno custom-only inputs in description mode instead of omitting them', () => {
  const config = {
    ...image,
    model: 'openkino/suno',
    mode: '描述成曲',
    ratio: '原声',
    resolution: 'mp3',
    parameters: { title: 'Do not discard', style: 'jazz', duration: 90, max_mode: true },
  };
  expect(() => buildOpenkinoMediaInput('audio', 'inspiration', config, [])).toThrow(/custom=true/);
  const parameters = sunoModeParameters('描述成曲', { ...config.parameters, version: 'v6', instrumental: true });
  expect(buildOpenkinoMediaInput('audio', 'inspiration', { ...config, parameters }, [])).toMatchObject({
    custom: false,
    version: 'v6',
    instrumental: true,
  });
});
it('preserves a custom Suno duration and rejects rounding it', () => {
  const config = {
    ...image,
    model: 'openkino/suno',
    mode: '歌词成曲',
    ratio: '原声',
    resolution: 'wav',
    parameters: { duration: 90, max_mode: true },
  };
  expect(buildOpenkinoMediaInput('audio', 'lyrics', config, [])).toMatchObject({
    custom: true,
    duration: 90,
    max_mode: true,
    audio_format: 'wav',
  });
  expect(() => buildOpenkinoMediaInput('audio', 'lyrics', { ...config, parameters: { duration: 90.5 } }, [])).toThrow(
    /整数/,
  );
});

it('reports unsupported frame and extension inputs instead of changing or dropping them', () => {
  expect(() =>
    buildOpenkinoMediaInput(
      'video',
      'transition',
      { ...kling, model: 'openkino/magi-2', mode: '首尾帧', ratio: '21:9' },
      [frame('first', 'first-frame')],
    ),
  ).toThrow(/21:9/);
  expect(() =>
    buildOpenkinoMediaInput(
      'video',
      'transition',
      { ...kling, model: 'openkino/seedance-2.5', mode: '首尾帧', ratio: '16:9' },
      [frame('first', 'first-frame')],
    ),
  ).toThrow(/adaptive/);
  const editing = { ...kling, model: 'openkino/happywan', mode: '视频编辑', ratio: '16:9' };
  expect(videoEditingConfig(createProject('adaptive editing'), 'node', editing).ratio).toBe('16:9');
  expect(() => buildOpenkinoMediaInput('video', 'edit', editing, [{ kind: 'video', dataUri: 'video' }])).toThrow(
    /adaptive/,
  );
  expect(() =>
    buildOpenkinoMediaInput('video', 'continue', { ...kling, mode: '视频续写' }, [{ kind: 'video', dataUri: 'video' }]),
  ).toThrow(/auto/);
  expect(() =>
    buildOpenkinoMediaInput('video', 'continue', { ...kling, mode: '视频续写', ratio: 'auto' }, [
      { kind: 'video', dataUri: 'video' },
      { kind: 'audio', dataUri: 'audio' },
    ]),
  ).toThrow(/audio_urls/);
});
