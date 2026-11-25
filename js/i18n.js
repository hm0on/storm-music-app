(function () {
  'use strict';

  const ruPlural = (n, one, few, many) => {
    const m10 = n % 10;
    const m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return one;
    if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
    return many;
  };

  window.NocturneI18n = {
    en: {
      player: 'Music player',
      transport: 'Playback controls',
      searchPlaceholder: 'Search tracks or artists',
      searchLabel: 'Search the library',
      allTracks: 'All tracks',
      matches: (n) => `${n} ${n === 1 ? 'match' : 'matches'}`,
      noResults: (q) => `No tracks match “${q}”`,
      nowPlaying: 'Now playing',
      play: 'Play',
      pause: 'Pause',
      playTip: 'Play · Space',
      pauseTip: 'Pause · Space',
      prev: 'Previous track',
      next: 'Next track',
      seek: 'Playback position',
      seekValue: (a, b) => `${a} of ${b}`,
      volume: 'Volume',
      volumeValue: (p) => `${p}%`,
      mute: 'Mute',
      unmute: 'Unmute',
      muteTip: 'Mute · M',
      unmuteTip: 'Unmute · M',
      language: 'Interface language',
      english: 'English (EN)',
      russian: 'Russian (RU)',
      englishTip: 'English',
      russianTip: 'Russian',
      escHint: 'Esc',
      announce: (t, a) => `Now playing: ${t} by ${a}`,
    },
    ru: {
      player: 'Музыкальный плеер',
      transport: 'Управление воспроизведением',
      searchPlaceholder: 'Поиск по трекам и исполнителям',
      searchLabel: 'Поиск по библиотеке',
      allTracks: 'Все треки',
      matches: (n) => `${n} ${ruPlural(n, 'совпадение', 'совпадения', 'совпадений')}`,
      noResults: (q) => `Ничего не найдено по запросу «${q}»`,
      nowPlaying: 'Сейчас играет',
      play: 'Воспроизвести',
      pause: 'Пауза',
      playTip: 'Воспроизвести · Пробел',
      pauseTip: 'Пауза · Пробел',
      prev: 'Предыдущий трек',
      next: 'Следующий трек',
      seek: 'Позиция воспроизведения',
      seekValue: (a, b) => `${a} из ${b}`,
      volume: 'Громкость',
      volumeValue: (p) => `${p}%`,
      mute: 'Выключить звук',
      unmute: 'Включить звук',
      muteTip: 'Выключить звук · M',
      unmuteTip: 'Включить звук · M',
      language: 'Язык интерфейса',
      english: 'Английский (EN)',
      russian: 'Русский (RU)',
      englishTip: 'Английский',
      russianTip: 'Русский',
      escHint: 'Esc',
      announce: (t, a) => `Сейчас играет: ${t} — ${a}`,
    },
  };
})();
