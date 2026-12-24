# Reader browser checks on a release copy

The gate has no browser, so what only a browser shows is checked here, on a release copy (never live):

- `check-reading-aids.js`: line length limit (scrolled and paged), page columns at phone and desktop width (600 px pages, so two fit at 1440), the reading ruler over a line of text (also after a page turn), read-along follow keeping the narrated sentence in the middle, and reduced motion (follow jumps instead of animating, the narration player does not animate).
- `check-tapseek.js`: read-along player shown on open, tap on text to move narration (playing and paused), top band, 10 s skips (also across chapters), end of book, player layout.
- They use the shared `lib-browser.js` (login, navigation, screenshots, console capture, refusal of any address that is not a copy) and `copy-guard.sh` (refusal of live containers).

Run on the server, against a copy's containers:

```
bash scripts/fork/browser/run-on-copy.sh rel8-app rel8-db rel8 all    # or: aids, tapseek
```

It writes the account's epub reader defaults for each case into the copy's database first (the reader loads them from the server), runs each case at 1440 x 900 and 390 x 844, then removes the seeded defaults. Facts, console logs and screenshots go to `smoke/ui-shots/reader-checks/<run>` on the server; `summary.txt` there lists every fact with `"pass"`.
