# BookOrbit plugin for CrossInk (Xteink X3)

An SD-card catalog plugin for stock CrossInk v2.0.0. It brings a BookOrbit library to the Xteink X3 without custom firmware:

- **Lists**: Continue reading, Want to read (newest marked first, one edition per work, as on the BookOrbit home page), Recently added, Finished (books marked read, newest finish first), Not started and All books, plus Search.
- **Download**: one press saves the book's EPUB to `/Books/BookOrbit/`. A plain EPUB is sent when the book has one; a read-along EPUB is sent without its audio only when it is the book's only EPUB. A `.meta.json` file next to the book records its BookOrbit id.
- **Reading time**: each reading session the reader records is posted to BookOrbit, where it shows in reading sessions and statistics.
- **Progress**: CrossInk's own Sync Server feature (KOSync protocol) syncs your position with BookOrbit. It is set up on the reader, not by this plugin.

Only books with an EPUB are listed. BookOrbit matches the reader's books by file hash, so reading time and progress for a book it does not know (for example one from another server) are ignored.

## What you need

- An Xteink X3 running CrossInk **v2.0.0** (plugins do not exist in v1.5.0).
- A BookOrbit account with the KOReader sync permission and KOReader sync credentials (BookOrbit web: Settings > KOReader). BookOrbit keeps one KOReader credential per account, so the X3 shares it with any KOReader device.
- The BookOrbit server address the reader can reach, for example `https://your-bookorbit-host.example`.

## Before upgrading the X3 to v2.0.0

- Copy the SD card's `/.crosspoint/` folder to your computer. v2.0.0 migrates settings, and the copy is what makes going back to v1.5.0 clean.
- If the X3 has a custom partition table (for example a dual-boot setup), read it first (`esptool read_flash 0x8000 0xC00 table.bin`) and note the `spiffs` entry. v2.0.0 stores language and hyphenation packs there.

## Install

1. On the reader, enable **Settings > System > Plugins**.
2. Copy this folder to the SD card as `/plugins/bookorbit/` (card reader, or **Home > File Transfer** and the web page it shows). The folder must contain `manifest.json`, `device.json` and `README.md`.
3. On your computer, make the config file from `config.example.json`:
   - `server`: the BookOrbit address, with no trailing slash and no path.
   - `user`: your BookOrbit KOReader username.
   - `key`: the MD5 of your BookOrbit KOReader password, lowercase hex. On macOS, without the password showing on screen or in shell history: `read -rs PW; printf %s "$PW" | md5; unset PW`.
   - `device_id`: letters, digits, `-` or `_`, up to 100 characters. Keep it the same for this reader.
   - `dest_dir`: where downloads go. Leave `/Books/BookOrbit`.
   The file must stay under 2 KiB.
4. Save it on the SD card as `/.bookorbit/config.json` (not inside the plugin folder).
5. Set up progress sync under **Settings > System > Sync Server**:
   - **Sync Server URL**: the BookOrbit address followed by `/api/v1/koreader`, for example `https://your-bookorbit-host.example/api/v1/koreader`.
   - **Server Type**: **KOSync**. This is required: any other type sends extra position fields that BookOrbit rejects, so every progress upload fails.
   - **Document Matching**: **Binary**. The default, Filename, never matches a BookOrbit book.
   - **KOReader Username** and **KOReader Password**: your BookOrbit KOReader credentials.
   - Press **Authenticate** once. BookOrbit's gateway allows only a few sign-in attempts per minute.

## Use

- Open **Home > Plugins > BookOrbit**. The reader connects to Wi-Fi and shows the lists. Use the list switcher for Want to read, Finished and the others, and Search to look up a title or author.
- Select a book and download it. It lands in `/Books/BookOrbit/` and the Library refreshes.
- Read as usual. When you leave the book or the reader sleeps, the session is queued and sent the next time the reader is online; a "BookOrbit: reading time sent" message confirms it was delivered.
- Not started lists books with no reading status, which includes books marked want to read.

## Test on the X3

1. Follow Install, then confirm **Settings > System > Sync Server** shows Server Type KOSync and Document Matching Binary, and that Authenticate succeeds.
2. Connect Wi-Fi once (this sets the clock; see the warnings), then open **Home > Plugins > BookOrbit**. Expect the six lists.
3. Open **Want to read**. Expect the Want to Read shelf of the BookOrbit home page in the same order, limited to books that have an EPUB: a work marked only as an audiobook cannot be downloaded here and is left out.
4. Open **Finished**. Expect only books marked read (not skimmed or abandoned), newest finish first, again limited to books with an EPUB.
5. Search for a title you own. Expect it in the results.
6. Download one book. Expect it under `/Books/BookOrbit/` with a `.meta.json` next to it, and in the Library.
7. Read it for a few minutes, turning pages. Run progress sync. In BookOrbit web, the book's progress should match. If it does not, look in the BookOrbit server logs for the progress upload: a 400 means Server Type is not KOSync.
8. Leave the book or let the reader sleep while connected. Expect the "reading time sent" message, then the session in BookOrbit's reading sessions (History, Sessions view).
9. Check that other catalogs still work: open the OPDS Browser (now under **Home > File Transfer**), browse your other server and download one book.
10. If a list shows a feed error or a download fails: a 401 means the user or key in the config is wrong; a 404 on download means the book has no EPUB.

## Warnings

- **Server Type must be KOSync and Document Matching must be Binary**, or progress sync with BookOrbit fails. Re-check both after any firmware update, because settings can be migrated.
- **Connect Wi-Fi once before reading.** The reader only records a reading session when its clock is trusted, and the clock is set over the network. Without it, reading time is not recorded, with no error shown.
- **Pointing Sync Server at BookOrbit stops progress sync for books from other servers.** CrossInk has one sync server. Books from Kavita or another OPDS source are unknown to BookOrbit, so their progress no longer syncs anywhere.
- **The config file holds a usable credential.** The `key` in `/.bookorbit/config.json` is accepted by BookOrbit as your KOReader password. While File Transfer runs, anyone on the same network can read that file through the reader's web page. Only run File Transfer on networks you trust. Changing the KOReader password in BookOrbit makes a leaked key useless (then update the config and the Sync Server login).
- **A config value BookOrbit rejects stops all reading-time uploads, with no message.** For example a `device_id` with characters other than letters, digits, `-` and `_`. CrossInk keeps a failed event in its queue and holds every later one behind it, so fix the config and the queue drains on the next connection.
- The "reading time sent" message only means BookOrbit answered. A session for a book BookOrbit does not know is accepted and ignored.
- A dropped Wi-Fi connection restarts a download from the beginning.

## Credits

The list layout, the download sidecar and the reading-session request body are adapted from cp-orbit, https://github.com/ngocmanh1609/bookorbit-sync-crosspoint-plugin, under the MIT License:

```
MIT License

Copyright (c) 2026 ngocmanh1609

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
