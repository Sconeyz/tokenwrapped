# tokenwrapped: notes for future sessions

Read PLAN.md first (source of truth), then the latest REPORT-phase*.md. PLAN.md,
REPORT-*.md and LAUNCH.md are private and gitignored (they hold personal details).

## Layout
- `tokenwrapped.mjs`: the CLI (plain Node ESM, zero deps, Node >= 20). Exports `scanClaude`,
  `scanCodex`, `readTokscale`, `summarize`, `mergeTotals`, `buildHtml`, `isLocalModel`,
  `cleanToolName`, `streaks`, `demoTotals`, `VERSION` for tests; `main()` runs only when
  executed directly. `VERSION` must match package.json (a test checks).
- `--demo`: `demoTotals()` makes a seeded (mulberry32) sample year, fixed dates
  2026-01-05..2026-12-10, two machines "laptop"/"desktop" + a local model, run through
  `summarize`/`mergeTotals`. Sets `demo: true`, which the page shows as "SAMPLE DATA" on
  every slip, the title slide and the card. Writes only wrapped.html, default folder
  `./tokenwrapped-demo` (never overwrites a real page). Output is byte-identical across
  runs, dates, time zones and Node 20/22. README images in `docs/` come from it.
- `template/wrapped.html`: page + canvas share card. Placeholders filled by `buildHtml`:
  `/*__FONTS__*/` (base64 @font-face), `"__DATA__"` (totals JSON, `<` escaped),
  `__CSP__` (script pinned by sha256; `default-src 'none'`).
- Page design: the Receipt direction (chosen over Poster on 2026-12-11; Poster
  was deleted). Every slide is a receipt slip (`renderSlide()`) on a desk; one card
  painter (`drawReceiptCard`). Colors live in `[data-surface="<desk|slip>-<light|dark>"]`
  blocks; JS sets `data-surface` from `data-s` + theme. Plex Mono for all text, Plex Sans
  SemiBold only for `.hero` numbers (Plex Sans Regular is not embedded). Amber = one
  highlight per slide, graphics/large type only (3:1). Shell tools (Bash, exec_command,
  shell, local_shell) fold into "Shell commands" on the page only. No cache-read wording
  on page or card (a test enforces it); the JSON keeps all four buckets. The only https URLs
  allowed in the template: the repo link and `https://x.com/intent/post?text=` (tests pin both).
- Share on X (last slide, `#share-x`): `cardPng()` renders the card synchronously (toDataURL)
  so `navigator.share` / `window.open` run inside the click (user activation). Download uses
  the same function, so both give identical bytes. `(pointer: coarse)` AND canShare({files})
  -> share({files, text}) (decided 2026-12-11: desktop share sheets rarely list X); AbortError = cancel, silent; other errors and no file sharing -> save PNG, open the
  intent URL (`_blank`, `noopener`), show `#share-note`. Share text is only
  `My <year> in AI. Make yours: npx @sconey/tokenwrapped <REPO>`. The block between the
  "share on X" marker comments is run alone in `vm` by test/share.test.mjs: keep the
  markers and keep its outside dependencies to cardPng, pngName, saveBlob, year, REPO.
- Accessibility: hidden `<h1 id="page-title">`, one `<h2>` per slide (title slide's hero,
  else the `.rsub` line, card slide's "Share card"), list titles `<h3>`. Clock, heatmap,
  ribbon (SVG) and the card canvas are `role="img"` with a text description. Keys:
  Left/Right change slide; Down/Up/PageDown/PageUp/Space scroll a tall slide first, then
  change slide; Home/End. Focus moves to the other nav button when one becomes disabled.
- `fonts/`: IBM Plex Latin1 split subsets from @ibm/plex-sans 2.0.0 / @ibm/plex-mono 2.5.0.
- npm package: `@sconey/tokenwrapped` (scoped; plain "tokenwrapped" was refused by npm as too
  similar to "token-wrapped"). `publishConfig.access` is public. The bin command is still
  `tokenwrapped`; `npm pack` makes `sconey-tokenwrapped-<v>.tgz`. Every user-facing run command
  (card, last slide, share text, README, skill.md, --help) is `npx @sconey/tokenwrapped`
  (`@1` when version-pinned). The project name and the repo URL stay "tokenwrapped".
- Release files: README.md, LICENSE (MIT, Sconeyz), skill.md (agent steps),
  `.github/workflows/test.yml` (npm test + packed-install demo, Node 20/22, ubuntu/macos,
  no secrets). npm `files` allowlist ships 10 files (~90 kB packed); docs/ and test/ stay out.
- `test/`: `npm test` (node:test). Fixtures are synthetic with planted secrets listed in
  `test/helpers.mjs` `PLANTED`. Controls: `NO_NETWORK_TARGET=planted`, `CONTRAST_PLANT=1`.

## Counting facts (measured on the build machine)
- Claude Code: key replies by `message.id|requestId` across all files; take MAX per bucket
  (order-independent). Typed prompt = `type:user` with string `message.content`, not
  isSidechain/isMeta/isCompactSummary, deduped by `uuid`.
- Codex: new input = input_tokens - cached_input_tokens; output keeps reasoning (as Claude
  output keeps thinking); skip token_count events whose total repeats.
- Tokscale graph JSON: `contributions[].date/.clients[].{client,modelId,providerId,messages,
  tokens{input,output,cacheRead,cacheWrite,reasoning}}`; its input excludes cached and its
  output excludes reasoning (we fold reasoning back into output).
- Direct vs Tokscale on real data: within 0.006% (Phase 2).
- Local-model rule (`isLocalModel`): client lmstudio/unsloth, or a bare `name:tag` id with no
  "/" and no hosted prefix (e.g. llama3.1:8b). No per-client exceptions.
- Demo, fixtures and tests use only generic names (opencode, llama3.1:8b, gemma3:12b), never
  the author's own tools or models.

## Dev tooling (never in package.json)
- Commit with `TZ=UTC` (author and committer dates +0000), as Sconeyz only. History was squashed
  to one root commit before launch; the old history is a bundle outside the repo.
- Cross-browser: `playwright@1.57.0` in a scratch folder with `PLAYWRIGHT_BROWSERS_PATH`
  pointing inside it; Chromium, Firefox and WebKit. WebKit only tabs to buttons/links
  with Alt+Tab (Safari's default). Firefox/WebKit show no :focus-visible ring after a
  script `focus()` that follows mouse clicks; reach controls by keyboard when checking.
  Card-slide focus order: theme > dl-light > dl-dark > share-x > repo link > prev.
  Share checks stub navigator.share/canShare and window.open via addInitScript, so no
  share sheet opens and x.com is never contacted. Headless Chromium/Firefox have no
  navigator.share; Playwright WebKit reports canShare({files}) true. `hasTouch: true` makes all
  three engines match `(pointer: coarse)`; the share check runs every case with mouse and touch.
- Screenshots: playwright-core in a scratch folder, `channel: 'chrome'`; URL params
  `?theme=light|dark` and `?slide=<n|id>`; `body[data-card-ready="<theme>"]` is set when
  the card preview is drawn. Count-ups need ~1.2 s before a screenshot.
- Real-data previews go to a folder outside the repo (named in the private notes). Never commit
  generated `wrapped*.json` / `wrapped*.html` (gitignored).
