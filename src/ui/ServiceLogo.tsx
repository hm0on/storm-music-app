import type { ServiceName } from '../player/services';

/* The services' marks, drawn small: Yandex Music's soft star (yellow to red) and SoundCloud's
   orange cloud with its bars. Only to tell the services apart in the app. */

/** A five-pointed star with every corner rounded: each side bends through the next point. */
const softStar = (cx: number, cy: number, outer: number, inner: number) => {
  const pts: [number, number][] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? inner : outer;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  const mid = (a: [number, number], b: [number, number]) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  const f = (n: number) => n.toFixed(2);
  const start = mid(pts[9], pts[0]);
  let d = `M${f(start[0])} ${f(start[1])}`;
  for (let i = 0; i < 10; i++) {
    const p = pts[i];
    const m = mid(p, pts[(i + 1) % 10]);
    d += `Q${f(p[0])} ${f(p[1])} ${f(m[0])} ${f(m[1])}`;
  }
  return `${d}Z`;
};

const STAR = softStar(12, 12.6, 11.4, 5.6);

export const YandexMusicLogo = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <linearGradient id="ym-grad" x1="0.15" y1="0.05" x2="0.85" y2="1">
        <stop offset="0" stopColor="#ffdd3c" />
        <stop offset="0.55" stopColor="#ff9a1f" />
        <stop offset="1" stopColor="#ff3d2e" />
      </linearGradient>
    </defs>
    <path d={STAR} fill="url(#ym-grad)" />
  </svg>
);

export const SoundCloudLogo = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 32 18" aria-hidden="true" fill="#ff5500">
    {/* the bars, rising towards the cloud */}
    {[[0, 11.5, 4], [2, 9.5, 6.5], [4, 8, 8.5], [6, 6.5, 10], [8, 5.5, 11], [10, 5, 11.5]].map(([x, y, h]) => (
      <rect key={x} x={x} y={y} width="1.2" height={h} rx="0.6" />
    ))}
    {/* the cloud */}
    <path d="M12.4 16.6V5.6c.9-.6 2-1 3.2-1 3.1 0 5.6 2.3 5.9 5.3.5-.2 1-.3 1.6-.3 2.6 0 4.6 2.1 4.6 4.6 0 1.3-.5 2.4-1.3 3.2-.5.5-1.2.8-2 .8H12.4Z" />
  </svg>
);

export const ServiceLogo = ({ service, className }: { service: ServiceName; className?: string }) =>
  service === 'soundcloud' ? <SoundCloudLogo className={className} /> : <YandexMusicLogo className={className} />;
