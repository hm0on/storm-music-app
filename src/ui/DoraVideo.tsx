import { useEffect, useRef, useState } from 'react';
import { useApp, usePlayer } from './context';
import { DORA_VIDEO_EVENT, DORA_VIDEO_EVERY_MS, DORA_VIDEOS, pickOne, rollDoraVideo } from './dora';

/* Full Dora mode: every five minutes a 1% chance that one of her clips pops up over the player.
   It plays once and goes away; a click closes it sooner. Settings can show one right away. */
export const DoraVideo = () => {
  const { store } = useApp();
  const dora = usePlayer((s) => s.dora);
  const [src, setSrc] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const show = () => setSrc(pickOne(DORA_VIDEOS));
    window.addEventListener(DORA_VIDEO_EVENT, show);
    if (dora !== 'full') return () => window.removeEventListener(DORA_VIDEO_EVENT, show);
    const id = window.setInterval(() => { if (rollDoraVideo()) show(); }, DORA_VIDEO_EVERY_MS);
    return () => {
      window.removeEventListener(DORA_VIDEO_EVENT, show);
      window.clearInterval(id);
    };
  }, [dora]);

  // play it at the player's volume; if the webview refuses sound without a tap, play it muted
  useEffect(() => {
    const v = video.current;
    if (!src || !v) return;
    v.volume = Math.min(1, Math.max(0.15, store.getState().volume));
    v.play().catch(() => {
      v.muted = true;
      void v.play().catch(() => setSrc(null));
    });
  }, [src, store]);

  if (!src) return null;
  return (
    <div className="dora-video" onClick={() => setSrc(null)} role="presentation">
      <video key={src} ref={video} src={src} playsInline onEnded={() => setSrc(null)} onError={() => setSrc(null)} />
    </div>
  );
};
