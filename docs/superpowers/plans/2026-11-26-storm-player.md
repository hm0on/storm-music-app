# Storm Player Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Десктоп-плеер Storm (macOS + Windows): интерфейс из `prototype/`, музыка и «Моя волна» из Яндекс Музыки пользователя, всё играет внутри приложения.

**Architecture:** Tauri 2. UI — React + TS (порт прототипа, визуал 1:1). Rust-ядро — единственное место, знающее про Яндекс: вход (device flow + keychain), клиент API, локальный стрим-сервер, который расшифровывает `encraw` (AES-128-CTR) на лету с поддержкой Range. UI получает данные через типизированные tauri-команды и играет `<audio src="http://127.0.0.1:{port}/stream/{id}">`.

**Tech Stack:** Tauri 2, Vite, React 19, TypeScript, zustand, vitest; Rust: tokio, reqwest, axum, serde, aes + ctr, hmac + sha2, base64, keyring, tauri-specta.

**Spec:** `docs/superpowers/specs/2026-11-26-storm-player-design.md`

## Global Constraints

- Прототип переезжает в `prototype/` и остаётся эталоном вида; визуальные модули переносятся с логикой 1:1.
- Приложение никогда не видит пароль Яндекса: только OAuth Device Flow, client_id `23cabbbdc6cd418abb4b39c32c41195d`, client_secret `53bc75238f0c4d08a118e51fe9203300`.
- Токен — только в системном хранилище ключей (`keyring`, service `storm-player`, user `yandex`).
- API: `https://api.music.yandex.net`, заголовок `Authorization: OAuth <token>`.
- `get-file-info`: ключ подписи `kzqU4XhfCaY6B6JTHODeq5`, заголовок `X-Yandex-Music-Client: YandexMusicDesktopAppWindows/5.95.0`, сообщение `"{ts}{trackId}{quality}{codecs.join('')}{transport}"`, подпись = base64(HMAC-SHA256) без последнего символа, `transports=encraw`.
- Кодеки: `flac-mp4` только если `canPlayType('audio/mp4; codecs="flac"')` не пустой; базовый список `aac-mp4, aac, he-aac-mp4, he-aac, mp3`.
- Расшифровка: AES-128-CTR, ключ = hex из `download_info.key`, счётчик = `offset / 16` (big-endian, 128 бит), пропустить `offset % 16` байт.
- Заглушка параметров волны: `bpm=120, energy=0.5, hue=23` = параметров нет.
- Обложки: `https://` + `coverUri` с `%%` → `400x400`, `<img crossOrigin="anonymous">`.
- Стрим-сервер слушает только `127.0.0.1`, порт из диапазона 9100–9109.
- Весь код Яндекса — в `src-tauri/src/yandex/`; остальное ядро работает через трейт `Source`.
- Тексты интерфейса — EN/RU через `src/i18n.ts`, как в прототипе.

## Review Focus

1. **Токен отозван/протух посреди сессии (401):** приложение показывает экран входа, а не молча перестаёт играть. → тест в Task 6.
2. **Быстрые нажатия «следующий»:** поздно пришедшая загрузка или feedback старого трека не перебивает текущий. → тест в Task 9.
3. **`<audio>` шлёт `Range: bytes=N-` (без конца) и Range за концом файла:** сервер отвечает 206 с верным `Content-Range` или 416, а не падает. → тест в Task 7.
4. **Сеть/CDN оборвались посреди трека:** ошибка трека → сообщение и переход к следующему, без зависания. → тест в Task 9.
5. **Webview не умеет `flac-mp4`:** запрашиваем без lossless, звук играет. → тест в Task 9.

---

## Prerequisites (до Task 1)

- [ ] Установить Rust (stable) через rustup и pnpm (`npm i -g pnpm`). На macOS — Xcode Command Line Tools. **Требует подтверждения пользователя.**
- [ ] `git init` в корне репозитория (сейчас его нет), `.gitignore` дополнить: `node_modules/`, `dist/`, `src-tauri/target/`, `src-tauri/tests/fixtures/private/`.

### Task 1: Каркас Tauri + перенос прототипа

**Files:**
- Move: `index.html, styles.css, js/` → `prototype/` (`.claude/launch.json` поправить путь сервера прототипа на `prototype/`)
- Create: `package.json, vite.config.ts, tsconfig.json, index.html, src/main.tsx, src/App.tsx, src-tauri/` (шаблон `create-tauri-app`, React-TS, pnpm)
- Modify: `src-tauri/tauri.conf.json` — `productName: "Storm"`, identifier `dev.storm.player`, окно 1200×800, min 900×600, фон `#050505`; macOS: `titleBarStyle: "Overlay"`, `hiddenTitle: true`.
- Add to `.claude/launch.json`: конфиг `app` (`pnpm dev`, порт 1420).

- [ ] **Step 1:** Сгенерировать шаблон, добавить `vitest` и скрипт `test`, добавить `zustand`.
- [ ] **Step 2:** Тест-заглушка `src/smoke.test.ts` (`expect(1).toBe(1)`) и `#[test] fn smoke()` в `src-tauri/src/lib.rs`.
- [ ] **Step 3:** Run: `pnpm test && (cd src-tauri && cargo test)` — Expected: оба PASS.
- [ ] **Step 4:** Run: `pnpm tauri dev` — Expected: открывается чёрное окно «Storm»; прототип по-прежнему открывается через конфиг `player`.
- [ ] **Step 5:** Commit `chore: scaffold tauri app, move prototype`.

### Task 2: Визуальные модули в TS

**Files:**
- Create: `src/visual/ripple.ts` (порт `prototype/js/ripple.js`), `src/visual/glass.ts` (порт `glass.js`), `src/visual/palette.ts` (из `covers.js` — только OKLCH, `ripplePalette`, `mixPalette`, `AMBER`, `extractHue`; генератор пиксельных обложек не переносить)
- Test: `src/visual/palette.test.ts`, `src/visual/ripple.test.ts`

**Interfaces:**
- Produces:
  - `type RipplePreset = { seed: number; bpm: number; life: number; speed: number; reach: number; thick: number[]; amp: number[]; segs: [number, number]; gap: number; tail: number; offbeat: number; every?: number }`
  - `class RippleField` (API как в прототипе: `configure, setMask, setPreset, setPalette, render(t, sway)`, поле `gain`), `staticTime(p: RipplePreset): number`
  - `type Palette = { levels: string[]; glow: (number[] | null)[]; rgb: number[][] }`; `ripplePalette(hue: number): Palette`; `mixPalette(a, b, k): Palette`; `AMBER: Palette`
  - `extractHue(img: ImageData): number | null` — `null`, если насыщенных пикселей нет (серые обложки)
  - `createLens(host: HTMLElement, source: HTMLCanvasElement, opts: LensOptions): LiquidLens | null`

- [ ] **Step 1: Тесты**
```ts
test('extractHue finds dominant saturated hue', () => {
  const img = solidImageData(32, 32, [230, 60, 40]); // красно-оранжевый
  expect(extractHue(img)).toBeGreaterThan(15); expect(extractHue(img)).toBeLessThan(45);
});
test('extractHue returns null for grey', () => {
  expect(extractHue(solidImageData(32, 32, [153, 153, 153]))).toBeNull();
});
test('mixPalette endpoints', () => {
  const a = ripplePalette(30), b = ripplePalette(200);
  expect(mixPalette(a, b, 0).levels).toEqual(a.levels);
  expect(mixPalette(a, b, 1).levels).toEqual(b.levels);
});
test('staticTime', () => expect(staticTime({ ...P, bpm: 60, life: 5 })).toBeCloseTo(6.3));
```
- [ ] **Step 2:** Run `pnpm test src/visual` — FAIL (модулей нет).
- [ ] **Step 3:** Перенести модули. `extractHue` в прототипе принимает canvas — здесь принимает `ImageData` (вызывающий сам уменьшает обложку до 32×32) и возвращает `null` вместо дефолта.
- [ ] **Step 4:** Run `pnpm test src/visual` — PASS.
- [ ] **Step 5:** Commit `feat: port ripple, glass and palette to TS`.

### Task 3: Модель трека, пресет ряби, очередь

**Files:**
- Create: `src/player/types.ts`, `src/player/preset.ts`, `src/player/queue.ts`
- Test: `src/player/preset.test.ts`, `src/player/queue.test.ts`

**Interfaces:**
- Produces:
  - `type Track = { id: string; albumId: string | null; title: string; artists: string[]; durationMs: number; coverUrl: string | null; accentColor: string | null; params: TrackParams | null; loudnessLufs: number | null; liked: boolean }` (`loudnessLufs` — `r128.i` из метаданных трека)
  - `type TrackParams = { bpm: number; energy: number; hue: number }`
  - `presetFor(track: Track): RipplePreset`
  - `type PlayContext = { kind: 'wave'; sessionId: string; batchId: string } | { kind: 'list'; source: 'likes' | 'search' }`
  - `type QueueState = { context: PlayContext; tracks: Track[]; order: number[]; index: number; shuffle: boolean; repeat: 'off' | 'all' | 'one' }`
  - `next(q): QueueState | null` (null = конец), `prev(q, elapsedSec): { q: QueueState; restart: boolean }`, `upcoming(q): Track[]`, `setShuffle(q, on, rand?: () => number)`, `appendWave(q, tracks: Track[], batchId: string)`, `needsMoreWave(q): boolean` (true, если в волне после текущего ≤ 2 трека)

- [ ] **Step 1: Тесты**
```ts
test('placeholder params fall back to hash', () => {
  const a = presetFor({ ...T, id: '1', params: { bpm: 120, energy: 0.5, hue: 23 } });
  const b = presetFor({ ...T, id: '1', params: null });
  expect(a).toEqual(b); expect(a.bpm).toBeGreaterThanOrEqual(90); expect(a.bpm).toBeLessThanOrEqual(110);
});
test('real params drive bpm and energy', () => {
  const lo = presetFor({ ...T, params: { bpm: 135, energy: 0.1, hue: 74 } });
  const hi = presetFor({ ...T, params: { bpm: 135, energy: 0.97, hue: 74 } });
  expect(lo.bpm).toBe(135); expect(hi.speed).toBeGreaterThan(lo.speed); expect(hi.reach).toBeGreaterThanOrEqual(lo.reach);
});
test('presetFor is deterministic', () => expect(presetFor(T)).toEqual(presetFor(T)));
test('wave: shuffle/repeat ignored, needsMoreWave at <=2 left', () => { /* 4 трека, index 1 → true */ });
test('list repeat all wraps; repeat off ends with null', () => { /* ... */ });
test('prev restarts when elapsed > 3s', () => expect(prev(q, 5).restart).toBe(true));
```
- [ ] **Step 2:** Run `pnpm test src/player` — FAIL.
- [ ] **Step 3:** Реализовать. `presetFor`: energy 0..1 линейно в `speed` 1.15→2.2, `reach` 0.92→1.06, `life` 3.2→7, `segs`, `thick`/`amp` — из таблицы 8 пресетов прототипа (`prototype/js/data.js`), выбранной по `hash(id) % 8`; `seed = hash(id)`. Логику shuffle/repeat/upcoming перенести из `prototype/js/app.js` (`buildOrder`, `upcoming`, `onTrackEnd`).
- [ ] **Step 4:** Run `pnpm test src/player` — PASS.
- [ ] **Step 5:** Commit `feat: track model, ripple presets, queue logic`.

### Task 4: Интерфейс на фейковых данных

**Files:**
- Create: `src/styles.css` (копия `prototype/styles.css` + стили новых элементов), `src/i18n.ts` (из `prototype/js/i18n.js` + новые строки: like/unlike, login*, quality*, account, logout, errors*), `src/player/store.ts` (zustand), `src/player/fakeSource.ts`, `src/ui/` компоненты: `Player.tsx, Sidebar.tsx, MenuButton.tsx, NowPlaying.tsx, Transport.tsx, Search.tsx, LibraryView.tsx, QueueView.tsx, SettingsView.tsx, Announcer.tsx`, `src/ui/useVisual.ts` (rAF-цикл: рябь, стекло, пульс обложки, маска текста — перенос из `app.js`)
- Test: `src/player/store.test.ts`

**Interfaces:**
- Consumes: Task 2, Task 3.
- Produces:
  - `interface Source { wave(seeds?: string[]): Promise<{ sessionId: string; batchId: string; tracks: Track[] }>; waveMore(sessionId: string, queue: string[]): Promise<{ batchId: string; tracks: Track[] }>; likes(): Promise<Track[]>; search(q: string): Promise<{ tracks: Track[]; artists: { id: string; name: string; coverUrl: string | null }[] }>; setLiked(t: Track, on: boolean): Promise<void>; feedback(e: WaveEvent): void }`
  - `type WaveEvent = { kind: 'radioStarted' | 'trackStarted' | 'trackFinished' | 'skip'; sessionId: string; batchId: string; trackId?: string; playedSec?: number }`
  - `interface Engine { load(t: Track): void; play(): void; pause(): void; seek(sec: number): void; setVolume(v: number, muted: boolean): void; preload(t: Track | null): void; currentTime(): number; on(ev: 'time' | 'ended' | 'error' | 'playing', cb: (arg?: unknown) => void): () => void }`
  - `useStore` с полями прототипа (`view, sidebar, lang, intensity, colorMode, volume, muted, playing, elapsed`) + `queue: QueueState | null`, `status: 'boot' | 'login' | 'ready'`, `toast: string | null` и действиями `togglePlay, nextTrack, prevTrack, seekTo, setVolume, toggleMute, toggleShuffle, cycleRepeat, setView, toggleSidebar, setLang, playList(tracks, i, source), startWave(), toggleLike()`.
  - `FakeSource` и `FakeEngine` (время идёт по таймеру) — для этой задачи и тестов.

- [ ] **Step 1: Тест стора** — `nextTrack` в волне при `needsMoreWave` вызывает `source.waveMore` один раз и шлёт `skip` с `playedSec`; `toggleLike` вызывает `setLiked` и меняет `liked`.
- [ ] **Step 2:** Run `pnpm test src/player/store` — FAIL.
- [ ] **Step 3:** Реализовать стор и компоненты. Разметка и классы — как в `prototype/index.html`; DOM-логику `app.js` (поиск hover/focus, слайдеры, горячие клавиши, idle, sidebar) перенести в компоненты/хуки. Новые элементы: кнопка лайка (сердце, класс `icon-btn icon-btn--mode`, `aria-pressed`) между `nextBtn` и `repeatBtn`; в волне кнопки shuffle/repeat скрыты. Обложка — `<img crossOrigin="anonymous">` вместо canvas; стекло (`paintScene`) рисует её из `<img>` со сглаживанием. Палитра: `extractHue` по обложке, уменьшенной до 32×32 → `ripplePalette`; если `null` и `accentColor` насыщенный — его оттенок; иначе `AMBER`. Время ряби = `engine.currentTime()`.
- [ ] **Step 4:** Run `pnpm test` — PASS.
- [ ] **Step 5: Визуальная проверка.** `pnpm dev` и прототип рядом в браузере, одинаковый размер окна: Now playing, сайдбар открыт/закрыт, поиск, Library, Queue, Settings, пауза. Expected: совпадает, кроме обложки (обычная картинка) и кнопки лайка.
- [ ] **Step 6:** Commit `feat: port UI to React with fake data`.

### Task 5: Rust — подпись и расшифровка

**Files:**
- Create: `src-tauri/src/yandex/mod.rs`, `src-tauri/src/yandex/sign.rs`, `src-tauri/src/crypto.rs`

**Interfaces:**
- Produces: `yandex::sign::file_info_sign(ts: i64, track_id: &str, quality: &str, codecs: &[&str], transport: &str) -> String`; `crypto::CtrDecryptor::new(key_hex: &str, offset: u64) -> Result<Self>` с `fn apply(&mut self, buf: &mut [u8])` (потоковая расшифровка с любого смещения).

- [ ] **Step 1: Тесты**
```rust
#[test] fn sign_matches_reference() {
  let codecs = ["flac-mp4","aac-mp4","aac","he-aac-mp4","he-aac","mp3"];
  assert_eq!(file_info_sign(1700000000, "144703685", "lossless", &codecs, "encraw"),
             "X8HsR7K1O3w45DqLc571xmh6f4C9r3Xy6RKsJKKUkR8");
}
const KEY: &str = "000102030405060708090a0b0c0d0e0f"; // plaintext = bytes 0..64
const CT: &str = "c6a03934838a5d8567468b69adc5d6766357018681d5a2095162a7f879e9331569f7a570bdbe80abcba050434cac9eb2899c191d005ff40f68640c65a08ac269";
#[test] fn decrypt_from_zero() { /* apply на всём CT → 0..64 */ }
#[test] fn decrypt_from_unaligned_offset_in_chunks() { /* offset 7, куски 5 и 30 байт → 7..42 */ }
```
- [ ] **Step 2:** Run `cargo test yandex::sign crypto` — FAIL.
- [ ] **Step 3:** Реализовать (`hmac`, `sha2`, `base64`, `aes`, `ctr::Ctr128BE`).
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `feat(core): file-info signing and CTR decryption`.

### Task 6: Rust — вход и клиент API

**Files:**
- Create: `src-tauri/src/auth.rs`, `src-tauri/src/yandex/client.rs`, `src-tauri/src/yandex/models.rs`, `src-tauri/src/source.rs`, `src-tauri/src/commands.rs`, `scripts/capture_fixtures.py`, `src-tauri/tests/fixtures/*.json`
- Modify: `src-tauri/src/lib.rs` (регистрация команд, генерация `src/bindings.ts` через tauri-specta)

**Interfaces:**
- Consumes: Task 5.
- Produces:
  - Rust DTO `Track` с теми же полями, что TS `Track` (Task 3), `serde(rename_all = "camelCase")`.
  - `trait Source { async fn wave_new(&self) -> Result<WaveBatch>; async fn wave_tracks(&self, session: &str, queue: &[String]) -> Result<WaveBatch>; async fn feedback(&self, e: WaveEvent) -> Result<()>; async fn likes(&self) -> Result<Vec<Track>>; async fn set_liked(&self, id: &str, on: bool) -> Result<()>; async fn search(&self, q: &str) -> Result<SearchResult>; async fn stream_info(&self, id: &str, codecs: &[String]) -> Result<StreamInfo> }`, `StreamInfo { url: String, key: Option<String>, codec: String, bitrate: u32 }`
  - Ошибки: `enum CoreError { Unauthorized, Network(String), Api(String) }`, сериализуются в `{ kind, message }`.
  - Команды: `auth_status() -> bool`, `account() -> Account { login, has_plus }`, `auth_start() -> DeviceCode { user_code, verification_url, expires_in, interval }`, `auth_poll() -> AuthPoll { pending | done | expired }`, `logout()`, `wave_new()`, `wave_tracks(session, queue)`, `wave_feedback(event)`, `likes()`, `set_liked(id, on)`, `search(q)`, `stream_port() -> u16`.
- Эндпоинты (база `https://api.music.yandex.net`): `/account/status`; `/users/{uid}/likes/tracks` + `POST /tracks` (`track-ids`, пачки по 100); `POST /users/{uid}/likes/tracks/add-multiple|remove` (`track-ids`); `/search?text=&type=all&page=0`; `POST /rotor/session/new` (`seeds: ["user:onyourwave"]`, `includeTracksInResponse: true`); `POST /rotor/session/{id}/tracks` (`queue`); `POST /rotor/session/{id}/feedback` (`event: { type, timestamp, trackId?, totalPlayedSeconds? }, batchId`); `/get-file-info` (Global Constraints). Точные формы тел сверять с `MarshalX/yandex-music-api` (`yandex_music/_client/rotor_sessions.py`, `rotor/session_event.py`).

- [ ] **Step 1:** `scripts/capture_fixtures.py` (venv с `yandex-music`) сохраняет сырые ответы `account_status, likes, tracks, search, rotor_session_new, rotor_session_tracks, get_file_info` в `src-tauri/tests/fixtures/private/`, затем копию с заменой login/uid/email/имени на `test` — в `src-tauri/tests/fixtures/`. В git только обезличенные.
- [ ] **Step 2: Тесты разбора** — `parse_wave_session(fixture)` даёт ≥1 трек с `coverUrl`, начинающимся с `https://`, и `durationMs > 0`; трек с параметрами `120/0.5/23` даёт `params: Some(..)` (фильтр заглушки — в TS); `parse_file_info` даёт `codec` и `key`; HTTP 401 от любого эндпоинта → `CoreError::Unauthorized` (тест на фейковом axum-сервере).
- [ ] **Step 3:** Run `cargo test` — FAIL.
- [ ] **Step 4:** Реализовать: `auth.rs` (POST `https://oauth.yandex.ru/device/code` с `client_id, device_id, device_name="Storm"`; POST `/token` с `grant_type=device_code`; `authorization_pending` → pending; токен → keyring), клиент на reqwest, `source.rs` с `YandexSource`.
- [ ] **Step 5:** Run `cargo test` — PASS.
- [ ] **Step 6:** Commit `feat(core): yandex auth and API client`.

### Task 7: Rust — стрим-сервер

**Files:**
- Create: `src-tauri/src/stream.rs`
- Modify: `src-tauri/src/lib.rs` (запуск при старте, порт → состояние Tauri)

**Interfaces:**
- Consumes: `Source::stream_info`, `CtrDecryptor`.
- Produces: `GET http://127.0.0.1:{port}/stream/{trackId}?codecs=a,b,c` — ответ 200/206 с телом расшифрованного файла; `Content-Type`: `audio/mp4` для `*-mp4`, `audio/aac`, `audio/mpeg`, `audio/flac`; `Accept-Ranges: bytes`; `Access-Control-Allow-Origin: *`. `StreamInfo` кешируется на трек на 10 минут.

- [ ] **Step 1: Тесты** (фейковый upstream на axum отдаёт CT из Task 5 с поддержкой Range; фейковый `Source` возвращает его URL и `KEY`):
  - без Range → 200, тело = `0..64`;
  - `Range: bytes=7-` → 206, `Content-Range: bytes 7-63/64`, тело = `7..64`;
  - `Range: bytes=10-19` → 206, тело = `10..20`;
  - `Range: bytes=100-` → 416 с `Content-Range: bytes */64`;
  - upstream 5xx → 502.
- [ ] **Step 2:** Run `cargo test stream` — FAIL.
- [ ] **Step 3:** Реализовать: проксировать Range в upstream, тело стримом через `CtrDecryptor::new(key, start)`; `key: None` → без расшифровки.
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** Commit `feat(core): local decrypting stream server`.

### Task 8: Экран входа и загрузка

**Files:**
- Create: `src/api.ts` (обёртки над `src/bindings.ts`, ошибки → `CoreError`), `src/player/yandexSource.ts` (`Source` поверх команд), `src/ui/LoginView.tsx`
- Modify: `src/player/store.ts` (`status`), `src/ui/Player.tsx`, `src/i18n.ts`

**Interfaces:**
- Consumes: команды Task 6, `Source` из Task 4.

- [ ] **Step 1: Тест стора** — `boot()`: `auth_status=false` → `status='login'`; `true` → `startWave()` и `status='ready'`; `account().hasPlus=false` → тост `noPlus` (играем что дадут); любая команда с `Unauthorized` → `status='login'`, очередь остановлена. (Команда `account() -> { login, hasPlus }` добавляется в Task 6 рядом с `auth_status`.)
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** `LoginView` в стиле прототипа (тёмный фон, рябь в режиме покоя, крупный код, кнопка «Открыть ya.ru/device» через `tauri-plugin-opener`, опрос `auth_poll` с `interval`; `expired` → новый код). В настройках — блок «Аккаунт» с кнопкой «Выйти».
- [ ] **Step 4:** Run — PASS.
- [ ] **Step 5:** `pnpm tauri dev`: вход реальным аккаунтом. Expected: после подтверждения на ya.ru/device приложение переходит к плееру; после перезапуска вход не спрашивает.
- [ ] **Step 6:** Commit `feat: yandex login flow`.

### Task 9: Настоящий звук и волна

**Files:**
- Create: `src/player/audioEngine.ts` (реализация `Engine`)
- Modify: `src/player/store.ts`, `src/ui/SettingsView.tsx` (качество: Lossless / High / Normal → `lossless`/`hq`/`nq`)

**Interfaces:**
- Consumes: `Engine` (Task 4), `stream_port`.
- Produces: `createAudioEngine(port: number, quality: () => 'lossless' | 'hq' | 'nq'): Engine` — два `<audio>` (текущий + предзагрузка), Web Audio `GainNode` для громкости; `src` = `/stream/{id}?codecs=...&quality=...`; кодеки — по `canPlayType` (Global Constraints).

- [ ] **Step 1: Тесты** (`audioEngine.test.ts` с фейковым `HTMLAudioElement`; `store.test.ts`):
  - `canPlayType('audio/mp4; codecs="flac"')` пустой → в URL нет `flac-mp4`; не пустой → `flac-mp4` первым;
  - нормализация: `loudnessLufs = -8` → множитель громкости `10^((-14 - -8)/20) ≈ 0.501`; `null` → 1; множитель не больше 1;
  - `load(A)`, сразу `load(B)`, затем `error` от A → игнорируется, текущий B;
  - `error` текущего трека → тост и `nextTrack()`;
  - в волне: старт → `radioStarted` один раз, каждый трек → `trackStarted`; дослушан → `trackFinished` с `playedSec`; next до конца → `skip`; feedback старого трека после переключения не отправляется с id нового.
- [ ] **Step 2:** Run `pnpm test` — FAIL.
- [ ] **Step 3:** Реализовать движок, подключить к стору вместо `FakeEngine`, `YandexSource` вместо `FakeSource` (fake остаются для тестов и `?fake` в dev).
- [ ] **Step 4:** Run `pnpm test` — PASS.
- [ ] **Step 5:** `pnpm tauri dev`. Expected: волна играет сразу после запуска; перемотка, пауза, громкость работают; рябь в такт (bpm из волны); в Settings → Lossless файл идёт как `flac-mp4` (видно в логе Rust), если webview умеет.
- [ ] **Step 6:** Commit `feat: real playback and My Wave`.

### Task 10: Лайки, поиск, ошибки

**Files:**
- Modify: `src/ui/LibraryView.tsx`, `src/ui/Search.tsx`, `src/ui/Transport.tsx`, `src/player/store.ts`

- [ ] **Step 1: Тесты стора** — `playList(likes, 2, 'likes')` → контекст `list`, shuffle/repeat активны; клик по артисту в поиске → `source.wave(['artist:{id}'])` (команда `wave_new` принимает `seeds: Option<Vec<String>>`, по умолчанию `user:onyourwave`); ошибка сети при поиске → тост, панель поиска показывает пустое состояние.
- [ ] **Step 2:** Run — FAIL.
- [ ] **Step 3:** Library — лайки (сетка плиток, счётчик); поиск — запрос с debounce 250 мс, секции «Треки» и «Артисты»; лайк в транспорте.
- [ ] **Step 4:** Run `pnpm test` — PASS.
- [ ] **Step 5:** `pnpm tauri dev`: лайкнуть трек → появился в Library и в приложении Яндекса; найти артиста → запустилась его волна; выключить Wi‑Fi → тост, после включения — играет дальше.
- [ ] **Step 6:** Commit `feat: likes, search, error toasts`.

### Task 11: Сборка

- [ ] **Step 1:** Run `pnpm tauri build`. Expected: `.app`/`.dmg` на macOS собраны; запуск собранного приложения: вход сохранён, волна играет.
- [ ] **Step 2:** Сборка под Windows (на Windows-машине или CI `tauri-action`) — проверить те же сценарии; WebView2: `flac-mp4` и стекло.
- [ ] **Step 3:** Commit `chore: release build config`.
