# Skill: make the user's tokenwrapped page

Follow these steps when a user asks you to "read and follow" this file. They make a
year-in-review page of the user's AI coding usage from logs on their own machine.

## Rules

- Run only the command in step 2. Do not install anything else.
- Never upload, send, post, paste or share any output: not the html page, not the
  `.json` totals file, not the PNG card, not the printed summary. The user decides
  what to share.
- Never edit, move or delete the user's files or settings. Do not change
  `cleanupPeriodDays` or any other setting; you may tell the user about it.
- Do not open or read the user's log folders yourself. The tool does that.

## Steps

1. Check that Node.js 20 or newer is installed: run `node --version`. If it is
   missing or older, tell the user and stop.
2. In the user's current folder, run:

   ```sh
   npx @sconey/tokenwrapped@1
   ```

   It reads the local Claude Code and Codex logs, makes no network calls, and writes
   a folder named `tokenwrapped` with `wrapped.html` and a totals file.
3. Tell the user:
   - the path of `wrapped.html` that the command printed on its last line ("Open: ..."),
   - to open that file in their browser and step through the slides,
   - that the last slide has buttons to download the share card as a PNG.
4. If the command printed a note that only recent logs were found, pass that note on
   as it is. Do not act on it.
5. If the command failed, show the user its error message and stop. Do not try other
   commands or other versions.

That is all. Do not summarize the user's usage numbers anywhere other than your reply
to the user.
