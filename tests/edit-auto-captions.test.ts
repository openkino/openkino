import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { captionTracksOf } from '../apps/desktop/main/editor/edit-nodes';
// @ts-expect-error ESM JS module in packages/film
import { syncSpeechCaptions } from '../packages/film/studio/server/caption-tracks.mjs';
// @ts-expect-error ESM JS module in packages/film
import { subtitlesForExport } from '../packages/film/studio/server/captions.mjs';
// @ts-expect-error ESM JS module in packages/film
import { editProjectFilm, readProjectFilm } from '../packages/film/studio/server/film.mjs';

type Track = {
  clips: unknown[];
  hidden?: boolean;
  captions?: { src: string; kind?: 'captions' | 'subtitles'; label?: string };
};
type Doc = { tracks: Track[] };

const FILM = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1920, height=1080">
</head>
<body>
<section>
  <audio id="voice" src="assets/voice.wav#t=0,4"></audio>
</section>
</body>
</html>
`;

const TRANSCRIPT = `WEBVTT

00:00:00.200 --> 00:00:01.600
到底回来了?

00:00:02.000 --> 00:00:03.400
我们走吧。
`;

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })));
});

/** A new edit film whose one voice clip already has a canvas transcript next to it (as EditNodes writes it). */
async function speakingFilm(): Promise<string> {
  const root = await mkdtemp(path.join(tmpdir(), 'openkino-captions-'));
  roots.push(root);
  await mkdir(path.join(root, 'assets'), { recursive: true });
  await writeFile(path.join(root, 'assets', 'voice.wav'), Buffer.alloc(0));
  await writeFile(path.join(root, 'assets', 'voice.vtt'), TRANSCRIPT);
  await writeFile(path.join(root, 'film.html'), FILM);
  return root;
}

const readDoc = async (root: string): Promise<Doc> => ((await readProjectFilm(root)) as { doc: Doc }).doc;
const readVttIn = (root: string) => (src: string) => readFile(path.join(root, src), 'utf8').catch(() => null);

describe('auto-transcribed caption tracks in edit nodes', () => {
  it('Studio adds the speech caption track hidden, so export_edit does not burn it in', async () => {
    const root = await speakingFilm();
    const result = (await syncSpeechCaptions(root, { label: 'Captions' })) as { made?: string };
    expect(result.made).toBe('captions/Captions.vtt');
    expect(await readFile(path.join(root, 'film.html'), 'utf8')).toMatch(
      /<section hidden>\s*<track kind="captions" src="captions\/Captions\.vtt"/,
    );
    expect(await readFile(path.join(root, 'captions/Captions.vtt'), 'utf8')).toContain('到底回来了');

    // Export draws only visible caption tracks.
    expect((await subtitlesForExport(root, { timelineOnly: true })).cues).toEqual([]);
    expect((await subtitlesForExport(root)).tracks).toBeUndefined();

    // read_edit reports the track as off and as Studio's own transcript captions.
    expect(await captionTracksOf(await readDoc(root), readVttIn(root))).toEqual([
      {
        track: 0,
        src: 'captions/Captions.vtt',
        kind: 'captions',
        label: 'Captions',
        hidden: true,
        exported: false,
        autoTranscript: true,
        cueCount: 2,
      },
    ]);

    // Syncing again never adds a second track or flips the switch.
    expect(await syncSpeechCaptions(root, { label: 'Captions' })).toEqual({});
    const again = (await readDoc(root)).tracks.filter(track => track.captions);
    expect(again).toHaveLength(1);
    expect(again[0].hidden).toBe(true);
  });

  it('exports the captions only after the track is explicitly shown, and apply_edit can turn it off again', async () => {
    const root = await speakingFilm();
    await syncSpeechCaptions(root, { label: 'Captions' });
    const index = (await readDoc(root)).tracks.findIndex(track => track.captions);

    await editProjectFilm(root, null, [{ op: 'track', track: index, field: 'hidden', value: false }]);
    const shown = (await subtitlesForExport(root, { timelineOnly: true })) as {
      cues: Array<{ text: string }>;
      tracks?: boolean;
    };
    expect(shown.tracks).toBe(true);
    expect(shown.cues).toHaveLength(2);
    expect(shown.cues[0].text).toMatch(/^到底回来了/);
    expect((await captionTracksOf(await readDoc(root), readVttIn(root)))[0]).toMatchObject({
      hidden: false,
      exported: true,
    });

    await editProjectFilm(root, null, [{ op: 'track', track: index, field: 'hidden', value: true }]);
    expect((await subtitlesForExport(root, { timelineOnly: true })).cues).toEqual([]);
    expect((await captionTracksOf(await readDoc(root), readVttIn(root)))[0]).toMatchObject({
      hidden: true,
      exported: false,
    });
  });

  it('tells a user or Agent caption track apart from Studio transcript captions', async () => {
    const doc: Doc = {
      tracks: [
        { clips: [], captions: { src: 'captions/script.vtt', kind: 'subtitles', label: 'Script' } },
        { clips: [] },
        { clips: [], captions: { src: 'captions/missing.vtt' } },
      ],
    };
    const files: Record<string, string> = { 'captions/script.vtt': 'WEBVTT\n\n00:00:00.000 --> 00:00:01.000\nHello\n' };
    expect(await captionTracksOf(doc, async src => files[src] ?? null)).toEqual([
      {
        track: 0,
        src: 'captions/script.vtt',
        kind: 'subtitles',
        label: 'Script',
        hidden: false,
        exported: true,
        autoTranscript: false,
        cueCount: 1,
      },
      { track: 2, src: 'captions/missing.vtt', kind: 'captions', hidden: false, exported: true, autoTranscript: false },
    ]);
  });
});
