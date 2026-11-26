import type { ServiceName } from '../player/services';

/* The services' marks, drawn small: Yandex Music's yellow burst and SoundCloud's
   orange cloud with its bars. Only to tell the services apart in the app. */

/** Yandex Music's mark, copied from the official SVG: a yellow burst. */
const YM_PATH = 'm169.881 65.679-.667-3.316-28.199-4.926 16.386-22.169-1.905-2.084-24.102 11.558 3.048-30.695-2.477-1.42-14.671 24.82L100.814.5h-2.858l3.906 35.716-41.44-33.158L56.897 4.1 88.81 44.174 25.65 23.142l-2.858 3.221L79.189 58.48 1.357 64.92.5 69.753l80.88 8.81-67.448 55.8 2.858 3.884 80.308-43.673L81.19 171.5h4.859l30.77-72.379 18.767 56.653 3.335-2.558-7.717-57.6 29.246 33.158 1.906-3.032-22.388-41.116 31.247 11.558.286-3.505-28.008-20.653 26.389-6.347Z';

export const YandexMusicLogo = ({ className }: { className?: string }) => (
  <svg className={className} viewBox="0 0 172 172" fill="none" aria-hidden="true">
    <path d={YM_PATH} fill="#FED42B" />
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
