export class TranscriptionConsentDeclined extends DOMException {
  constructor() {
    super('用户取消本地转写', 'AbortError');
  }
}

export type PendingTranscription = {
  assetId: string;
  contentSha256: string;
  status: string;
  assetType?: 'audio' | 'video';
};
export type TranscriptionEvent = {
  projectId: string;
  assetId: string;
  status: string;
  requestId: string;
  created: boolean;
};

export function createLocalTranscriptionResume(deps: {
  active(projectId: string, assetId: string): TranscriptionEvent | undefined;
  source(projectId: string, assetId: string): Promise<{ path: string; contentSha256: string }>;
  updateProject(projectId: string, name: string, args: Record<string, unknown>): Promise<any>;
  start(projectId: string, asset: PendingTranscription, sourcePath: string): Promise<TranscriptionEvent | null>;
}) {
  const admissions = new Map<string, Promise<void>>();
  const run = async (projectId: string, asset: PendingTranscription): Promise<TranscriptionEvent | null> => {
    const active = deps.active(projectId, asset.assetId);
    if (active) return { ...active, created: false };
    const source = await deps.source(projectId, asset.assetId);
    if (source.contentSha256 !== asset.contentSha256) throw new Error(`Transcription source changed: ${asset.assetId}`);
    await deps.updateProject(projectId, 'prepare_transcription_source', {
      assetId: asset.assetId,
      path: source.path,
      contentSha256: asset.contentSha256,
    });
    const current = await deps.updateProject(projectId, 'set_transcription_status', {
      assetId: asset.assetId,
      status: asset.status,
      expectedStatus: asset.status,
    });
    if (current.outcome === 'superseded' || current.outcome === 'complete') return null;
    return deps.start(projectId, asset, source.path);
  };
  return async (request: { projectId: string; pendingAssets: PendingTranscription[] }) => {
    const events: TranscriptionEvent[] = [];
    for (const asset of request.pendingAssets) {
      if (!['pending', 'preparing', 'uploading', 'running', 'waiting_retry'].includes(asset.status)) continue;
      const key = JSON.stringify([request.projectId, asset.assetId]);
      const previous = admissions.get(key);
      let finish!: () => void;
      const admission = new Promise<void>(resolve => {
        finish = resolve;
      });
      admissions.set(key, admission);
      try {
        if (previous) await previous;
        const event = await run(request.projectId, asset);
        if (event) events.push(event);
      } finally {
        if (admissions.get(key) === admission) admissions.delete(key);
        finish();
      }
    }
    return events;
  };
}
