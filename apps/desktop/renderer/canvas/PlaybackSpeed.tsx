import { useEffect, useState, type RefObject } from 'react';

import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';

const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
const speedOptions = speeds.map(value => ({ value: String(value), label: `${value}×` }));
export function PlaybackSpeed({ player }: { player: RefObject<HTMLVideoElement | null> }) {
  const t = useDesktopMessage();
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    const sync = () => setSpeed(video.playbackRate);
    sync();
    video.addEventListener('ratechange', sync);
    return () => video.removeEventListener('ratechange', sync);
  }, [player]);
  return (
    <Select
      className='playback-speed'
      size='sm'
      align='end'
      stopPropagation
      aria-label={t('video.playbackSpeed')}
      title={t('video.choosePlaybackSpeed')}
      value={String(speed)}
      options={speedOptions}
      onChange={nextVal => {
        if (!player.current) return;
        const next = Number(nextVal);
        if (!speeds.includes(next)) return;
        player.current.playbackRate = next;
        setSpeed(next);
      }}
    />
  );
}
