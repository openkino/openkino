import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import { AudioWaveformPlayer } from './AudioWaveformPlayer';
import { useDesktopMessage } from '../shared-ui/desktop-language';

/** The audio card and preview player with the desktop's labels. */
export function AudioNodePlayer({ asset, compact = false }: { asset: MediaAsset; compact?: boolean }) {
  const t = useDesktopMessage();
  return (
    <AudioWaveformPlayer
      asset={asset}
      compact={compact}
      labels={{
        position: t('audioNode.position'),
        back: t('audioNode.back'),
        forward: t('audioNode.forward'),
        play: t('desktop.media.preview.play'),
        pause: t('desktop.media.preview.pause'),
        playbackFailed: t('audioNode.playbackFailed'),
      }}
    />
  );
}
