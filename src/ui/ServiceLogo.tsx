import type { ServiceName } from '../player/services';

/* The services' marks, drawn small: Yandex Music's yellow burst on black and SoundCloud's
   orange cloud with its bars. Only to tell the services apart in the app. */

/** Yandex Music's app mark: a flat yellow burst on a black rounded square. Its centre sits up
    and to the right; sharp rays of very uneven length, the long ones reaching left and down,
    the right ones cut off by the square's edge. Rays: [angle in degrees (0 = right, 90 = down),
    length in units of the 34-wide square]. */
const RAYS: [number, number][] = [
  [0, 14], [22, 15], [63, 19], [80, 22], [100, 22], [140, 23],
  [180, 21], [207, 18], [236, 15.5], [270, 14], [302, 13], [334, 14],
];
const burst = (cx: number, cy: number, core: number, halfWidth: number) => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const at = (r: number, a: number) => `${(cx + r * Math.cos(a)).toFixed(2)} ${(cy + r * Math.sin(a)).toFixed(2)}`;
  return `${RAYS.map(([deg, len], i) => {
    const a = rad(deg);
    return `${i ? 'L' : 'M'}${at(core, a - halfWidth)}L${at(len, a)}L${at(core, a + halfWidth)}`;
  }).join('')}Z`;
};

const BURST = burst(20.5, 13.6, 4.3, 0.16);

export const YandexMusicLogo = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 34 34" aria-hidden="true">
    <defs>
      <clipPath id="ym-square"><rect width="34" height="34" rx="7" /></clipPath>
    </defs>
    <rect width="34" height="34" rx="7" fill="#000" />
    <path d={BURST} fill="#f3ce52" clipPath="url(#ym-square)" />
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
