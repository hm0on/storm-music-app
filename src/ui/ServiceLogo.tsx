import type { ServiceName } from '../player/services';

/* The services' marks, drawn small: Yandex Music's burst (yellow to red) and SoundCloud's
   orange cloud with its bars. Only to tell the services apart in the app. */

/** Yandex Music's "impulse" (2023): a burst of narrow rays, long and short in turn, of uneven
    length; drawn with a round join so the tips come out softened. */
const burst = (cx: number, cy: number, radius: number) => {
  const lengths = [1, 0.55, 0.82, 0.62, 0.95, 0.5, 0.86, 0.66, 0.98, 0.54, 0.8, 0.6, 0.92, 0.5, 0.84, 0.64];
  const n = lengths.length;
  const core = radius * 0.22;
  const half = (Math.PI / n) * 0.55; // how wide a ray is at its base
  const f = (v: number) => v.toFixed(2);
  const at = (r: number, a: number) => `${f(cx + r * Math.cos(a))} ${f(cy + r * Math.sin(a))}`;
  let d = '';
  lengths.forEach((len, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / n + (i % 3 === 1 ? 0.05 : i % 3 === 2 ? -0.04 : 0);
    d += `${i ? 'L' : 'M'}${at(core, a - half)}L${at(radius * len, a)}L${at(core, a + half)}`;
  });
  return `${d}Z`;
};

const BURST = burst(12, 12, 11.2);

export const YandexMusicLogo = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
    <defs>
      <linearGradient id="ym-grad" x1="0.1" y1="0" x2="0.9" y2="1">
        <stop offset="0" stopColor="#ffdf3d" />
        <stop offset="0.5" stopColor="#ff9a1f" />
        <stop offset="1" stopColor="#ff3d2e" />
      </linearGradient>
    </defs>
    <path d={BURST} fill="url(#ym-grad)" stroke="url(#ym-grad)" strokeWidth="0.8" strokeLinejoin="round" />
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
