import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const pluginDir = join(import.meta.dirname, 'bookorbit');
const read = (name) => JSON.parse(readFileSync(join(pluginDir, name), 'utf8'));
const device = read('device.json');
const manifest = read('manifest.json');

const API_PREFIX = '{cfg.server}/api/v1/koreader/';
const READ_STATUSES = new Set(['unread', 'reading', 'finished', 'want_to_read', 'read']);
const SORTS = new Set(['title', 'author', 'published', 'recently_added', 'recently_updated', 'recently_read', 'recently_marked', 'recently_finished', 'series']);

function requestUrls() {
  return [
    device.browse.url,
    ...device.browse.lists.map((list) => list.url),
    device.browse.search.url,
    device.download.url,
    ...Object.values(device.events).map((handler) => handler.request.url),
  ];
}

test('fits CrossInk limits and lists every packaged file', () => {
  assert.ok(statSync(join(pluginDir, 'device.json')).size < 8 * 1024, 'device.json must stay under 8 KiB');
  assert.equal(manifest.name, 'bookorbit');
  for (const file of manifest.files) assert.ok(existsSync(join(pluginDir, file)), `${file} is listed but missing`);
  assert.ok(device.browse.page_size >= 1 && device.browse.page_size <= 16);
});

test('every request goes to the BookOrbit KOReader API through the configured server', () => {
  for (const url of requestUrls()) assert.ok(url.startsWith(API_PREFIX), url);
});

test('downloads directly, so CrossInk sends the credentials, and names files from the server', () => {
  assert.equal(device.download.url_path, undefined);
  assert.equal(device.browse.lists_url, undefined);
  assert.match(device.download.url, /\/plugin\/catalog\/books\/\{id_enc\}\/download\?format=epub$/);
  assert.equal(device.browse.fields.url, 'epubFileName');
  assert.equal(device.download.filename, '{url}');
  assert.deepEqual(Object.keys(device.download.headers).sort(), ['x-auth-key', 'x-auth-user']);
});

test('lists page with {page} and {limit} and use only filters and sorts the server accepts', () => {
  for (const list of [...device.browse.lists, device.browse.search, { url: device.browse.url }]) {
    assert.ok(list.url.includes('page={page}') && list.url.includes('size={limit}'), list.url);
    const query = new URLSearchParams(list.url.split('?')[1]);
    if (query.has('readStatus')) assert.ok(READ_STATUSES.has(query.get('readStatus')), list.url);
    if (query.has('sort')) assert.ok(SORTS.has(query.get('sort')), list.url);
    assert.equal(query.get('format'), 'epub');
  }
});

test('want to read and finished match the home shelves', () => {
  const byTitle = Object.fromEntries(device.browse.lists.map((list) => [list.title, new URLSearchParams(list.url.split('?')[1])]));
  assert.equal(byTitle['Want to read'].get('readStatus'), 'want_to_read');
  assert.equal(byTitle['Want to read'].get('sort'), 'recently_marked');
  assert.equal(byTitle['Finished'].get('readStatus'), 'read');
  assert.equal(byTitle['Finished'].get('sort'), 'recently_finished');
});

test('the reading-session body is valid JSON once CrossInk fills it in', () => {
  const handler = device.events['reader.session'];
  const values = {
    '{cfg.device_id}': 'xteink-x3',
    '{event.document}': '0123456789abcdef0123456789abcdef',
    '{event.start_progress_bp}': '1200',
    '{event.end_progress_bp}': '1350',
    '{event.start_time}': '1795974000',
    '{event.end_time}': '1795974300',
    '{event.duration_seconds}': '300',
  };
  let body = handler.request.body;
  for (const [token, value] of Object.entries(values)) body = body.split(token).join(value);
  assert.doesNotMatch(body, /\{(cfg|event)\.[a-z_]+\}/);
  const parsed = JSON.parse(body);
  assert.equal(parsed.books[0].events.length, 2);
  assert.ok(parsed.pluginVersion.length <= 20);
  assert.equal(handler.connect, true);
});

test('the example config holds placeholders only', () => {
  const example = read('config.example.json');
  assert.match(example.server, /example/);
  assert.match(example.user, /^<.*>$/);
  assert.match(example.key, /^<.*>$/);
  assert.match(example.device_id, /^[A-Za-z0-9_-]{1,100}$/);
  assert.ok(readFileSync(join(pluginDir, 'config.example.json')).length < 2048);
});
