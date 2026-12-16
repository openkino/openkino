import { expect, it } from 'vitest';
import { buildOpenkinoGenerationRequest } from '../apps/desktop/main/generation/openkino-generation-request';
import { buildOpenkinoMediaInput } from '../packages/shared/models/generation-ui';
import { openkinoModelSpec } from '../packages/shared/models/openkino-models';

it('speech and sound-effect models render catalog fields and pass them through to the gateway', () => {
  const speech = openkinoModelSpec('openkino/minimax-speech')!;
  expect(speech.modes).toEqual(['配音']);
  expect(speech.fields.map(field => field.key)).toEqual([
    'voice_id',
    'speed',
    'vol',
    'pitch',
    'emotion',
    'language_boost',
  ]);

  const speechInput = buildOpenkinoMediaInput(
    'audio',
    '你好，欢迎来到 OpenKino。',
    {
      provider: 'openkino',
      model: 'openkino/minimax-speech',
      ratio: '原声',
      resolution: 'mp3',
      duration: 0,
      count: 1,
      mode: '配音',
      parameters: { voice_id: 'Calm_Woman', speed: 1.2, emotion: 'happy' },
    },
    [],
  );
  expect(buildOpenkinoGenerationRequest('openkino/minimax-speech', speechInput)).toEqual({
    kind: 'audio',
    path: '/audio/generations',
    body: {
      model: 'minimax-speech',
      prompt: '你好，欢迎来到 OpenKino。',
      audio_format: 'mp3',
      voice_id: 'Calm_Woman',
      speed: 1.2,
      emotion: 'happy',
    },
  });

  const sounds = openkinoModelSpec('openkino/suno-sounds')!;
  expect(sounds.modes).toEqual(['音效']);
  const soundsInput = buildOpenkinoMediaInput(
    'audio',
    'glass door slides open',
    {
      provider: 'openkino',
      model: 'openkino/suno-sounds',
      ratio: '原声',
      resolution: 'mp3',
      duration: 0,
      count: 1,
      mode: '音效',
      parameters: { type: 'loop', bpm: 90, instrumental: true },
    },
    [],
  );
  // Fields the model does not declare (here a stale Suno `instrumental`) never reach the gateway.
  expect(buildOpenkinoGenerationRequest('openkino/suno-sounds', soundsInput).body).toEqual({
    model: 'suno-sounds',
    prompt: 'glass door slides open',
    audio_format: 'mp3',
    type: 'loop',
    bpm: 90,
  });
});
