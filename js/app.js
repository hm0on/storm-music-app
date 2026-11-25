(function () {
  'use strict';

  const { TRACKS, START } = window.NocturneData;
  const STRINGS = window.NocturneI18n;
  const { RippleField, makeThumb, staticTime } = window.NocturneRipple;

  const LANG_KEY = 'nocturne:lang';
  const VOLUME_KEY = 'nocturne:volume';
  const IDLE_MS = 3000;
  const SEARCH_LEAVE_GRACE_MS = 320;
  const IS_MAC = /Mac|iPhone|iPad/i.test(navigator.userAgentData?.platform || navigator.platform || navigator.userAgent);

  const $ = (id) => document.getElementById(id);
  const el = {
    player: $('player'),
    art: $('art'),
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
    transport: $('transport'),
    elapsed: $('elapsed'),
    total: $('total'),
    prev: $('prevBtn'),
    play: $('playBtn'),
    next: $('nextBtn'),
    mute: $('muteBtn'),
    volume: $('volume'),
    seek: $('seek'),
    langBtns: Array.from(document.querySelectorAll('[data-lang]')),
  };

  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const storage = {
    get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  };
  const fmt = (s) => {
    const total = Math.max(0, Math.floor(s));
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  };

  /* ───────────── State ───────────── */

  const storedVolume = parseFloat(storage.get(VOLUME_KEY));
  const state = {
    index: START.index,
    elapsed: START.elapsed,
    playing: true,
    volume: Number.isFinite(storedVolume) ? clamp(storedVolume, 0, 1) : 0.72,
    muted: false,
    lang: storage.get(LANG_KEY) === 'ru' ? 'ru' : 'en',
  };
  const track = () => TRACKS[state.index];
  const t = (key, ...args) => {
    const v = STRINGS[state.lang][key];
    return typeof v === 'function' ? v(...args) : v;
  };

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  /* ───────────── Visualizer ───────────── */

  const field = new RippleField(el.art);
  const thumbs = TRACKS.map((tr) => makeThumb(tr.preset));
  let frameDirty = true;
  let lastFrameT = -1;

  const layout = () => {
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const cell = clamp(Math.round(W / 288), 4, 6);
    field.configure({ width: W, height: H, dpr, cell, gap: 1, centerX: W / 2, centerY: H * 0.42 });
    updateMask();
    frameDirty = true;
  };

  /* Dim the artwork under the title & artist so metadata always sits on a sparse area. */
  const updateMask = () => {
    const rects = [];
    const range = document.createRange();
    for (const node of [el.title, el.artist]) {
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) rects.push({ x: r.left, y: r.top, w: r.width, h: r.height });
    }
    field.setMask(rects);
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

  /* ───────────── Chrome visibility (transport) ───────────── */

  // The transport stays on screen permanently (it fades in once after load).
  // Inactivity now only hides the pointer.
  const ui = { recent: false, timer: 0, hover: false, focus: false, drag: false, shown: false };

  const syncChrome = () => {
    const v = String(ui.shown);
    if (el.transport.dataset.visible !== v) el.transport.dataset.visible = v;
    const active = ui.recent || ui.hover || ui.focus || ui.drag || search.open;
    el.player.dataset.idle = String(!active);
  };

  const poke = () => {
    ui.recent = true;
    clearTimeout(ui.timer);
    ui.timer = setTimeout(() => { ui.recent = false; syncChrome(); }, IDLE_MS);
    syncChrome();
  };

  const rest = () => {
    ui.recent = false;
    clearTimeout(ui.timer);
    syncChrome();
  };

  const refreshFocusHold = () => {
    const focused = el.transport.querySelector(':focus-visible');
    ui.focus = !!focused && !('pointerFocus' in focused.dataset);
    syncChrome();
  };

  /* ───────────── Metadata & transport rendering ───────────── */

  let shownSecond = -1;

  const renderMeta = (animate) => {
    const tr = track();
    el.title.textContent = tr.title;
    el.artist.textContent = tr.artist;
    document.title = `${tr.title} — ${tr.artist}`;
    el.total.textContent = fmt(tr.duration);
    el.seek.setAttribute('aria-valuemax', String(tr.duration));
    updateMask();
    if (animate && !reducedMotion.matches) {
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

  /* ───────────── Playback actions ───────────── */

  const announce = () => {
    el.announce.textContent = t('announce', track().title, track().artist);
  };

  const setTrack = (i, { speak = true } = {}) => {
    state.index = (i + TRACKS.length) % TRACKS.length;
    state.elapsed = 0;
    field.setPreset(track().preset);
    frameDirty = true;
    renderMeta(true);
    if (speak) announce();
  };

  const togglePlay = () => {
    state.playing = !state.playing;
    renderPlay();
  };

  const prevTrack = () => {
    if (state.elapsed > 3) {
      state.elapsed = 0;
      frameDirty = true;
      renderProgress();
    } else {
      setTrack(state.index - 1);
    }
  };

  const nextTrack = () => setTrack(state.index + 1);

  const seekTo = (s) => {
    state.elapsed = clamp(s, 0, track().duration - 0.05);
    frameDirty = true;
    renderProgress();
  };

  const setVolume = (v) => {
    state.volume = clamp(v, 0, 1);
    state.muted = false;
    storage.set(VOLUME_KEY, state.volume.toFixed(2));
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

  /* ───────────── Sliders ───────────── */

  const bindSlider = (node, { min, max, step, bigStep, get, set, onStart, onEnd }) => {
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
        ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step,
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

    const nodes = items.map((ti, n) => {
      const tr = TRACKS[ti];
      const li = document.createElement('li');
      li.className = 'result';
      li.id = `result-${tr.id}`;
      li.setAttribute('role', 'option');
      li.dataset.track = String(ti);
      li.dataset.pos = String(n);

      const img = document.createElement('img');
      img.className = 'result__art';
      img.src = thumbs[ti];
      img.alt = '';
      img.width = 40;
      img.height = 40;

      const text = document.createElement('span');
      text.className = 'result__text';
      const title = document.createElement('span');
      title.className = 'result__title';
      title.textContent = tr.title;
      const artist = document.createElement('span');
      artist.className = 'result__artist';
      artist.textContent = tr.artist;
      text.append(title, artist);

      const meta = document.createElement('span');
      meta.className = 'result__meta';
      if (ti === state.index) {
        const now = document.createElement('span');
        now.className = 'result__now';
        now.textContent = t('nowPlaying');
        meta.append(now);
      }
      const dur = document.createElement('span');
      dur.className = 'result__dur';
      dur.textContent = fmt(tr.duration);
      meta.append(dur);

      li.append(img, text, meta);
      return li;
    });
    el.results.replaceChildren(...nodes);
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

  // Clicking anywhere on the field places the caret in the input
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
    // Focus moved elsewhere (Tab, click outside): close the temporary surface.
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

  document.addEventListener('pointerdown', (e) => {
    if (search.open && !el.search.contains(e.target)) closeSearch();
  }, true);

  /* ───────────── Language ───────────── */

  const applyLang = () => {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n-label]').forEach((n) => n.setAttribute('aria-label', t(n.dataset.i18nLabel)));
    document.querySelectorAll('[data-i18n-tip]').forEach((n) => { n.dataset.tip = t(n.dataset.i18nTip); });
    el.input.placeholder = t('searchPlaceholder');
    el.input.setAttribute('aria-label', t('searchLabel'));
    el.langBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang)));
    shownSecond = -1;
    renderProgress();
    renderPlay();
    renderVolume();
    if (search.open && !el.panel.hidden) {
      el.kbd.textContent = t('escHint');
      renderResults();
    }
  };

  const setLang = (lang) => {
    if (lang === state.lang) return;
    state.lang = lang;
    storage.set(LANG_KEY, lang);
    applyLang();
  };

  /* ───────────── Wiring ───────────── */

  el.play.addEventListener('click', togglePlay);
  el.prev.addEventListener('click', prevTrack);
  el.next.addEventListener('click', nextTrack);
  el.mute.addEventListener('click', toggleMute);
  el.langBtns.forEach((b) => b.addEventListener('click', () => setLang(b.dataset.lang)));

  let lastPointer = { x: -1, y: -1 };
  document.addEventListener('pointermove', (e) => {
    // Ignore synthetic moves without travel so a still pointer lets the UI rest.
    if (e.clientX === lastPointer.x && e.clientY === lastPointer.y) return;
    lastPointer = { x: e.clientX, y: e.clientY };
    const target = e.target instanceof Element ? e.target : null;
    ui.hover = !!target?.closest('.transport__row, .seek');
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

    if (e.key === 'Escape') {
      if (search.open) closeSearch({ restoreFocus: true });
      else rest();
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

  /* ───────────── Clock ───────────── */

  let lenses = [];
  // Glass surfaces are always on screen now, so they refract every frame (hidden hosts skip themselves).
  const renderGlass = () => {
    for (const lens of lenses) lens.render();
  };

  let lastNow = performance.now();
  /* Paused breathing: the frozen rings drift slightly outward and back, like the same wave
     ebbing, instead of new rings being emitted. On resume the drift settles back smoothly. */
  const PAUSE_SWAY = 1;       // full ebb: rings drift ~4.5 cells out and back
  const PAUSE_PERIOD = 3.6;   // seconds per out-and-back
  let lastSway = 0;
  let pausedFor = 0;
  let swayCarry = 0;
  let wasPlaying = state.playing;
  const nextSway = (dt) => {
    if (state.playing !== wasPlaying) {
      swayCarry = lastSway; // continue from where the drift is, then let it settle
      pausedFor = 0;
      wasPlaying = state.playing;
    }
    swayCarry *= Math.exp(-dt / 0.35);
    if (Math.abs(swayCarry) < 1e-4) swayCarry = 0;
    if (state.playing || seekDragging) return swayCarry;
    pausedFor += dt;
    return swayCarry + PAUSE_SWAY * Math.sin((pausedFor / PAUSE_PERIOD) * Math.PI * 2);
  };

  const tick = (now) => {
    const dt = Math.min(0.25, (now - lastNow) / 1000);
    lastNow = now;

    if (state.playing && !seekDragging) {
      state.elapsed += dt;
      if (state.elapsed >= track().duration) setTrack(state.index + 1, { speak: true });
    }

    const vt = visualTime();
    const sway = reducedMotion.matches ? 0 : nextSway(dt);
    if (frameDirty || vt !== lastFrameT || sway !== lastSway) {
      field.render(vt, sway);
      lastFrameT = vt;
      lastSway = sway;
      frameDirty = false;
    }
    renderProgress();
    renderGlass();
    requestAnimationFrame(tick);
  };

  /* ───────────── Boot: the resting composition is complete on first paint ───────────── */

  makeGrain();
  field.setPreset(track().preset);
  el.kbd.textContent = IS_MAC ? '⌘K' : 'Ctrl K';
  applyLang();
  renderMeta(false);
  layout();
  field.render(visualTime());
  lastFrameT = visualTime();
  frameDirty = false;
  requestAnimationFrame((now) => { lastNow = now; requestAnimationFrame(tick); });
  // let the resting composition paint first, then ease the controls in
  setTimeout(() => { ui.shown = true; syncChrome(); }, 450);

  /* Liquid glass: lenses sample the live artwork every frame while the transport is on screen. */
  const transportShade = (ctx) => {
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
  const G = window.NocturneGlass;
  lenses = [
    G?.create(el.play, el.art, { bezel: 15, refract: 15, mag: 1.14, blur: 2.6, disperse: 0.18, paintOver: transportShade }),
    // search: light glass — gentle bend, more frost so text stays readable
    G?.create(el.field, el.art, { bezel: 12, refract: 7, mag: 1.0, blur: 4, preblur: 1.5, disperse: 0.12, light: 0.75 }),
    G?.create(el.panel, el.art, { bezel: 16, refract: 9, mag: 1.0, blur: 5, preblur: 5, disperse: 0.1, light: 0.6 }),
  ].filter(Boolean);
  lenses.forEach((lens) => lens.render());

  // Small debugging/verification hook.
  window.nocturne = { state, setTrack, togglePlay, seekTo, setLang, openSearch: focusSearch, closeSearch };
})();
