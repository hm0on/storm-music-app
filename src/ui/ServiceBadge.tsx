import { serviceOf, type ServiceName } from '../player/services';
import { usePlayer, useT } from './context';

/* A small "SC" / "Я" tag, shown only while both services are connected (otherwise it says nothing). */
export const ServiceBadge = ({ id, service }: { id?: string; service?: ServiceName }) => {
  const t = useT();
  const both = usePlayer((s) => s.services.yandex.connected && s.services.soundcloud.connected);
  if (!both) return null;
  const s = service ?? serviceOf(id ?? '');
  return (
    <span className={`svc svc--${s}`} title={t(s === 'soundcloud' ? 'soundcloud' : 'yandexMusic')} aria-label={t(s === 'soundcloud' ? 'soundcloud' : 'yandexMusic')}>
      {s === 'soundcloud' ? 'SC' : 'Я'}
    </span>
  );
};
