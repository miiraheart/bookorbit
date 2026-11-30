# KOReader plugin vs Xteink X3 plugin

Features from `koreader-plugin/README.md` against what `xteink-plugin/bookorbit/` does on stock CrossInk v2.0.0. "Partly" means some of it works; the line says which part.

| KOReader plugin feature | X3 plugin | agosez firmware |
| --- | --- | --- |
| Catalog browsing: reading-first dashboard | partly: six fixed lists (Continue reading, Want to read, Recently added, Finished, Not started, All books), no dashboard page | partly: optional BookOrbit Home theme, 3 pages of tiles from a dashboard snapshot cached on the card |
| Libraries, collections, SmartScopes, authors and series as places to browse | no: CrossInk lists carry only a fixed URL, so there is no drill-down into a library, collection, author or series | yes: lists for libraries, collections, smart scopes, authors and series |
| Search | yes: title and author search over EPUB books | yes: `q=` on the books query |
| Four configurable dashboard sections | no: the lists are fixed in `device.json` (editable on the card, not from the reader) | no: Home sections cannot be customised yet (open feature requests #139, #122) |
| Mosaic or list view | no: CrossInk shows a text list | partly: tiles on the Home theme, lists in the catalog; no view switch found |
| Read-status filters | partly: reading, want to read, read, not started as fixed lists; no filter picker | partly: unread, reading and finished as catalog filters |
| Format filters | partly: always EPUB only | partly: always EPUB only |
| Single-book download | yes: one press, plain EPUB preferred, read-along EPUB sent without audio only when it is the only EPUB | yes: EPUB through the file download route (original or audio-free variant), resumable with Range |
| Bulk downloads | no: one book at a time | no: not found in the source review |
| "On device" indicators | no: CrossInk does not mark rows already on the card | partly: offline On device and In progress lists built from the card |
| "Read" action for books already on the device | no: open the book from the Library instead | no: not found in the source review |
| Progress pull on book open, with a conflict prompt | partly: done by CrossInk's own Sync Server (KOSync), not this plugin; prompts follow CrossInk's Sync Behavior setting | partly: progress syncs both ways over KOSync with timestamps to break ties; no conflict prompt found |
| Progress push while reading and on close/suspend | partly: CrossInk's Sync Server pushes progress; timing is CrossInk's, not the plugin's | yes: KOSync progress upload, with optional Sync on Sleep |
| Reading statistics upload | partly: one session per reading stint (start and end position, duration), not every page turn | yes: per-page events through page-stats plus a sweep record; upload only |
| Two-way highlights | no: CrossInk has no plugin hook for highlights | yes: exchange by key set with acknowledgement, deletions both ways; always the lighten style |
| Two-way bookmarks | no | yes: same exchange on the bookmark routes |
| Status sync (reading, complete, abandoned) | no: status is read from BookOrbit for the lists, never written from the reader | no: read status is never sent, only used as a catalog filter |
| Star ratings sync | no | no: not supported |
| Unmatched books re-checked as the library changes | no: matching happens server-side by file hash at each upload; there is no device sweep | partly: a card scan sends match-check by hash; unmatched books are listed on the server for review |
| Preconfigured install from BookOrbit web | no: the config file is written by hand from `config.example.json` | no: not found in the source review |
| Sign in from the device | no: credentials live in `/.bookorbit/config.json` | yes: server address, username and password are entered on the reader |
| Full-library sync sweep | no | yes: the card scan ends with a sweep record |
| Sync status and technical details screen | no: only CrossInk's own toast after a session upload | no: not found in the source review |
| Plugin update check | no: copy a new folder to the card | partly: firmware OTA from agosez releases, started by hand |
| Home board widgets, reading buddies, gestures | no | partly: the BookOrbit Home theme tiles and a status-bar clock; no reading buddies found |
| Read-aloud EPUB delivery setting | partly: fixed to plain first, then audio-free read-along; not configurable | partly: downloads the original or audio-free EPUB; no setting for it found |

"agosez firmware" is the third-party agosez/CrossInk-Bookorbit v2.0.0+bookorbit.1 firmware, filled in from a reading of its source only. It was never run.

- It removes the OPDS browser (so Kavita browsing goes away on the X3) and CrossInk's KOReader Sync (Sync Server) feature.
- It does not sync read status or ratings.
- Its change against stock CrossInk v2.0.0 is about 39k added lines and was not fully reviewed; only the network layer was read closely.
- Neither this plugin nor that firmware has been run on a real X3 yet.
