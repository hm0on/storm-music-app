(function () {
  'use strict';

  const { TRACKS, START } = window.NocturneData;
  const STRINGS = window.NocturneI18n;
  const { RippleField, staticTime } = window.NocturneRipple;
  const Covers = window.NocturneCovers;

  const KEYS = { lang: 'nocturne:lang', volume: 'nocturne:volume', intensity: 'nocturne:intensity', color: 'nocturne:color', sidebar: 'nocturne:sidebar' };
  const IDLE_MS = 3000;
  const SEARCH_LEAVE_GRACE_MS = 320;
  const PALETTE_FADE_MS = 650;
  const GAIN = { calm: 0.72, normal: 1, vivid: 1.32 };
  // ripple strength per main view: full poster in Now playing, plain black everywhere else
  const VIEW_GAIN = { now: 1, library: 0, queue: 0, settings: 0 };
  const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);

  const $ = (id) => document.getElementById(id);
  const el = {
    player: $('player'),
    art: $('art'),
    cover: $('cover'),
    coverImg: $('coverImg'),
    meta: $('meta'),
    title: $('title'),
    artist: $('artist'),
    announce: $('announce'),
    search: $('search'),
    field: $('searchField'),
    input: $('searchInput'),
    kbd: $('searchKbd'),
    panel: $('searchPanel'),
    resultsLabel: $('resultsLabel'),
    results: $('results'),
    empty: $('noResults'),
    menuBtn: $('menuBtn'),
    sidebar: $('sidebar'),
    sidebarClose: $('sidebarClose'),
    stage: $('stage'),
    navItems: Array.from(document.querySelectorAll('.nav__item')),
    views: Array.from(document.querySelectorAll('.view')),
    miniArt: $('miniArt'),
    miniTitle: $('miniTitle'),
    miniArtist: $('miniArtist'),
    libCount: $('libCount'),
    libList: $('libList'),
    queueNow: $('queueNow'),
    queueList: $('queueList'),
    transport: $('transport'),
    elapsed: $('elapsed'),
    total: $('total'),
    shuffle: $('shuffleBtn'),
    repeat: $('repeatBtn'),
    prev: $('prevBtn'),
    play: $('playBtn'),
    next: $('nextBtn'),
    volumePill: $('volumePill'),
    mute: $('muteBtn'),
    volume: $('volume'),
    seek: $('seek'),
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const pad2 = (n) => String(n).padStart(2, '0');
  const storage = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };
  const fmt = (s) => {
    const total = Math.max(0, Math.floor(s));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };
  const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);

  /* ───────────── State ───────────── */

  const storedVolume = parseFloat(storage.get(KEYS.volume));
  const state = {
    index: START.index,
    elapsed: START.elapsed,
    playing: true,
    volume: Number.isFinite(storedVolume) ? clamp(storedVolume, 0, 1) : 0.72,
    muted: false,
    lang: pick(storage.get(KEYS.lang), ['en', 'ru'], 'en'),
    intensity: pick(storage.get(KEYS.intensity), ['calm', 'normal', 'vivid'], 'normal'),
    colorMode: pick(storage.get(KEYS.color), ['cover', 'amber'], 'cover'),
    shuffle: false,
    repeat: 'all', // 'off' | 'all' | 'one'
    order: TRACKS.map((_, i) => i),
    view: 'now', // 'now' | 'library' | 'queue' | 'settings'
    sidebar: storage.get(KEYS.sidebar) === 'open',
  };
  const track = () => TRACKS[state.index];
  const t = (key, ...args) => {
    const v = STRINGS[state.lang][key];
    return typeof v === 'function' ? v(...args) : v;
  };

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ───────────── Covers & palettes ───────────── */

  const covers = TRACKS.map((tr, i) => Covers.makeCover(tr, i));
  const coverURLs = covers.map((c) => c.toDataURL('image/png'));
  const coverPalettes = covers.map((c) => Covers.ripplePalette(Covers.extractHue(c)));

  const targetPalette = () => (state.colorMode === 'cover' ? coverPalettes[state.index] : Covers.AMBER);
  const pal = { from: targetPalette(), to: targetPalette(), start: 0, current: targetPalette() };

  const applyAccent = (p) => {
    const [r3, g3, b3] = p.rgb[3];
    const style = document.documentElement.style;
    style.setProperty('--amber', `rgb(${r3} ${g3} ${b3})`);
    style.setProperty('--amber-hot', `rgb(${p.rgb[4].join(' ')})`);
    style.setProperty('--amber-soft', `rgb(${r3} ${g3} ${b3} / 0.14)`);
    style.setProperty('--amber-glow', `rgb(${r3} ${g3} ${b3} / 0.4)`);
  };

  const retargetPalette = (now = performance.now()) => {
    pal.from = pal.current;
    pal.to = targetPalette();
    pal.start = reducedMotion.matches ? now - PALETTE_FADE_MS : now;
  };

  /* advances the cross-fade; returns true while it is still moving */
  const stepPalette = (now) => {
    if (pal.current === pal.to) return false;
    const k = clamp((now - pal.start) / PALETTE_FADE_MS, 0, 1);
    const e = k * k * (3 - 2 * k);
    pal.current = k >= 1 ? pal.to : Covers.mixPalette(pal.from, pal.to, e);
    field.setPalette(pal.current);
    applyAccent(pal.current);
    return true;
  };

  const drawCover = (animate) => {
    const ctx = el.coverImg.getContext('2d');
    ctx.clearRect(0, 0, 32, 32);
    ctx.drawImage(covers[state.index], 0, 0);
    el.coverImg.setAttribute('aria-label', t('coverAlt', track().title, track().artist));
    if (animate && !reducedMotion.matches) {
      el.cover.classList.remove('is-in');
      void el.cover.offsetWidth;
      el.cover.classList.add('is-in');
    }
  };

  /* ───────────── Visualizer ───────────── */

  const field = new RippleField(el.art);
  let lastCoverScale = 1;
  let frameDirty = true;
  let lastFrameT = -1;

  const layout = () => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cell = clamp(Math.round(W / 288), 4, 6);
    el.cover.style.transform = '';
    lastCoverScale = 1;
    const c = el.cover.getBoundingClientRect();
    field.configure({
      width: W, height: H, dpr, cell, gap: 1,
      centerX: c.left + c.width / 2,
      centerY: c.top + c.height / 2,
      coreRadius: c.width / 2,
    });
    updateMask();
    frameDirty = true;
  };

  /* Text that sits on the artwork: dimmed in the ripple, and mirrored into glass backdrops. */
  let sceneText = [];
  const collectText = (node, color, out) => {
    const cs = getComputedStyle(node);
    const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let tn = walker.nextNode(); tn; tn = walker.nextNode()) {
      const re = /\S+/g;
      let m;
      while ((m = re.exec(tn.data))) {
        range.setStart(tn, m.index);
        range.setEnd(tn, m.index + m[0].length);
        const r = range.getBoundingClientRect();
        if (r.width) out.push({ text: m[0], x: r.left, y: r.top + r.height / 2, w: r.width, h: r.height, font, color, spacing: cs.letterSpacing });
      }
    }
  };

  const updateMask = () => {
    const words = [];
    collectText(el.title, '#ece6da', words);
    collectText(el.artist, 'rgba(236,230,218,0.8)', words);
    sceneText = words;
    // the title only shows in Now playing; elsewhere the ripple needs no reading space
    field.setMask(state.view === 'now' ? words.map((w) => ({ x: w.x, y: w.y - w.h / 2, w: w.w, h: w.h })) : []);
    frameDirty = true;
  };

  const visualTime = () => (reducedMotion.matches ? staticTime(track().preset) : state.elapsed);

  /* ───────────── Grain (generated locally) ───────────── */

  const makeGrain = () => {
    const c = document.createElement('canvas');
    c.width = c.height = 160;
    const g = c.getContext('2d');
    const img = g.createImageData(160, 160);
    for (let i = 0; i < img.data.length; i += 4) {
      const v = Math.random() * 255;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
      img.data[i + 3] = Math.random() < 0.5 ? 9 : 0;
    }
    g.putImageData(img, 0, 0);
    el.player.style.setProperty('--grain', `url(${c.toDataURL()})`);
  };

  /* ───────────── Pointer idling ───────────── */

  // The transport stays on screen permanently (it fades in once after load).
  // Inactivity only hides the pointer.
  const ui = { recent: false, timer: 0, hover: false, focus: false, drag: false, shown: false };

  const syncChrome = () => {
    const v = String(ui.shown);
    if (el.transport.dataset.visible !== v) el.transport.dataset.visible = v;
    const active = ui.recent || ui.hover || ui.focus || ui.drag || search.open || state.view !== 'now';
    el.player.dataset.idle = String(!active);
  };

  const poke = () => {
    ui.recent = true;
    clearTimeout(ui.timer);
    ui.timer = setTimeout(() => { ui.recent = false; syncChrome(); }, IDLE_MS);
    syncChrome();
  };

  const refreshFocusHold = () => {
    const focused = el.transport.querySelector(':focus-visible');
    ui.focus = !!focused && !('pointerFocus' in focused.dataset);
    syncChrome();
  };

  /* ───────────── Rendering ───────────── */

  let shownSecond = -1;

  const renderMeta = (animate) => {
    const tr = track();
    el.title.textContent = tr.title;
    el.miniArt.src = coverURLs[state.index];
    el.miniTitle.textContent = tr.title;
    el.miniArtist.textContent = tr.artist;
    el.artist.textContent = tr.artist;
    document.title = `${tr.title} — ${tr.artist}`;
    el.total.textContent = fmt(tr.duration);
    el.seek.setAttribute('aria-valuemax', String(tr.duration));
    const fade = animate && state.view === 'now'; // no entrance animation for a hidden poster
    drawCover(fade);
    updateMask();
    if (fade && !reducedMotion.matches) {
      el.meta.classList.remove('is-in');
      void el.meta.offsetWidth;
      el.meta.classList.add('is-in');
    }
    shownSecond = -1;
    renderProgress();
  };

  const renderProgress = () => {
    const tr = track();
    el.seek.style.setProperty('--p', String(clamp(state.elapsed / tr.duration, 0, 1)));
    const sec = Math.floor(state.elapsed);
    if (sec !== shownSecond) {
      shownSecond = sec;
      el.elapsed.textContent = fmt(state.elapsed);
      el.seek.setAttribute('aria-valuenow', String(sec));
      el.seek.setAttribute('aria-valuetext', t('seekValue', fmt(state.elapsed), fmt(tr.duration)));
    }
  };

  const renderPlay = () => {
    el.play.dataset.state = state.playing ? 'playing' : 'paused';
    el.play.setAttribute('aria-label', state.playing ? t('pause') : t('play'));
    el.play.dataset.tip = state.playing ? t('pauseTip') : t('playTip');
  };

  const renderVolume = () => {
    const level = state.muted ? 0 : state.volume;
    const pct = Math.round(level * 100);
    el.volume.style.setProperty('--p', String(level));
    el.volume.setAttribute('aria-valuenow', String(pct));
    el.volume.setAttribute('aria-valuetext', t('volumeValue', pct));
    const silent = state.muted || state.volume === 0;
    el.mute.dataset.muted = String(silent);
    el.mute.setAttribute('aria-label', silent ? t('unmute') : t('mute'));
    el.mute.dataset.tip = silent ? t('unmuteTip') : t('muteTip');
  };

  const REPEAT_LABEL = { off: 'repeatOff', all: 'repeatAll', one: 'repeatOne' };
  const renderModes = () => {
    el.shuffle.setAttribute('aria-pressed', String(state.shuffle));
    el.repeat.dataset.mode = state.repeat;
    el.repeat.setAttribute('aria-label', t(REPEAT_LABEL[state.repeat]));
    el.repeat.dataset.tip = t(REPEAT_LABEL[state.repeat]);
  };

  /* ───────────── Queue ───────────── */

  const buildOrder = () => {
    const all = TRACKS.map((_, i) => i);
    if (!state.shuffle) {
      state.order = all;
      return;
    }
    const rest = all.filter((i) => i !== state.index);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    state.order = [state.index, ...rest];
  };
  const queuePos = () => state.order.indexOf(state.index);
  const upcoming = () => {
    const pos = queuePos();
    const after = state.order.slice(pos + 1);
    return state.repeat === 'all' ? [...after, ...state.order.slice(0, pos)] : after;
  };

  /* ───────────── Playback actions ───────────── */

  const announce = () => {
    el.announce.textContent = t('announce', track().title, track().artist);
  };

  const setTrack = (i, { speak = true } = {}) => {
    state.index = (i + TRACKS.length) % TRACKS.length;
    state.elapsed = 0;
    if (!state.order.includes(state.index)) buildOrder();
    field.setPreset(track().preset);
    retargetPalette();
    frameDirty = true;
    renderMeta(true);
    renderViewLists();
    if (speak) announce();
  };

  const togglePlay = () => {
    state.playing = !state.playing;
    renderPlay();
  };

  const step = (dir) => {
    const n = state.order.length;
    const pos = queuePos();
    setTrack(state.order[(pos + dir + n) % n]);
  };

  const prevTrack = () => {
    if (state.elapsed > 3) {
      state.elapsed = 0;
      frameDirty = true;
      renderProgress();
    } else {
      step(-1);
    }
  };
  const nextTrack = () => step(1);

  const onTrackEnd = () => {
    if (state.repeat === 'one') {
      state.elapsed = 0;
      frameDirty = true;
      return;
    }
    const pos = queuePos();
    if (pos === state.order.length - 1 && state.repeat === 'off') {
      setTrack(state.order[0], { speak: false });
      state.playing = false;
      renderPlay();
      return;
    }
    step(1);
  };

  const seekTo = (s) => {
    state.elapsed = clamp(s, 0, track().duration - 0.05);
    frameDirty = true;
    renderProgress();
  };

  const setVolume = (v) => {
    state.volume = clamp(v, 0, 1);
    state.muted = false;
    storage.set(KEYS.volume, state.volume.toFixed(2));
    renderVolume();
  };

  const toggleMute = () => {
    if (state.volume === 0) {
      state.volume = 0.5;
      state.muted = false;
    } else {
      state.muted = !state.muted;
    }
    renderVolume();
  };

  const toggleShuffle = () => {
    state.shuffle = !state.shuffle;
    buildOrder();
    renderModes();
    renderViewLists();
  };

  const cycleRepeat = () => {
    state.repeat = { off: 'all', all: 'one', one: 'off' }[state.repeat];
    renderModes();
    renderViewLists();
  };

  /* ───────────── Sliders ───────────── */

  const bindSlider = (node, { min, max, step: inc, bigStep, get, set, onStart, onEnd }) => {
    let dragging = false;
    const valueAt = (clientX) => {
      const r = node.getBoundingClientRect();
      return min + clamp((clientX - r.left) / r.width, 0, 1) * (max() - min);
    };
    node.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      node.setPointerCapture(e.pointerId);
      dragging = true;
      node.dataset.dragging = '';
      ui.drag = true;
      onStart?.();
      set(valueAt(e.clientX));
      // Focus for arrow keys afterwards, but without the keyboard focus ring.
      node.dataset.pointerFocus = '';
      node.focus({ preventScroll: true, focusVisible: false });
      syncChrome();
    });
    node.addEventListener('pointermove', (e) => {
      if (dragging) set(valueAt(e.clientX));
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      delete node.dataset.dragging;
      ui.drag = false;
      onEnd?.();
      poke();
    };
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
    node.addEventListener('lostpointercapture', end);
    node.addEventListener('blur', () => { delete node.dataset.pointerFocus; });
    node.addEventListener('keydown', (e) => {
      if (e.key !== 'Shift') delete node.dataset.pointerFocus;
      const deltas = {
        ArrowRight: inc, ArrowUp: inc, ArrowLeft: -inc, ArrowDown: -inc,
        PageUp: bigStep, PageDown: -bigStep,
      };
      let next;
      if (e.key in deltas) next = get() + deltas[e.key];
      else if (e.key === 'Home') next = min;
      else if (e.key === 'End') next = max();
      else return;
      e.preventDefault();
      e.stopPropagation();
      set(clamp(next, min, max()));
    });
  };

  let seekDragging = false;
  bindSlider(el.seek, {
    min: 0,
    max: () => track().duration,
    step: 5,
    bigStep: 30,
    get: () => state.elapsed,
    set: seekTo,
    onStart: () => { seekDragging = true; },
    onEnd: () => { seekDragging = false; },
  });

  bindSlider(el.volume, {
    min: 0,
    max: () => 1,
    step: 0.05,
    bigStep: 0.2,
    get: () => (state.muted ? 0 : state.volume),
    set: setVolume,
  });

  /* ───────────── Search ───────────── */

  const search = {
    open: false,
    mode: null, // 'hover' | 'focus'
    closeTimer: 0,
    inSearch: false,
    items: [],
    active: 0,
    returnFocus: null,
  };

  const rank = (q) => {
    const scored = [];
    TRACKS.forEach((tr, i) => {
      const title = tr.title.toLowerCase();
      const artist = tr.artist.toLowerCase();
      let score = -1;
      if (title.startsWith(q)) score = 0;
      else if (artist.startsWith(q)) score = 1;
      else if (title.includes(` ${q}`)) score = 2;
      else if (artist.includes(` ${q}`)) score = 3;
      else if (title.includes(q)) score = 4;
      else if (artist.includes(q)) score = 5;
      if (score >= 0) scored.push({ i, score });
    });
    return scored.sort((a, b) => a.score - b.score || a.i - b.i).map((s) => s.i);
  };

  const span = (cls, text) => {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = text;
    return s;
  };
  const coverImgNode = (cls, i, size) => {
    const img = document.createElement('img');
    img.className = cls;
    img.src = coverURLs[i];
    img.alt = '';
    img.width = size;
    img.height = size;
    return img;
  };

  const renderResults = () => {
    const raw = el.input.value.trim();
    const q = raw.toLowerCase();
    const items = q ? rank(q) : TRACKS.map((_, i) => i);
    search.items = items;
    search.active = items.length ? clamp(search.active, 0, items.length - 1) : -1;

    el.resultsLabel.textContent = q ? t('matches', items.length) : t('allTracks');
    el.resultsLabel.hidden = !items.length;
    el.results.hidden = !items.length;
    el.empty.hidden = items.length > 0;
    el.empty.textContent = items.length ? '' : t('noResults', raw);

    el.results.replaceChildren(...items.map((ti, n) => {
      const tr = TRACKS[ti];
      const li = document.createElement('li');
      li.className = 'result';
      li.id = `result-${tr.id}`;
      li.setAttribute('role', 'option');
      li.dataset.pos = String(n);
      const text = span('result__text', '');
      text.append(span('result__title', tr.title), span('result__artist', tr.artist));
      const meta = span('result__meta', '');
      if (ti === state.index) meta.append(span('result__now', t('nowPlaying')));
      meta.append(span('result__dur', fmt(tr.duration)));
      li.append(coverImgNode('result__art', ti, 40), text, meta);
      return li;
    }));
    renderActive();
  };

  const renderActive = (scroll = false) => {
    const nodes = el.results.children;
    for (let n = 0; n < nodes.length; n++) nodes[n].setAttribute('aria-selected', String(n === search.active));
    const node = nodes[search.active];
    if (node) {
      el.input.setAttribute('aria-activedescendant', node.id);
      if (scroll) node.scrollIntoView({ block: 'nearest' });
    } else {
      el.input.removeAttribute('aria-activedescendant');
    }
  };

  const showPanel = () => {
    el.panel.hidden = false;
    el.input.setAttribute('aria-expanded', 'true');
    el.kbd.textContent = t('escHint');
    renderResults();
  };

  const openSearch = (mode) => {
    clearTimeout(search.closeTimer);
    if (!search.open) {
      search.open = true;
      search.active = 0;
      el.search.dataset.open = 'true';
    }
    if (mode === 'focus' || !search.mode) search.mode = mode;
    syncChrome();
  };

  const focusSearch = () => {
    const current = document.activeElement;
    if (current && current !== el.input && current !== document.body) search.returnFocus = current;
    openSearch('focus');
    el.input.focus({ preventScroll: true });
    el.input.select();
  };

  const scheduleClose = (ms) => {
    clearTimeout(search.closeTimer);
    search.closeTimer = setTimeout(() => {
      if (search.mode === 'hover' && !search.inSearch) closeSearch();
    }, ms);
  };

  const closeSearch = ({ restoreFocus = false } = {}) => {
    clearTimeout(search.closeTimer);
    if (!search.open) return;
    search.open = false;
    search.mode = null;
    el.search.dataset.open = 'false';
    el.panel.hidden = true;
    el.input.setAttribute('aria-expanded', 'false');
    el.input.removeAttribute('aria-activedescendant');
    el.kbd.textContent = IS_MAC ? '⌘K' : 'Ctrl K';

    if (el.search.contains(document.activeElement)) {
      const target = restoreFocus && search.returnFocus && document.contains(search.returnFocus) ? search.returnFocus : null;
      if (target) target.focus({ preventScroll: true });
      else el.input.blur();
    }
    search.returnFocus = null;
    el.input.value = '';
    poke();
  };

  const selectResult = (pos) => {
    const ti = search.items[pos];
    if (ti === undefined) return;
    closeSearch();
    setTrack(ti);
  };

  // Hovering the capsule expands it; leaving lets it settle back unless it has focus.
  el.search.addEventListener('pointerenter', () => {
    search.inSearch = true;
    clearTimeout(search.closeTimer);
    if (!search.open) openSearch('hover');
  });
  el.search.addEventListener('pointerleave', () => {
    search.inSearch = false;
    if (search.mode === 'hover') scheduleClose(SEARCH_LEAVE_GRACE_MS);
  });

  el.field.addEventListener('pointerdown', (e) => {
    if (e.target !== el.input) {
      e.preventDefault();
      el.input.focus({ preventScroll: true });
    }
  });

  el.input.addEventListener('focus', () => {
    openSearch('focus');
    showPanel();
  });

  el.search.addEventListener('focusout', (e) => {
    if (!search.open) return;
    if (e.relatedTarget && el.search.contains(e.relatedTarget)) return;
    requestAnimationFrame(() => {
      if (search.open && !el.search.contains(document.activeElement)) closeSearch();
    });
  });

  el.input.addEventListener('input', () => {
    search.active = 0;
    if (el.panel.hidden) showPanel();
    else renderResults();
  });

  el.input.addEventListener('keydown', (e) => {
    const count = search.items.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (el.panel.hidden) showPanel();
      if (!count) return;
      const dir = e.key === 'ArrowDown' ? 1 : -1;
      search.active = (search.active + dir + count) % count;
      renderActive(true);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (count && search.active >= 0) selectResult(search.active);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeSearch({ restoreFocus: true });
    }
  });

  el.results.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the input
  el.results.addEventListener('pointermove', (e) => {
    const li = e.target.closest('.result');
    if (!li) return;
    const pos = Number(li.dataset.pos);
    if (pos !== search.active) {
      search.active = pos;
      renderActive();
    }
  });
  el.results.addEventListener('click', (e) => {
    const li = e.target.closest('.result');
    if (li) selectResult(Number(li.dataset.pos));
  });

  /* ───────────── Views (main window) ───────────── */

  const trackButton = (cls, i) => {
    const tr = TRACKS[i];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.dataset.track = String(i);
    b.setAttribute('aria-label', t('playTrack', tr.title, tr.artist));
    if (i === state.index) b.setAttribute('aria-current', 'true');
    return b;
  };

  const queueRow = (i, now) => {
    const tr = TRACKS[i];
    const li = document.createElement('li');
    const b = trackButton(`row${now ? ' row--now' : ''}`, i);
    const text = span('row__text', '');
    text.append(span('row__title', tr.title), span('row__artist', tr.artist));
    b.append(coverImgNode('row__art', i, 52), text, span('row__dur', fmt(tr.duration)));
    li.append(b);
    return li;
  };

  const renderViewLists = () => {
    if (state.view === 'library') {
      el.libCount.textContent = t('tracksCount', TRACKS.length);
      el.libList.replaceChildren(...TRACKS.map((tr, i) => {
        const li = document.createElement('li');
        const b = trackButton('tile', i);
        b.append(coverImgNode('tile__art', i, 192), span('tile__title', tr.title), span('tile__artist', tr.artist));
        li.append(b);
        return li;
      }));
    } else if (state.view === 'queue') {
      el.queueNow.replaceChildren(queueRow(state.index, true));
      const next = upcoming();
      if (next.length) {
        el.queueList.replaceChildren(...next.map((i) => queueRow(i, false)));
      } else {
        const p = document.createElement('li');
        p.className = 'rows__empty';
        p.textContent = t('queueEnd');
        el.queueList.replaceChildren(p);
      }
    }
  };

  const renderSettings = () => {
    const values = { intensity: state.intensity, color: state.colorMode, lang: state.lang };
    document.querySelectorAll('[data-setting]').forEach((group) => {
      const current = values[group.dataset.setting];
      group.querySelectorAll('[role="radio"]').forEach((b) => {
        const on = b.dataset.value === current;
        b.setAttribute('aria-checked', String(on));
        b.tabIndex = on ? 0 : -1;
      });
    });
  };

  /* Sidebar sections switch what the main window shows; Now playing is the poster view. */
  const setView = (view) => {
    if (search.open) closeSearch();
    state.view = view;
    el.stage.dataset.view = view;
    el.navItems.forEach((b) => {
      if (b.dataset.view === view) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    el.views.forEach((v) => { v.hidden = v.dataset.view !== view; });
    renderViewLists();
    renderSettings();
    updateMask();
    syncChrome();
  };

  el.navItems.forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  el.miniNow = document.getElementById('miniNow');
  el.miniNow.addEventListener('click', () => setView('now'));

  el.stage.addEventListener('click', (e) => {
    const b = e.target.closest('.view [data-track]');
    if (b) setTrack(Number(b.dataset.track));
  });

  /* ───────────── Logo ───────────── */

  /* Built from pixels like the rest of the player: a lightning bolt + "STORM" in a 5×7 grid. */
  const LOGO = {
    bolt: ['...###', '..###.', '.###..', '######', '..###.', '.###..', '###...', '##....', '#.....'],
    S: ['.####', '#....', '#....', '.###.', '....#', '....#', '####.'],
    T: ['#####', '..#..', '..#..', '..#..', '..#..', '..#..', '..#..'],
    O: ['.###.', '#...#', '#...#', '#...#', '#...#', '#...#', '.###.'],
    R: ['####.', '#...#', '#...#', '####.', '#.#..', '#..#.', '#...#'],
    M: ['#...#', '##.##', '#.#.#', '#.#.#', '#...#', '#...#', '#...#'],
  };
  const renderLogo = () => {
    const svg = document.getElementById('logo');
    const NS = 'http://www.w3.org/2000/svg';
    const PX = 0.8; // a hairline gap between pixels, like the ripple grid
    const group = (cls, rows, ox, oy) => {
      const g = document.createElementNS(NS, 'g');
      g.setAttribute('class', cls);
      rows.forEach((row, y) => [...row].forEach((c, x) => {
        if (c !== '#') return;
        const r = document.createElementNS(NS, 'rect');
        r.setAttribute('x', String(ox + x));
        r.setAttribute('y', String(oy + y));
        r.setAttribute('width', String(PX));
        r.setAttribute('height', String(PX));
        g.append(r);
      }));
      return g;
    };
    const parts = [group('logo__bolt', LOGO.bolt, 0, 0)];
    let x = 9;
    for (const ch of 'STORM') {
      parts.push(group('logo__word', LOGO[ch], x, 1));
      x += 6;
    }
    const w = x - 1;
    svg.setAttribute('viewBox', `0 0 ${w} 9`);
    svg.style.width = `${w * 2.5}px`;
    svg.style.height = `${9 * 2.5}px`;
    svg.replaceChildren(...parts);
  };
  renderLogo();

  /* ───────────── Sidebar ───────────── */

  const renderSidebar = () => {
    el.player.dataset.sidebar = state.sidebar ? 'open' : 'closed';
    el.menuBtn.setAttribute('aria-expanded', String(state.sidebar));
    el.menuBtn.setAttribute('aria-label', t('showSidebar'));
    el.menuBtn.inert = state.sidebar; // hidden while the sidebar header shows the name
    el.sidebar.inert = !state.sidebar;
  };
  const toggleSidebar = () => {
    const hadFocus = el.sidebar.contains(document.activeElement) || document.activeElement === el.menuBtn;
    state.sidebar = !state.sidebar;
    storage.set(KEYS.sidebar, state.sidebar ? 'open' : 'closed');
    renderSidebar();
    if (hadFocus) (state.sidebar ? el.sidebarClose : el.menuBtn).focus({ preventScroll: true });
  };
  el.menuBtn.addEventListener('click', toggleSidebar);
  el.sidebarClose.addEventListener('click', toggleSidebar);

  const SETTERS = {
    intensity: (v) => {
      state.intensity = v;
      storage.set(KEYS.intensity, v);
      frameDirty = true;
    },
    color: (v) => {
      state.colorMode = v;
      storage.set(KEYS.color, v);
      retargetPalette();
    },
    lang: (v) => setLang(v),
  };
  document.querySelectorAll('[data-setting]').forEach((group) => {
    const radios = Array.from(group.querySelectorAll('[role="radio"]'));
    const choose = (b, focus) => {
      SETTERS[group.dataset.setting](b.dataset.value);
      renderSettings();
      if (focus) b.focus();
    };
    radios.forEach((b) => b.addEventListener('click', () => choose(b, false)));
    group.addEventListener('keydown', (e) => {
      if (!['ArrowRight', 'ArrowLeft', 'ArrowUp', 'ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      e.stopPropagation();
      const i = radios.findIndex((b) => b.getAttribute('aria-checked') === 'true');
      const dir = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
      choose(radios[(i + dir + radios.length) % radios.length], true);
    });
  });

  document.addEventListener('pointerdown', (e) => {
    if (search.open && !el.search.contains(e.target)) closeSearch();
  }, true);

  /* ───────────── Language ───────────── */

  const applyLang = () => {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach((n) => { n.textContent = t(n.dataset.i18n); });
    document.querySelectorAll('[data-i18n-label]').forEach((n) => n.setAttribute('aria-label', t(n.dataset.i18nLabel)));
    document.querySelectorAll('[data-i18n-tip]').forEach((n) => { n.dataset.tip = t(n.dataset.i18nTip); });
    document.querySelectorAll('.js-mod').forEach((n) => { n.textContent = IS_MAC ? '⌘' : 'Ctrl'; });
    el.input.placeholder = t('searchPlaceholder');
    el.input.setAttribute('aria-label', t('searchLabel'));
    el.coverImg.setAttribute('aria-label', t('coverAlt', track().title, track().artist));
    shownSecond = -1;
    renderProgress();
    renderPlay();
    renderVolume();
    renderModes();
    renderViewLists();
    renderSettings();
    renderSidebar();
    updateMask();
    if (search.open && !el.panel.hidden) {
      el.kbd.textContent = t('escHint');
      renderResults();
    }
  };

  const setLang = (lang) => {
    if (lang === state.lang) return;
    state.lang = lang;
    storage.set(KEYS.lang, lang);
    applyLang();
  };

  /* ───────────── Wiring ───────────── */

  el.play.addEventListener('click', togglePlay);
  el.prev.addEventListener('click', prevTrack);
  el.next.addEventListener('click', nextTrack);
  el.mute.addEventListener('click', toggleMute);
  el.shuffle.addEventListener('click', toggleShuffle);
  el.repeat.addEventListener('click', cycleRepeat);

  let lastPointer = { x: -1, y: -1 };
  document.addEventListener('pointermove', (e) => {
    // Ignore synthetic moves without travel so a still pointer lets the UI rest.
    if (e.clientX === lastPointer.x && e.clientY === lastPointer.y) return;
    lastPointer = { x: e.clientX, y: e.clientY };
    const target = e.target instanceof Element ? e.target : null;
    ui.hover = !!target?.closest('.transport__row, .seekrow, .volume');
    poke();
  }, { passive: true });

  document.documentElement.addEventListener('pointerleave', () => {
    ui.hover = false;
    syncChrome();
  });

  el.transport.addEventListener('focusin', () => { refreshFocusHold(); poke(); });
  el.transport.addEventListener('focusout', () => requestAnimationFrame(() => { refreshFocusHold(); poke(); }));

  const isTyping = (node) => node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement || node?.isContentEditable;
  const isControl = (node) => node instanceof HTMLButtonElement || node?.getAttribute?.('role') === 'slider';

  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (search.open && document.activeElement === el.input) closeSearch({ restoreFocus: true });
      else focusSearch();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      toggleSidebar();
      return;
    }

    if (e.key === 'Escape') {
      if (search.open) closeSearch({ restoreFocus: true });
      return;
    }

    poke();
    requestAnimationFrame(refreshFocusHold);

    const target = document.activeElement;
    if (isTyping(target) || e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === ' ' && !isControl(target)) {
      e.preventDefault();
      togglePlay();
    } else if ((e.key === 'm' || e.key === 'M') && !isControl(target)) {
      toggleMute();
    } else if (!isControl(target) && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      seekTo(state.elapsed + (e.key === 'ArrowRight' ? 5 : -5));
    }
  });

  let resizeQueued = false;
  window.addEventListener('resize', () => {
    if (resizeQueued) return;
    resizeQueued = true;
    requestAnimationFrame(() => {
      resizeQueued = false;
      layout();
    });
  });

  reducedMotion.addEventListener?.('change', () => { frameDirty = true; });

  // the main window narrows/widens with the sidebar: keep the ripple centred on the cover
  let stageQueued = false;
  new ResizeObserver(() => {
    if (stageQueued) return;
    stageQueued = true;
    requestAnimationFrame(() => {
      stageQueued = false;
      layout();
    });
  }).observe(el.stage);

  /* ───────────── Glass ───────────── */

  /* The lenses copy the artwork canvas; these layers sit on top of it in the DOM, so they are
     repainted into each lens backdrop: the cover, the text, and (for the play button) the shade. */
  const paintScene = (ctx) => {
    const c = el.cover.getBoundingClientRect();
    const coverAlpha = parseFloat(getComputedStyle(el.cover).opacity);
    if (!(coverAlpha > 0.01)) return;
    ctx.globalAlpha = coverAlpha;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(el.coverImg, c.left, c.top, c.width, c.height);
    ctx.globalAlpha = 1;
    ctx.imageSmoothingEnabled = true;
    ctx.textBaseline = 'middle';
    const meta = parseFloat(getComputedStyle(el.meta).opacity);
    ctx.globalAlpha = Number.isFinite(meta) ? meta : 1;
    for (const w of sceneText) {
      ctx.font = w.font;
      if ('letterSpacing' in ctx) ctx.letterSpacing = w.spacing === 'normal' ? '0px' : w.spacing;
      ctx.fillStyle = w.color;
      ctx.fillText(w.text, w.x, w.y);
    }
    ctx.globalAlpha = 1;
  };

  const paintTransportShade = (ctx) => {
    const opacity = parseFloat(getComputedStyle(el.transport, '::before').opacity) || 0;
    if (!opacity) return;
    const r = el.transport.getBoundingClientRect();
    const g = ctx.createLinearGradient(0, r.top, 0, r.bottom);
    g.addColorStop(0, 'rgba(5,5,5,0)');
    g.addColorStop(0.7, 'rgba(5,5,5,0.55)');
    g.addColorStop(1, 'rgba(5,5,5,0.7)');
    ctx.globalAlpha = opacity;
    ctx.fillStyle = g;
    ctx.fillRect(r.left, r.top, r.width, r.height);
    ctx.globalAlpha = 1;
  };
  const paintUnderTransport = (ctx) => { paintScene(ctx); paintTransportShade(ctx); };

  let lenses = [];
  const renderGlass = (now) => {
    for (const lens of lenses) lens.render();
  };

  /* ───────────── Clock ───────────── */

  let lastNow = performance.now();
  /* Paused breathing: the frozen rings drift slightly outward and back, like the same wave
     ebbing, instead of new rings being emitted. On resume the drift settles back smoothly. */
  const PAUSE_SWAY = 1;
  const PAUSE_PERIOD = 3.6;
  let lastSway = 0;
  let pausedFor = 0;
  let swayCarry = 0;
  let wasPlaying = state.playing;
  const nextSway = (dt) => {
    if (state.playing !== wasPlaying) {
      swayCarry = lastSway;
      pausedFor = 0;
      wasPlaying = state.playing;
    }
    swayCarry *= Math.exp(-dt / 0.35);
    if (Math.abs(swayCarry) < 1e-4) swayCarry = 0;
    if (state.playing || seekDragging) return swayCarry;
    pausedFor += dt;
    return swayCarry + PAUSE_SWAY * Math.sin((pausedFor / PAUSE_PERIOD) * Math.PI * 2);
  };

  /* The cover thumps on each beat like a speaker cone, and breathes with the rings when paused. */
  const renderCoverPulse = (vt, sway) => {
    let s = 1;
    if (!reducedMotion.matches) {
      const beat = 60 / track().preset.bpm;
      const phase = (vt % beat) / beat;
      const kick = state.playing ? Math.pow(Math.max(0, 1 - phase / 0.35), 2) : 0;
      s = 1 + 0.02 * kick + 0.008 * sway;
    }
    if (Math.abs(s - lastCoverScale) > 1e-4) {
      el.cover.style.transform = `scale(${s.toFixed(4)})`;
      lastCoverScale = s;
    }
  };

  const tick = (now) => {
    const dt = Math.min(0.25, (now - lastNow) / 1000);
    lastNow = now;

    if (state.playing && !seekDragging) {
      state.elapsed += dt;
      if (state.elapsed >= track().duration) onTrackEnd();
    }

    if (stepPalette(now)) frameDirty = true;
    // ripple steps back behind Library / Queue / Settings and returns for Now playing
    const gainTarget = GAIN[state.intensity] * VIEW_GAIN[state.view];
    if (Math.abs(field.gain - gainTarget) > 0.002) {
      field.gain += (gainTarget - field.gain) * (1 - Math.exp(-dt / 0.12));
      frameDirty = true;
    } else if (field.gain !== gainTarget) {
      field.gain = gainTarget;
      frameDirty = true;
    }
    const vt = visualTime();
    const sway = reducedMotion.matches ? 0 : nextSway(dt);
    if (frameDirty || vt !== lastFrameT || sway !== lastSway) {
      field.render(vt, sway);
      lastFrameT = vt;
      lastSway = sway;
      frameDirty = false;
    }
    renderCoverPulse(vt, sway);
    renderProgress();
    renderGlass(now);
    requestAnimationFrame(tick);
  };

  /* ───────────── Boot: the resting composition is complete on first paint ───────────── */

  renderSidebar(); // before anything reads layout, so a remembered open sidebar doesn't slide in on load
  makeGrain();
  field.setPreset(track().preset);
  field.setPalette(pal.current);
  field.gain = GAIN[state.intensity];
  applyAccent(pal.current);
  el.kbd.textContent = IS_MAC ? '⌘K' : 'Ctrl K';
  renderMeta(false);
  applyLang();
  layout();
  field.render(visualTime());
  lastFrameT = visualTime();
  frameDirty = false;
  requestAnimationFrame((now) => { lastNow = now; requestAnimationFrame(tick); });
  // let the resting composition paint first, then ease the controls in
  setTimeout(() => { ui.shown = true; syncChrome(); }, 450);

  const G = window.NocturneGlass;
  lenses = [
    G?.create(el.play, el.art, { bezel: 15, refract: 15, mag: 1.14, blur: 2.6, disperse: 0.18, paintOver: paintUnderTransport }),
    G?.create(el.volumePill, el.art, { bezel: 10, refract: 6, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.1, light: 0.7, shade: 0.35, paintOver: paintUnderTransport }),
    G?.create(el.menuBtn, el.art, { bezel: 10, refract: 6, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.1, light: 0.75, shade: 0.3, paintOver: paintScene }),
    // search: light glass — gentle bend, more frost so text stays readable
    G?.create(el.field, el.art, { bezel: 12, refract: 7, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.12, light: 0.75, paintOver: paintScene }),
    G?.create(el.panel, el.art, { bezel: 16, refract: 9, mag: 1.0, blur: 5, preblur: 5, disperse: 0.1, light: 0.6, paintOver: paintScene }),
  ].filter(Boolean);
  renderGlass(performance.now());

  // Small debugging/verification hook.
  window.nocturne = { state, setTrack, togglePlay, seekTo, setLang, openSearch: focusSearch, closeSearch, setView, toggleSidebar };
})();
