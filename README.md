# tokenwrapped

A year in review for your AI coding tools, built on your own machine from your local Claude Code and Codex logs.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/card-dark.png">
  <img src="docs/card-light.png" width="600" alt="A share card styled as a printed receipt: active days, longest streak, top model, busiest hour, AI replies, total tokens, and a barcode of daily activity. Sample data.">
</picture>

The card above uses sample data (`npx @sconey/tokenwrapped --demo`).

## Usage

```sh
npx @sconey/tokenwrapped
```

1. It prints a short summary and the path of a page, `./tokenwrapped/wrapped.html`.
2. Open that file in your browser. Click or use the arrow keys to step through the slides.
3. On the last slide, download the share card as a PNG, light or dark.
4. Or click **Share on X**: on a phone or tablet it opens the share sheet with the card attached; elsewhere it saves the card and opens a new post on X with a short line of text (the year and how to make one, never your numbers).

To see the design without reading any logs, run `npx @sconey/tokenwrapped --demo`. It writes a page full of sample data to `./tokenwrapped-demo/`.

Needs Node.js 20 or newer. Run `npx @sconey/tokenwrapped --help` for all options.

<img src="docs/phone-streak.png" width="260" alt="The longest-streak slide on a phone: 58 days in a row, drawn as a ribbon of squares. Sample data.">

## What it reads, and what it never reads

It reads these folders on your own machine:

- Claude Code logs in `~/.claude/projects` (or `$CLAUDE_CONFIG_DIR/projects`)
- Codex logs in `~/.codex/sessions` (or `$CODEX_HOME/sessions`)
- Optionally, a Tokscale export (see "More history" below)

From each log line it keeps only the time, the model name, the four token counts, the names of built-in tools, and whether a message was a typed prompt.

It never collects prompt text, reply text, file names, folder names, branch names or tool inputs. Each line is parsed, the fields above are picked out, and the rest is dropped. The full field list is at the top of `tokenwrapped.mjs`.

It writes two files to `./tokenwrapped/`:

- `wrapped.html`, the page
- `wrapped-<label>.json`, the totals. It holds counts, dates, model names and tool names only.

### No network, no dependencies

The tool makes no network calls and sends nothing anywhere. The page loads nothing either: fonts are embedded, and its Content-Security-Policy blocks all outside requests. Nothing outside the page opens unless you click it: the link to this repository, and X when you choose Share on X.

You can check this yourself:

- The whole tool is one file, `tokenwrapped.mjs`, plus the page template `template/wrapped.html`. It imports only Node's own `fs`, `path`, `os`, `url`, `readline` and `crypto` modules.
- `package.json` has no dependencies and no install scripts.
- `npm test` includes a no-network test. It runs the tool with every network path blocked, and a planted network call proves the test can catch one.

## Several machines

Run it on each machine with a different label:

```sh
npx @sconey/tokenwrapped --label laptop
npx @sconey/tokenwrapped --label desktop
```

Copy the totals files to one machine, then merge them into one page:

```sh
npx @sconey/tokenwrapped merge wrapped-laptop.json wrapped-desktop.json
```

## More history

By default, Claude Code deletes its local logs after 30 days, so the page may only cover the last month or so. There are two ways to get more:

- Keep logs longer from now on. Set `cleanupPeriodDays` in `~/.claude/settings.json`, for example `{ "cleanupPeriodDays": 365 }`. This cannot bring back logs that are already gone.
- Import a [Tokscale](https://github.com/junhoyeo/tokscale) export. Run `tokscale graph --output tokscale.json`, then `npx @sconey/tokenwrapped --tokscale tokscale.json`. tokenwrapped uses Tokscale's Claude Code and Codex rows only for days before your oldest local log, so nothing is counted twice. It also adds other tools Tokscale knows about, including local models. tokenwrapped never runs Tokscale itself.

The page always states the period it covers.

## Known limits

- Claude Code keeps 30 days of logs by default (see above).
- Ollama used directly is not counted: it keeps no token log that could be read. Local models are counted only when a tool that Tokscale reads ran them (for example OpenCode or LM Studio), through a Tokscale export.
- Days and hours use the time zone of the machine that ran the tool.
- Built and tested on macOS; the tests also run on Linux in CI. Windows should work, but has not been tested on a Windows machine.

## Credits

- Inspired by [slopcard](https://taylor.fyi/slopcard) by Taylor.
- Typeset in [IBM Plex](https://github.com/IBM/plex) Sans and Mono, under the SIL Open Font License (`fonts/OFL.txt`).

## License

MIT. See `LICENSE`.
