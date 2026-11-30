# KOReader plugin vs Xteink X3 plugin

Features from `koreader-plugin/README.md` against what `xteink-plugin/bookorbit/` does on stock CrossInk v2.0.0. "Partly" means some of it works; the line says which part.

| KOReader plugin feature | X3 plugin | agosez firmware |
| --- | --- | --- |
| Catalog browsing: reading-first dashboard | partly: six fixed lists (Continue reading, Want to read, Recently added, Finished, Not started, All books), no dashboard page | |
| Libraries, collections, SmartScopes, authors and series as places to browse | no: CrossInk lists carry only a fixed URL, so there is no drill-down into a library, collection, author or series | |
| Search | yes: title and author search over EPUB books | |
| Four configurable dashboard sections | no: the lists are fixed in `device.json` (editable on the card, not from the reader) | |
| Mosaic or list view | no: CrossInk shows a text list | |
| Read-status filters | partly: reading, want to read, read, not started as fixed lists; no filter picker | |
| Format filters | partly: always EPUB only | |
| Single-book download | yes: one press, plain EPUB preferred, read-along EPUB sent without audio only when it is the only EPUB | |
| Bulk downloads | no: one book at a time | |
| "On device" indicators | no: CrossInk does not mark rows already on the card | |
| "Read" action for books already on the device | no: open the book from the Library instead | |
| Progress pull on book open, with a conflict prompt | partly: done by CrossInk's own Sync Server (KOSync), not this plugin; prompts follow CrossInk's Sync Behavior setting | |
| Progress push while reading and on close/suspend | partly: CrossInk's Sync Server pushes progress; timing is CrossInk's, not the plugin's | |
| Reading statistics upload | partly: one session per reading stint (start and end position, duration), not every page turn | |
| Two-way highlights | no: CrossInk has no plugin hook for highlights | |
| Two-way bookmarks | no | |
| Status sync (reading, complete, abandoned) | no: status is read from BookOrbit for the lists, never written from the reader | |
| Star ratings sync | no | |
| Unmatched books re-checked as the library changes | no: matching happens server-side by file hash at each upload; there is no device sweep | |
| Preconfigured install from BookOrbit web | no: the config file is written by hand from `config.example.json` | |
| Sign in from the device | no: credentials live in `/.bookorbit/config.json` | |
| Full-library sync sweep | no | |
| Sync status and technical details screen | no: only CrossInk's own toast after a session upload | |
| Plugin update check | no: copy a new folder to the card | |
| Home board widgets, reading buddies, gestures | no | |
| Read-aloud EPUB delivery setting | partly: fixed to plain first, then audio-free read-along; not configurable | |
