import { useEffect, useState, type RefObject } from "react";

import { useDesktopMessage } from "../shared-ui/desktop-language";

const speeds = [0.5, 0.75, 1, 1.25, 1.5, 2, 2.5, 3];
export function PlaybackSpeed({ player }: { player: RefObject<HTMLVideoElement | null> }) {
  const t = useDesktopMessage();
  const [speed, setSpeed] = useState(1);
  useEffect(() => {
    const video = player.current;
    if (!video) return;
    const sync = () => setSpeed(video.playbackRate);
    sync();
    video.addEventListener("ratechange", sync);
    return () => video.removeEventListener("ratechange", sync);
  }, [player]);
  return <select className="playback-speed"
    aria-label={t("video.playbackSpeed")}
    title={t("video.choosePlaybackSpeed")}
    value={speed}
    onPointerDown={event => event.stopPropagation()}
    onDoubleClick={event => event.stopPropagation()}
    onClick={event => event.stopPropagation()}
    onKeyDown={event => event.stopPropagation()}
    onChange={event => {
      if (!player.current) return;
      const next = Number(event.target.value);
      if (!speeds.includes(next)) return;
      player.current.playbackRate = next;
      setSpeed(next);
    }}
  >{speeds.map(value => <option key={value} value={value}>{value}×</option>)}</select>;
}
