import * as CFI from './epubcfi.js'

const NS = {
  CONTAINER: 'urn:oasis:names:tc:opendocument:xmlns:container',
  XHTML: 'http://www.w3.org/1999/xhtml',
  OPF: 'http://www.idpf.org/2007/opf',
  EPUB: 'http://www.idpf.org/2007/ops',
  DC: 'http://purl.org/dc/elements/1.1/',
  DCTERMS: 'http://purl.org/dc/terms/',
  ENC: 'http://www.w3.org/2001/04/xmlenc#',
  NCX: 'http://www.daisy.org/z3986/2005/ncx/',
  XLINK: 'http://www.w3.org/1999/xlink',
  SMIL: 'http://www.w3.org/ns/SMIL',
  SVG: 'http://www.w3.org/2000/svg',
}

const MIME = {
  XML: 'application/xml',
  NCX: 'application/x-dtbncx+xml',
  XHTML: 'application/xhtml+xml',
  HTML: 'text/html',
  CSS: 'text/css',
  SVG: 'image/svg+xml',
  JS: /\/(x-)?(javascript|ecmascript)/,
}

// https://www.w3.org/TR/epub-33/#sec-reserved-prefixes
const PREFIX = {
  a11y: 'http://www.idpf.org/epub/vocab/package/a11y/#',
  dcterms: 'http://purl.org/dc/terms/',
  marc: 'http://id.loc.gov/vocabulary/',
  media: 'http://www.idpf.org/epub/vocab/overlays/#',
  onix: 'http://www.editeur.org/ONIX/book/codelists/current.html#',
  rendition: 'http://www.idpf.org/vocab/rendition/#',
  schema: 'http://schema.org/',
  xsd: 'http://www.w3.org/2001/XMLSchema#',
  msv: 'http://www.idpf.org/epub/vocab/structure/magazine/#',
  prism: 'http://www.prismstandard.org/specifications/3.0/PRISM_CV_Spec_3.0.htm#',
}

const RELATORS = {
  art: 'artist',
  aut: 'author',
  clr: 'colorist',
  edt: 'editor',
  ill: 'illustrator',
  nrt: 'narrator',
  trl: 'translator',
  pbl: 'publisher',
}

const ONIX5 = {
  '02': 'isbn',
  '06': 'doi',
  15: 'isbn',
  26: 'doi',
  34: 'issn',
}

// convert to camel case
const camel = (x) => x.toLowerCase().replace(/[-:](.)/g, (_, g) => g.toUpperCase())

// strip and collapse ASCII whitespace
// https://infra.spec.whatwg.org/#strip-and-collapse-ascii-whitespace
const normalizeWhitespace = (str) =>
  str
    ? str
        .replace(/[\t\n\f\r ]+/g, ' ')
        .replace(/^[\t\n\f\r ]+/, '')
        .replace(/[\t\n\f\r ]+$/, '')
    : ''

const filterAttribute = (attr, value, isList) =>
  isList
    ? (el) => el.getAttribute(attr)?.split(/\s/)?.includes(value)
    : typeof value === 'function'
      ? (el) => value(el.getAttribute(attr))
      : (el) => el.getAttribute(attr) === value

const getAttributes =
  (...xs) =>
  (el) =>
    el ? Object.fromEntries(xs.map((x) => [camel(x), el.getAttribute(x)])) : null

const getElementText = (el) => normalizeWhitespace(el?.textContent)

const childGetter = (doc, ns) => {
  if (!doc?.documentElement)
    return {
      $: () => null,
      $$: () => [],
      $$$: () => [],
    }
  // match by namespace only when the document's elements are actually in it: an OPF whose
  // <package> lost its default xmlns (e.g. a `mlns` typo) can still bind the namespace to a
  // prefix for its `opf:` attributes, which must not make its unqualified elements invisible
  const useNS = doc.documentElement.namespaceURI === ns
  const f = useNS ? (el, name) => (el) => el.namespaceURI === ns && el.localName === name : (el, name) => (el) => el.localName === name
  return {
    $: (el, name) => [...el.children].find(f(el, name)),
    $$: (el, name) => [...el.children].filter(f(el, name)),
    $$$: useNS ? (el, name) => [...el.getElementsByTagNameNS(ns, name)] : (el, name) => [...el.getElementsByTagName(name)],
  }
}

const resolveURL = (url, relativeTo) => {
  try {
    if (relativeTo.includes(':')) return new URL(url, relativeTo)
    // the base needs to be a valid URL, so set a base URL and then remove it
    const root = 'https://invalid.invalid/'
    const obj = new URL(url, root + relativeTo)
    obj.search = ''
    return decodeURI(obj.href.replace(root, ''))
  } catch (e) {
    console.warn(e)
    return url
  }
}

const isExternal = (uri) => /^(?!blob)\w+:/i.test(uri)

const isInSVG = (el) => {
  for (let node = el; node; node = node.parentElement) if (node.namespaceURI === NS.SVG) return true
  return false
}

// like `path.relative()` in Node.js
const pathRelative = (from, to) => {
  if (!from) return to
  const as = from.replace(/\/$/, '').split('/')
  const bs = to.replace(/\/$/, '').split('/')
  const i = (as.length > bs.length ? as : bs).findIndex((_, i) => as[i] !== bs[i])
  return i < 0
    ? ''
    : Array(as.length - i)
        .fill('..')
        .concat(bs.slice(i))
        .join('/')
}

const pathDirname = (str) => str.slice(0, str.lastIndexOf('/') + 1)

// replace asynchronously and sequentially
// same technique as https://stackoverflow.com/a/48032528
const replaceSeries = async (str, regex, f) => {
  const matches = []
  str.replace(regex, (...args) => (matches.push(args), null))
  const results = []
  for (const args of matches) results.push(await f(...args))
  return str.replace(regex, () => results.shift())
}

const regexEscape = (str) => str.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&')

const tidy = (obj) => {
  for (const [key, val] of Object.entries(obj))
    if (val == null) delete obj[key]
    else if (Array.isArray(val)) {
      obj[key] = val.filter((x) => x).map((x) => (typeof x === 'object' && !Array.isArray(x) ? tidy(x) : x))
      if (!obj[key].length) delete obj[key]
      else if (obj[key].length === 1) obj[key] = obj[key][0]
    } else if (typeof val === 'object') {
      obj[key] = tidy(val)
      if (!Object.keys(val).length) delete obj[key]
    }
  const keys = Object.keys(obj)
  if (keys.length === 1 && keys[0] === 'name') return obj[keys[0]]
  return obj
}

// https://www.w3.org/TR/epub/#sec-prefix-attr
const getPrefixes = (doc) => {
  const map = new Map(Object.entries(PREFIX))
  const value = doc.documentElement.getAttributeNS(NS.EPUB, 'prefix') || doc.documentElement.getAttribute('prefix')
  if (value) for (const [, prefix, url] of value.matchAll(/(.+): +(.+)[ \t\r\n]*/g)) map.set(prefix, url)
  return map
}

// https://www.w3.org/TR/epub-rs/#sec-property-values
// but ignoring the case where the prefix is omitted
const getPropertyURL = (value, prefixes) => {
  if (!value) return null
  const [a, b] = value.split(':')
  const prefix = b ? a : null
  const reference = b ? b : a
  const baseURL = prefixes.get(prefix)
  return baseURL ? baseURL + reference : null
}

const groupBy = (items, getKey) => {
  const groups = Object.create(null)
  for (const item of items) {
    const key = getKey(item)
    ;(groups[key] ??= []).push(item)
  }
  return groups
}

const groupByMap = (items, getKey) => {
  const groups = new Map()
  for (const item of items) {
    const key = getKey(item)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(item)
  }
  return groups
}

const getMetadata = (opf) => {
  const { $ } = childGetter(opf, NS.OPF)
  const $metadata = $(opf.documentElement, 'metadata')
  // without the package's default xmlns its own elements, `meta` included, have no namespace
  const opfNS = opf.documentElement.namespaceURI === NS.OPF ? NS.OPF : null

  // first pass: convert to JS objects
  const els = groupBy($metadata.children, (el) =>
    el.namespaceURI === NS.DC ? 'dc' : el.namespaceURI === opfNS && el.localName === 'meta' ? (el.hasAttribute('name') ? 'legacyMeta' : 'meta') : '',
  )
  const baseLang = $metadata.getAttribute('xml:lang') ?? opf.documentElement.getAttribute('xml:lang') ?? 'und'
  const prefixes = getPrefixes(opf)
  const parse = (el) => {
    const property = el.getAttribute('property')
    const scheme = el.getAttribute('scheme')
    return {
      property: getPropertyURL(property, prefixes) ?? property,
      scheme: getPropertyURL(scheme, prefixes) ?? scheme,
      lang: el.getAttribute('xml:lang'),
      value: getElementText(el),
      props: getProperties(el),
      // `opf:` attributes from EPUB 2 & EPUB 3.1 (removed in EPUB 3.2)
      attrs: Object.fromEntries(
        Array.from(el.attributes)
          .filter((attr) => attr.namespaceURI === NS.OPF)
          .map((attr) => [attr.localName, attr.value]),
      ),
    }
  }
  const refines = groupByMap(els.meta ?? [], (el) => el.getAttribute('refines'))
  const getProperties = (el) => {
    const els = refines.get(el ? '#' + el.getAttribute('id') : null)
    if (!els) return null
    return groupBy(els.map(parse), (x) => x.property)
  }
  const dc = Object.fromEntries(Object.entries(groupBy(els.dc, (el) => el.localName)).map(([name, els]) => [name, els.map(parse)]))
  const properties = getProperties() ?? {}
  const legacyMeta = Object.fromEntries(els.legacyMeta?.map((el) => [el.getAttribute('name'), el.getAttribute('content')]) ?? [])

  // second pass: map to webpub
  const one = (x) => x?.[0]?.value
  const prop = (x, p) => one(x?.props?.[p])
  const makeLanguageMap = (x) => {
    if (!x) return null
    const alts = x.props?.['alternate-script'] ?? []
    const altRep = x.attrs['alt-rep']
    if (!alts.length && (!x.lang || x.lang === baseLang) && !altRep) return x.value
    const map = { [x.lang ?? baseLang]: x.value }
    if (altRep) map[x.attrs['alt-rep-lang']] = altRep
    for (const y of alts) map[y.lang] ??= y.value
    return map
  }
  const makeContributor = (x) =>
    x
      ? {
          name: makeLanguageMap(x),
          sortAs: makeLanguageMap(x.props?.['file-as']?.[0]) ?? x.attrs['file-as'],
          role: x.props?.role?.filter((x) => x.scheme === PREFIX.marc + 'relators')?.map((x) => x.value) ?? [x.attrs.role],
          code: prop(x, 'term') ?? x.attrs.term,
          scheme: prop(x, 'authority') ?? x.attrs.authority,
        }
      : null
  const makeCollection = (x) => ({
    name: makeLanguageMap(x),
    // NOTE: webpub requires number but EPUB allows values like "2.2.1"
    position: one(x.props?.['group-position']),
  })
  const makeAltIdentifier = (x) => {
    const { value } = x
    if (/^urn:/i.test(value)) return value
    if (/^doi:/i.test(value)) return `urn:${value}`
    const type = x.props?.['identifier-type']
    if (!type) {
      const scheme = x.attrs.scheme
      if (!scheme) return value
      // https://idpf.github.io/epub-registries/identifiers/
      // but no "jdcn", which isn't a registered URN namespace
      if (/^(doi|isbn|uuid)$/i.test(scheme)) return `urn:${scheme}:${value}`
      // NOTE: webpub requires scheme to be a URI; EPUB allows anything
      return { scheme, value }
    }
    if (type.scheme === PREFIX.onix + 'codelist5') {
      const nid = ONIX5[type.value]
      if (nid) return `urn:${nid}:${value}`
    }
    return value
  }
  const belongsTo = groupBy(properties['belongs-to-collection'] ?? [], (x) => (prop(x, 'collection-type') === 'series' ? 'series' : 'collection'))
  const mainTitle = dc.title?.find((x) => prop(x, 'title-type') === 'main') ?? dc.title?.[0]
  const metadata = {
    identifier: getIdentifier(opf),
    title: makeLanguageMap(mainTitle),
    sortAs: makeLanguageMap(mainTitle?.props?.['file-as']?.[0]) ?? mainTitle?.attrs?.['file-as'] ?? legacyMeta?.['calibre:title_sort'],
    subtitle: dc.title?.find((x) => prop(x, 'title-type') === 'subtitle')?.value,
    language: dc.language?.map((x) => x.value),
    description: one(dc.description),
    publisher: makeContributor(dc.publisher?.[0]),
    published: dc.date?.find((x) => x.attrs.event === 'publication')?.value ?? one(dc.date),
    modified: one(properties[PREFIX.dcterms + 'modified']) ?? dc.date?.find((x) => x.attrs.event === 'modification')?.value,
    subject: dc.subject?.map(makeContributor),
    belongsTo: {
      collection: belongsTo.collection?.map(makeCollection),
      series:
        (belongsTo.series?.map(makeCollection) ?? legacyMeta?.['calibre:series'])
          ? {
              name: legacyMeta?.['calibre:series'],
              position: parseFloat(legacyMeta?.['calibre:series_index']),
            }
          : null,
    },
    altIdentifier: dc.identifier?.map(makeAltIdentifier),
    source: dc.source?.map(makeAltIdentifier), // NOTE: not in webpub schema
    rights: one(dc.rights), // NOTE: not in webpub schema
  }
  const remapContributor = (defaultKey) => (x) => {
    const keys = new Set(x.role?.map((role) => RELATORS[role] ?? defaultKey))
    return [keys.size ? keys : [defaultKey], x]
  }
  for (const [keys, val] of [].concat(
    dc.creator?.map(makeContributor)?.map(remapContributor('author')) ?? [],
    dc.contributor?.map(makeContributor)?.map(remapContributor('contributor')) ?? [],
  ))
    for (const key of keys)
      if (metadata[key]) metadata[key].push(val)
      else metadata[key] = [val]
  tidy(metadata)
  if (metadata.altIdentifier === metadata.identifier) delete metadata.altIdentifier

  const rendition = {}
  const media = {}
  for (const [key, val] of Object.entries(properties)) {
    if (key.startsWith(PREFIX.rendition)) rendition[camel(key.replace(PREFIX.rendition, ''))] = one(val)
    else if (key.startsWith(PREFIX.media)) media[camel(key.replace(PREFIX.media, ''))] = one(val)
  }
  if (media.duration) media.duration = parseClock(media.duration)
  // BookOrbit: the length of each overlay (`media:duration` refining a SMIL manifest item), for time left.
  for (const [ref, els] of refines) {
    if (!ref?.startsWith('#')) continue
    const duration = els.map(parse).find((x) => x.property === PREFIX.media + 'duration')
    if (duration) (media.durations ??= {})[ref.slice(1)] = parseClock(duration.value)
  }
  return { metadata, rendition, media }
}

const parseNav = (doc, resolve = (f) => f) => {
  const { $, $$, $$$ } = childGetter(doc, NS.XHTML)
  const resolveHref = (href) => (href ? decodeURI(resolve(href)) : null)
  const parseLI = (getType) => ($li) => {
    const $a = $($li, 'a') ?? $($li, 'span')
    const $ol = $($li, 'ol')
    const href = resolveHref($a?.getAttribute('href'))
    const label = getElementText($a) || $a?.getAttribute('title')
    // TODO: get and concat alt/title texts in content
    const result = { label, href, subitems: parseOL($ol) }
    if (getType) result.type = $a?.getAttributeNS(NS.EPUB, 'type')?.split(/\s/)
    return result
  }
  const parseOL = ($ol, getType) => ($ol ? $$($ol, 'li').map(parseLI(getType)) : null)
  const parseNav = ($nav, getType) => parseOL($($nav, 'ol'), getType)

  const $$nav = $$$(doc, 'nav')
  let toc = null,
    pageList = null,
    landmarks = null,
    others = []
  for (const $nav of $$nav) {
    const type = $nav.getAttributeNS(NS.EPUB, 'type')?.split(/\s/) ?? []
    if (type.includes('toc')) toc ??= parseNav($nav)
    else if (type.includes('page-list')) pageList ??= parseNav($nav)
    else if (type.includes('landmarks')) landmarks ??= parseNav($nav, true)
    else
      others.push({
        label: getElementText($nav.firstElementChild),
        type,
        list: parseNav($nav),
      })
  }
  return { toc, pageList, landmarks, others }
}

const parseNCX = (doc, resolve = (f) => f) => {
  if (!doc?.documentElement) return { toc: null, pageList: null, others: [] }
  const { $, $$ } = childGetter(doc, NS.NCX)
  const resolveHref = (href) => (href ? decodeURI(resolve(href)) : null)
  const parseItem = (el) => {
    const $label = $(el, 'navLabel')
    const $content = $(el, 'content')
    const label = getElementText($label)
    const href = resolveHref($content.getAttribute('src'))
    if (el.localName === 'navPoint') {
      const els = $$(el, 'navPoint')
      return { label, href, subitems: els.length ? els.map(parseItem) : null }
    }
    return { label, href }
  }
  const parseList = (el, itemName) => $$(el, itemName).map(parseItem)
  const getSingle = (container, itemName) => {
    const $container = $(doc.documentElement, container)
    return $container ? parseList($container, itemName) : null
  }
  return {
    toc: getSingle('navMap', 'navPoint'),
    pageList: getSingle('pageList', 'pageTarget'),
    others: $$(doc.documentElement, 'navList').map((el) => ({
      label: getElementText($(el, 'navLabel')),
      list: parseList(el, 'navTarget'),
    })),
  }
}

const parseClock = (str) => {
  if (!str) return
  const parts = str.split(':').map((x) => parseFloat(x))
  if (parts.length === 3) {
    const [h, m, s] = parts
    return h * 60 * 60 + m * 60 + s
  }
  if (parts.length === 2) {
    const [m, s] = parts
    return m * 60 + s
  }
  const [x, unit] = str.split(/(?=[^\d.])/)
  const n = parseFloat(x)
  const f = unit === 'h' ? 60 * 60 : unit === 'min' ? 60 : unit === 'ms' ? 0.001 : 1
  return n * f
}

// BookOrbit: a tenth of a second of silence, played inside the reader's tap so that WebKit lets
// this same audio element play again later from audio events (next file, next chapter) without one.
let silentClipURL
const getSilentClipURL = () => {
  if (silentClipURL) return silentClipURL
  const samples = 800
  const bytes = new Uint8Array(44 + samples * 2)
  const data = new DataView(bytes.buffer)
  const ascii = (offset, text) => [...text].forEach((c, i) => data.setUint8(offset + i, c.charCodeAt(0)))
  ascii(0, 'RIFF')
  data.setUint32(4, 36 + samples * 2, true)
  ascii(8, 'WAVE')
  ascii(12, 'fmt ')
  data.setUint32(16, 16, true)
  data.setUint16(20, 1, true)
  data.setUint16(22, 1, true)
  data.setUint32(24, 8000, true)
  data.setUint32(28, 16000, true)
  data.setUint16(32, 2, true)
  data.setUint16(34, 16, true)
  ascii(36, 'data')
  data.setUint32(40, samples * 2, true)
  silentClipURL = `data:audio/wav;base64,${btoa(String.fromCharCode(...bytes))}`
  return silentClipURL
}

// BookOrbit: a word stays marked through a pause shorter than this, so word-level narration does not flicker.
const GAP_HOLD_SECONDS = 0.25
// BookOrbit: the next chapter is played on without a seek when it starts this close to where the file is.
const CONTIGUOUS_SECONDS = 0.5
// BookOrbit: a narration file this large or larger (or of unknown size) is streamed by range from
// the book's URL instead of downloaded whole; smaller ones are downloaded and fetched ahead.
const STREAM_MIN_BYTES = 8 * 1024 * 1024
// BookOrbit: a file whose stream failed twice is downloaded instead, for this long.
const STREAM_RETRY_MS = 5 * 60_000
// BookOrbit: a streamed file still waiting for data this long while playing, after its data had
// started coming and then stopped, is treated as failed. A slow first byte is waited out.
const STALL_MS = 8_000

// BookOrbit: a SMIL or audio file that could not be read (not one that was read and is empty).
class MediaOverlayLoadError extends Error {}

// BookOrbit: `<seq epub:type>` values that group a whole part of the book, never one sentence.
const STRUCTURAL_SEQ_TYPES = /\b(chapter|part|section|volume|division|subchapter|bodymatter|frontmatter|backmatter)\b/

class MediaOverlay extends EventTarget {
  #entries
  #lastMediaOverlayItem
  #sectionIndex
  #audioIndex
  #itemIndex
  #audio
  #volume = 1
  #rate = 1
  #state
  #playbackId = 0
  // BookOrbit: one audio element lives as long as the overlay (Safari only lets an element play
  // without a tap if that element was started by one). `#source` is the SMIL audio href it holds,
  // `#sourceURL` the object URL of its blob, `#preload` the one blob fetched ahead.
  #source = null
  #sourceURL = null
  #preload = null
  #nextSMIL = null
  #pendingSeek = null
  #unlocked = false
  #lit = false
  // BookOrbit: moves still in flight, counted per playback id, so a request left over from an
  // older start can neither hold back nor release the current one.
  #pending = new Map()
  #advancing = null
  // BookOrbit: a pause asked for while a move was still looking for its place; the move (and the
  // fallback start that may follow it) then lands there paused instead of playing.
  #pauseHeld = false
  // BookOrbit: the move to repeat when Play is pressed after a file could not be read.
  #retry = null
  // BookOrbit: `#streamed` when the current source plays from its URL by range; `#streamFailed` the
  // files whose stream failed twice, with the time, downloaded whole until STREAM_RETRY_MS passes;
  // `#recovering` the file (and move) whose failed stream is tried again after a sign-in refresh;
  // `#needsRecovery` a file whose stream failed during a move, which that move opens after one;
  // `#warming` the next streamed file warmed up and its abort; `#stall` the timer of a stream waiting
  // for data, `#flowing` once data came since the source or the last seek, `#waiting` until it plays.
  #streamed = false
  #streamFailed = new Map()
  #recovering = null
  #needsRecovery = null
  #warming = null
  #stall = null
  #flowing = false
  #waiting = false
  // BookOrbit: skips wait for the move before them (a start or a skip), so quick skips add up and a
  // skip after a tap goes on from the tapped place. A start or a stop since a skip was asked drops it.
  // They wait for its place, not for its file: the next skip replaces a file still opening, so only
  // the last place is opened. `#onPlaced` tells that wait, `#loading` is the download under way.
  #lastMove = Promise.resolve()
  // `#landing` is the time a move aims at until it has sought there: the audio still tells the old one.
  #onPlaced = null
  #landing = null
  #loading = null
  #moveEpoch = 0
  // BookOrbit: the SMIL `narrates` read last, reused when the tap it answered then moves narration.
  #probed = null
  // BookOrbit: the exact time the last skip aimed at, kept even when its audio could not load, so the
  // next skip goes on from it rather than from the start of its word. Any other move clears it.
  #aimed = null
  #frame = null
  #reported = null
  constructor(book, loadXML) {
    super()
    this.book = book
    this.loadXML = loadXML
  }
  // BookOrbit: parsing is separate from assigning, so the next chapter can be read ahead without
  // replacing the one playing. Each item keeps the sentence its `<seq epub:textref>` points at.
  async #parseSMIL(item) {
    if (this.#nextSMIL?.item === item) return this.#nextSMIL.entries
    if (this.#probed?.item === item) return this.#probed.entries
    const doc = await this.loadXML(item.href)
    if (!doc) throw new MediaOverlayLoadError(`Failed to load ${item.href}`)
    const resolve = (href) => (href ? resolveURL(href, item.href) : null)
    const { $, $$$ } = childGetter(doc, NS.SMIL)
    const sentences = new Map()
    // BookOrbit: only the `<seq>` a par sits in directly, nested inside another `<seq>` and not
    // typed as a part of the book, is its sentence: a chapter `<seq>` with a fragment is not.
    const sentenceOf = ($par) => {
      const $seq = $par.parentElement
      if ($seq?.localName !== 'seq' || $seq.parentElement?.localName !== 'seq') return null
      if (sentences.has($seq)) return sentences.get($seq)
      const ref = $seq.getAttributeNS(NS.EPUB, 'textref') ?? $seq.getAttribute('epub:textref')
      const type = $seq.getAttributeNS(NS.EPUB, 'type') ?? $seq.getAttribute('epub:type') ?? ''
      const sentence = ref?.includes('#') && !STRUCTURAL_SEQ_TYPES.test(type) ? resolve(ref) : null
      sentences.set($seq, sentence)
      return sentence
    }
    const entries = $$$(doc, 'par').reduce((arr, $par) => {
      const text = resolve($($par, 'text')?.getAttribute('src'))
      const $audio = $($par, 'audio')
      if (!text || !$audio) return arr
      const src = resolve($audio.getAttribute('src'))
      const begin = parseClock($audio.getAttribute('clipBegin'))
      const end = parseClock($audio.getAttribute('clipEnd'))
      const sentence = sentenceOf($par)
      const last = arr.at(-1)
      if (last?.src === src) last.items.push({ text, begin, end, sentence })
      else arr.push({ src, items: [{ text, begin, end, sentence }] })
      return arr
    }, [])
    for (const entry of entries) {
      entry.begin = entry.items[0].begin ?? 0
      entry.end = entry.items.reduce((end, item) => (Number.isFinite(item.end) && !(item.end < end) ? item.end : end), NaN)
    }
    return entries
  }
  // BookOrbit: the SMIL of a section, read (or reused) without touching the one playing, so a
  // move that finds no place leaves the session exactly as it was.
  async #sectionEntries(section, playbackId) {
    const item = section.mediaOverlay
    const entries = this.#lastMediaOverlayItem === item ? this.#entries : await this.#parseSMIL(item)
    return playbackId === this.#playbackId ? entries : null
  }
  #commitSection(sectionIndex, entries) {
    const item = this.book.sections[sectionIndex].mediaOverlay
    if (this.#nextSMIL?.item === item) this.#nextSMIL = null
    this.#entries = entries
    this.#lastMediaOverlayItem = item
    this.#sectionIndex = sectionIndex
    this.#landing = null
  }
  get #activeAudio() {
    return this.#entries?.[this.#audioIndex]
  }
  get #activeItem() {
    return this.#activeAudio?.items?.[this.#itemIndex]
  }
  get #busy() {
    return this.#pending.has(this.#playbackId) || this.#advancing === this.#playbackId
  }
  async #track(playbackId, work) {
    this.#pending.set(playbackId, (this.#pending.get(playbackId) ?? 0) + 1)
    try {
      return await work()
    } finally {
      const count = this.#pending.get(playbackId) - 1
      if (count > 0) this.#pending.set(playbackId, count)
      else this.#pending.delete(playbackId)
    }
  }
  // BookOrbit: errors carry a code ('blocked' when the browser refuses to play, 'load' when the
  // audio cannot be read, 'playback' otherwise) so the reader can say what happened in its language.
  #error(code, cause) {
    console.error(cause)
    this.dispatchEvent(new CustomEvent('error', { detail: { code, cause } }))
  }
  // BookOrbit: a failed move of the current playback pauses it and says why; one that a newer
  // move replaced says nothing, so it cannot pause the playback that replaced it.
  #fail(playbackId, cause, retry = null) {
    if (playbackId !== this.#playbackId) return
    this.#state = 'paused'
    this.#stopFrames()
    this.#audio?.pause()
    this.#retry = retry
    this.#report('paused')
    this.#error(cause instanceof MediaOverlayLoadError ? 'load' : 'playback', cause)
  }
  // BookOrbit: 'statechange' reports what the audio element really does: playing, paused (also
  // when the system pauses it), blocked (the browser refused to play) and ended (end of the book).
  #report(state) {
    if (this.#reported === state) return
    this.#reported = state
    this.dispatchEvent(new CustomEvent('statechange', { detail: { state } }))
  }
  #highlight() {
    const item = this.#activeItem
    if (!item) return
    this.#lit = true
    this.dispatchEvent(new CustomEvent('highlight', { detail: { ...item, sectionIndex: this.#sectionIndex } }))
  }
  // BookOrbit: `gap` is true when narration only pauses between two items, so the page keeps the
  // sentence marked and drops the word alone; anything else (seek, stop, new file) clears both.
  #unhighlight(gap = false) {
    if (gap && !this.#lit) return
    this.#lit = false
    this.dispatchEvent(new CustomEvent('unhighlight', { detail: { ...this.#activeItem, gap } }))
  }
  #element() {
    if (this.#audio) return this.#audio
    const audio = new Audio()
    audio.preload = 'auto'
    audio.setAttribute?.('playsinline', '')
    audio.addEventListener('loadedmetadata', () => this.#onMetadata())
    audio.addEventListener('timeupdate', () => this.#onTimeUpdate())
    audio.addEventListener('playing', () => this.#onPlaying())
    audio.addEventListener('pause', () => this.#onPause())
    audio.addEventListener('ended', () => this.#onEnded())
    audio.addEventListener('error', () => this.#onLoadError())
    audio.addEventListener('waiting', () => this.#onWaiting())
    audio.addEventListener('progress', () => this.#onProgress())
    this.#audio = audio
    return audio
  }
  // BookOrbit: called synchronously from the reader's tap, before anything is awaited.
  unlock() {
    const audio = this.#element()
    if (this.#unlocked || this.#source) return
    this.#unlocked = true
    audio.src = getSilentClipURL()
    const played = audio.play()
    played
      ?.then(() => {
        if (!this.#source) audio.pause()
      })
      .catch((e) => {
        if (e?.name !== 'AbortError') this.#unlocked = false
      })
  }
  #applySettings() {
    const audio = this.#audio
    audio.defaultPlaybackRate = this.#rate
    audio.playbackRate = this.#rate
    audio.volume = this.#volume
  }
  #onMetadata() {
    if (!this.#source) return
    this.#applySettings()
    if (this.#pendingSeek === null) return
    this.#audio.currentTime = this.#pendingSeek
    this.#pendingSeek = null
    this.#flowing = false
  }
  #onPlaying() {
    if (!this.#source) return
    const HAVE_FUTURE_DATA = 3
    if (this.#audio.readyState >= HAVE_FUTURE_DATA) this.#recovering = null
    this.#waiting = false
    this.#clearStall()
    if (this.#state === 'paused') this.#state = 'playing'
    this.#applySettings()
    this.#report('playing')
    if (!this.#lit) this.#highlight()
    this.#startFrames()
  }
  #onPause() {
    const audio = this.#audio
    if (!this.#source || this.#busy || !audio.paused || audio.ended) return
    if (this.#state !== 'playing') return
    this.#state = 'paused'
    this.#stopFrames()
    this.#report('paused')
  }
  #onEnded() {
    if (!this.#source || this.#busy || this.#state !== 'playing') return
    this.#advance()
  }
  #onLoadError() {
    if (!this.#source) return
    const DECODE_ERROR = 3
    if (this.#streamed && this.#audio.error?.code !== DECODE_ERROR) return this.#recoverStream()
    const [audioIndex, itemIndex, at] = [this.#audioIndex, this.#itemIndex, this.#pendingSeek]
    this.#fail(this.#playbackId, new MediaOverlayLoadError(`Failed to load ${this.#source}`), () => {
      this.#release()
      this.#replay(audioIndex, itemIndex, at)
    })
  }
  // BookOrbit: a stream that failed (an error, or data that stopped coming) is streamed again at the
  // same time after a forced sign-in refresh, since its cookie may have expired while it played or
  // slept; a second failure of that file, with no move of the reader's since, downloads it whole
  // instead. Paused, nothing is fetched until Play. A failure while a move is in flight is a first
  // one too: the move opens the file again after the refresh. The time is kept for Play and skips.
  #recoverStream() {
    const src = this.#source
    const [audioIndex, itemIndex] = [this.#audioIndex, this.#itemIndex]
    const at = this.#pendingSeek ?? (this.#audio.readyState >= 1 ? this.#audio.currentTime : null)
    if (at !== null) this.#aimed = { sectionIndex: this.#sectionIndex, audioIndex, at }
    this.#clearStall()
    const again = this.#recovering?.src === src && this.#recovering.epoch === this.#moveEpoch
    this.#recovering = null
    this.#release()
    if (again) {
      this.#streamFailed.set(src, Date.now())
      if (!this.#busy && this.#state === 'playing') this.#replay(audioIndex, itemIndex, at)
      else if (!this.#busy) this.#retry = () => this.#replay(audioIndex, itemIndex, at)
      return
    }
    if (this.#busy) {
      this.#needsRecovery = src
      return
    }
    if (this.#state !== 'playing') {
      this.#retry = () => this.#replay(audioIndex, itemIndex, at)
      return
    }
    this.#recovering = { src, epoch: this.#moveEpoch }
    const playbackId = this.#playbackId
    Promise.resolve()
      .then(() => this.book.recoverMedia?.())
      .catch(() => {})
      .then(() => {
        if (playbackId === this.#playbackId) this.#replay(audioIndex, itemIndex, at)
      })
  }
  #onWaiting() {
    if (!this.#source || !this.#streamed || this.#state !== 'playing') return
    this.#waiting = true
    if (this.#flowing) this.#armStall()
  }
  #onProgress() {
    if (!this.#source || !this.#streamed) return
    this.#flowing = true
    if (this.#waiting && this.#state === 'playing') this.#armStall()
  }
  #armStall() {
    this.#clearStall()
    const source = this.#source
    this.#stall = setTimeout(() => {
      this.#stall = null
      const audio = this.#audio
      if (this.#source === source && this.#state === 'playing' && !this.#busy && audio.readyState < 3) this.#recoverStream()
    }, STALL_MS)
  }
  #clearStall() {
    if (this.#stall === null) return
    clearTimeout(this.#stall)
    this.#stall = null
  }
  // Runs a move that skips asked for later go on from. `begin` calls `mark` with its playback id.
  #move(begin) {
    let placed
    const place = new Promise((resolve) => (placed = resolve))
    const moving = begin((playbackId) => (this.#onPlaced = { playbackId, placed }))
    this.#lastMove = Promise.race([
      place,
      moving.then(
        () => {},
        () => {},
      ),
    ])
    return moving
  }
  #replay(audioIndex, itemIndex, at = null) {
    const playbackId = ++this.#playbackId
    this.#move((mark) => {
      mark(playbackId)
      return this.#play(audioIndex, itemIndex, playbackId, false, at).catch((e) =>
        this.#fail(playbackId, e, () => this.#replay(audioIndex, itemIndex, at)),
      )
    })
  }
  #onTimeUpdate() {
    this.#tick()
    const clock = this.#clock()
    if (clock !== undefined) this.dispatchEvent(new CustomEvent('progress', { detail: clock }))
  }
  // BookOrbit: one idempotent step of the narration clock, driven by animation frames while the
  // page is visible (short words) and by `timeupdate` always (screen locked, tab hidden).
  #tick() {
    const audio = this.#audio
    if (!this.#source || this.#busy || this.#state !== 'playing') return
    if (audio.paused || this.#pendingSeek !== null) return
    const items = this.#activeAudio?.items
    if (!items || this.#activeAudio.src !== this.#source) return
    const t = audio.currentTime
    let index = this.#itemIndex
    while (items[index + 1]?.begin <= t) index++
    if (index !== this.#itemIndex) {
      this.#unhighlight(true)
      this.#itemIndex = index
      this.#highlight()
    }
    const item = items[index]
    if (!(t > item.end)) return
    if (index === items.length - 1) this.#advance()
    else if (t > item.end + GAP_HOLD_SECONDS) this.#unhighlight(true)
  }
  #startFrames() {
    if (this.#frame !== null || typeof requestAnimationFrame !== 'function') return
    const step = () => {
      this.#frame = null
      if (this.#state !== 'playing' || !this.#audio || this.#audio.paused) return
      this.#tick()
      this.#frame = requestAnimationFrame(step)
    }
    this.#frame = requestAnimationFrame(step)
  }
  #stopFrames() {
    if (this.#frame !== null) cancelAnimationFrame(this.#frame)
    this.#frame = null
  }
  async #advance() {
    if (this.#advancing === this.#playbackId) return
    const playbackId = ++this.#playbackId
    this.#advancing = playbackId
    const [audioIndex, sectionIndex] = [this.#audioIndex, this.#sectionIndex]
    const again = () => {
      ;[this.#audioIndex, this.#sectionIndex] = [audioIndex, sectionIndex]
      this.#advance()
    }
    try {
      if (audioIndex < this.#entries.length - 1) await this.#play(audioIndex + 1, 0, playbackId, true)
      else await this.#nextSection(playbackId)
    } catch (e) {
      this.#fail(playbackId, e, again)
    } finally {
      if (this.#advancing === playbackId) this.#advancing = null
    }
  }
  async #nextSection(playbackId) {
    for (let index = this.#sectionIndex + 1; index < this.book.sections.length; index++) {
      if (playbackId !== this.#playbackId) return false
      if (!this.book.sections[index].mediaOverlay) continue
      if (await this.#startSection(index, () => true, playbackId, true)) return true
    }
    if (playbackId === this.#playbackId) this.#end()
    return false
  }
  #end() {
    this.#state = 'stopped'
    this.#stopFrames()
    this.#unhighlight()
    this.#audio?.pause()
    this.#release()
    this.#report('ended')
  }
  #seek(time) {
    const audio = this.#audio
    this.#flowing = false
    if (audio.readyState >= 1) {
      audio.currentTime = time
      this.#pendingSeek = null
    } else this.#pendingSeek = time
  }
  #request(src) {
    const controller = new AbortController()
    return { src, controller, blob: Promise.resolve(this.book.loadBlob(src, undefined, controller.signal)) }
  }
  // A file asked for again while it is still on its way is the same download.
  #loadBlob(src) {
    if (this.#loading?.src === src) return this.#loading.blob
    let load = this.#preload?.src === src ? this.#preload : null
    if (load) {
      const { blob, controller } = load
      this.#preload = null
      load = { src, controller, blob: blob.then((b) => b ?? this.book.loadBlob(src, undefined, controller.signal)) }
    } else load = this.#request(src)
    this.#loading = load
    const done = () => {
      if (this.#loading === load) this.#loading = null
    }
    load.blob.then(done, done)
    return load.blob
  }
  // Cancels the downloads a move to `src` leaves behind; one inside the open file keeps the next file.
  #dropLoads(src = null) {
    if (this.#loading && this.#loading.src !== src) {
      this.#loading.controller.abort()
      this.#loading = null
    }
    if (src !== null && src === this.#source) return
    if (this.#preload && this.#preload.src !== src) {
      this.#preload.controller.abort()
      this.#preload = null
    }
  }
  // BookOrbit: the URL a file streams from, or null to download it: no URL for this book (opened
  // from a file), a small file, or one whose stream failed lately.
  #streamURL(src) {
    const url = this.book.getMediaUrl?.(src) ?? null
    if (!url) return null
    const failed = this.#streamFailed.get(src)
    if (failed !== undefined && Date.now() - failed < STREAM_RETRY_MS) return null
    const size = this.book.getSize?.(src) ?? 0
    return size === 0 || size >= STREAM_MIN_BYTES ? url : null
  }
  async #open(src, playbackId) {
    this.#dropLoads(src)
    if (this.#source === src) return true
    const stream = this.#streamURL(src)
    const recover = this.#needsRecovery === src
    this.#needsRecovery = null
    if (stream) {
      if (recover) this.#recovering = { src, epoch: this.#moveEpoch }
      try {
        await (recover ? this.book.recoverMedia?.() : this.book.prepareMedia?.())
      } catch {
        // The stream's own failure path refreshes again.
      }
      if (playbackId !== this.#playbackId) return false
      this.#setSource(src, stream, false)
      return true
    }
    let blob
    try {
      blob = await this.#loadBlob(src)
    } catch (e) {
      blob = null
    }
    if (playbackId !== this.#playbackId) return false
    if (!(blob instanceof Blob)) throw new MediaOverlayLoadError(`Failed to load ${src}`)
    this.#setSource(src, URL.createObjectURL(blob), true)
    return true
  }
  #setSource(src, url, isBlob) {
    const audio = this.#element()
    const previous = this.#sourceURL
    this.#source = src
    this.#sourceURL = isBlob ? url : null
    this.#streamed = !isBlob
    this.#flowing = false
    this.#waiting = false
    this.#pendingSeek = null
    audio.src = url
    this.#applySettings()
    if (previous) URL.revokeObjectURL(previous)
  }
  #release() {
    const audio = this.#audio
    if (this.#sourceURL) URL.revokeObjectURL(this.#sourceURL)
    this.#clearStall()
    this.#warming?.controller.abort()
    this.#warming = null
    this.#source = null
    this.#sourceURL = null
    this.#streamed = false
    this.#flowing = false
    this.#waiting = false
    this.#pendingSeek = null
    if (audio) {
      audio.removeAttribute?.('src')
      audio.load?.()
    }
    // A stream that fails while a move is under way leaves that move its place and its download.
    if (!this.#busy) this.#landing = null
    this.#dropLoads(this.#busy ? this.#loading?.src : null)
    this.#nextSMIL = null
  }
  #preloadBlob(src) {
    if (!src || src === this.#source || this.#preload?.src === src) return
    if (this.#streamURL(src)) return this.#warm(src)
    this.#preload?.controller.abort()
    const load = this.#request(src)
    this.#preload = { ...load, blob: load.blob.catch(() => null) }
  }
  // BookOrbit: a streamed next file is not downloaded ahead; its first bytes are asked for, which
  // readies the connection and the server's caches so the change of file waits less.
  #warm(src) {
    if (this.#warming?.src === src) return
    this.#warming?.controller.abort()
    const controller = new AbortController()
    this.#warming = { src, controller }
    Promise.resolve()
      .then(() => this.book.warmMedia?.(src, controller.signal))
      .catch(() => {})
  }
  // BookOrbit: fetches the next audio file while this one plays, so a new file or chapter starts
  // without a gap. Only the current blob and this one are ever held.
  async #preloadNext() {
    const next = this.#entries[this.#audioIndex + 1]
    if (next) return this.#preloadBlob(next.src)
    const index = this.book.sections.findIndex((section, i) => i > this.#sectionIndex && section.mediaOverlay)
    if (index < 0) return
    const item = this.book.sections[index].mediaOverlay
    const playbackId = this.#playbackId
    try {
      const entries = await this.#parseSMIL(item)
      if (playbackId !== this.#playbackId || this.#state === 'stopped') return
      this.#nextSMIL = { item, entries }
      this.#preloadBlob(entries[0]?.src)
    } catch {
      this.#nextSMIL = null
    }
  }
  // BookOrbit: one audio element for every file: the same file is only seeked (or, when the next
  // chapter carries straight on, left playing), another file is swapped in by `src`, and `play()`
  // is never held back for `canplaythrough`.
  // `at` plays from that time of the file instead of the item's start (a skip by seconds).
  #play(audioIndex, itemIndex, playbackId = ++this.#playbackId, contiguous = false, at = null) {
    return this.#track(playbackId, async () => {
      this.#retry = null
      this.#unhighlight()
      this.#audioIndex = audioIndex
      this.#itemIndex = itemIndex
      this.#aimed = at === null ? null : { sectionIndex: this.#sectionIndex, audioIndex, at }
      const entry = this.#activeAudio
      const item = this.#activeItem
      if (!entry?.src || !item) return await this.#nextSection(playbackId)
      if (entry.src !== this.#source && this.#audio && !this.#audio.paused) this.#audio.pause()
      const begin = at ?? item.begin ?? 0
      this.#landing = begin
      if (this.#onPlaced?.playbackId === playbackId) this.#onPlaced.placed()
      if (!(await this.#open(entry.src, playbackId))) return false
      if (playbackId !== this.#playbackId) return false
      this.#pauseHeld = false
      const audio = this.#audio
      const t = audio.currentTime
      const carriesOn = contiguous && this.#pendingSeek === null && t >= begin - CONTIGUOUS_SECONDS && !(t >= item.end)
      if (!carriesOn) this.#seek(begin)
      this.#landing = null
      this.#highlight()
      if (this.#state === 'playing') this.#playAudio()
      void this.#preloadNext()
      return true
    })
  }
  // BookOrbit: a rejection from a play() of an older move or source, or of a source that failed to
  // load (its error event reports that), changes nothing.
  #playAudio() {
    const audio = this.#audio
    const [playbackId, source] = [this.#playbackId, this.#source]
    this.#applySettings()
    const played = audio.play()
    played?.catch((e) => {
      if (playbackId !== this.#playbackId || source !== this.#source || e?.name === 'NotSupportedError') return
      if (e?.name === 'AbortError' || !audio.paused || this.#state !== 'playing') return
      this.#state = 'paused'
      this.#stopFrames()
      if (e?.name === 'NotAllowedError') {
        this.#report('blocked')
        this.#error('blocked', e)
      } else {
        this.#report('paused')
        this.#error('playback', e)
      }
    })
  }
  // BookOrbit: the session only moves once a place is found; `play` is the intent of a reader's
  // start, which a pause asked for meanwhile overrides.
  async #startSection(sectionIndex, filter, playbackId, contiguous = false, play = false) {
    const section = this.book.sections[sectionIndex]
    const href = section?.id
    if (!href || !section.mediaOverlay) return false
    const entries = await this.#sectionEntries(section, playbackId)
    if (!entries) return false
    for (let i = 0; i < entries.length; i++) {
      const { items } = entries[i]
      for (let j = 0; j < items.length; j++) {
        if (items[j].text.split('#')[0] === href && filter(items[j], j, items)) {
          this.#commitSection(sectionIndex, entries)
          if (play) {
            this.#state = this.#pauseHeld ? 'paused' : 'playing'
            this.#pauseHeld = false
          }
          await this.#play(i, j, playbackId, contiguous)
          return true
        }
      }
    }
    return false
  }
  // BookOrbit: starting is also how a running session moves to another place (a tapped line, a
  // selection): the audio element, its rate and the session stay, and narration plays from there.
  // The filter applies to the requested section only; a later one starts at its beginning.
  async start(sectionIndex, filter = () => true, playbackId = ++this.#playbackId) {
    if (playbackId !== this.#playbackId) return false
    this.#moveEpoch++
    if (this.#state === 'stopped' || this.#state === undefined) this.#state = 'paused'
    const finding = this.#move((mark) => {
      mark(playbackId)
      return this.#track(playbackId, async () => {
        try {
          for (let index = sectionIndex; index < this.book.sections.length; index++) {
            const section = this.book.sections[index]
            if (!section?.id) return false
            if (!section.mediaOverlay) continue
            return await this.#startSection(index, index === sectionIndex ? filter : () => true, playbackId, false, true)
          }
          return false
        } catch (e) {
          this.#fail(playbackId, e, () => this.start(sectionIndex, filter))
          return false
        }
      })
    })
    const found = await finding
    if (!found && playbackId === this.#playbackId) this.#keepPlace()
    return found
  }
  // BookOrbit: puts narration at a place, paused, without loading or playing anything, so the player
  // can show from the moment a book opens; Play, a skip or a tap starts from there. A place the filter
  // does not find falls back to the first narrated item from that section on.
  async cue(sectionIndex, filter = () => true) {
    const playbackId = ++this.#playbackId
    this.#moveEpoch++
    const found = await this.#track(playbackId, async () => {
      try {
        for (const accept of [filter, () => true]) {
          for (let index = sectionIndex; index < this.book.sections.length; index++) {
            const section = this.book.sections[index]
            if (!section?.mediaOverlay) continue
            const entries = await this.#sectionEntries(section, playbackId)
            if (!entries) return false
            const check = index === sectionIndex ? accept : () => true
            for (let a = 0; a < entries.length; a++) {
              const items = entries[a].items
              const i = items.findIndex((item, j) => item.text.split('#')[0] === section.id && check(item, j, items))
              if (i < 0) continue
              this.#commitSection(index, entries)
              ;[this.#audioIndex, this.#itemIndex] = [a, i]
              return true
            }
            if (accept === filter) break
          }
        }
        return false
      } catch {
        return false
      }
    })
    if (!found || playbackId !== this.#playbackId) return false
    this.#state = 'paused'
    this.#report('paused')
    return true
  }
  // BookOrbit: a start that found no place leaves the session where it was and says so. A move it
  // replaced (an advance to the next file) may already have paused the audio and stepped the place on.
  #keepPlace() {
    if (this.#state !== 'playing') return this.#report('paused')
    if (this.#activeItem && this.#audio?.paused && !this.#busy) this.#replay(this.#audioIndex, this.#itemIndex)
  }
  pause() {
    if (this.#state === 'stopped') return
    this.#state = 'paused'
    if (this.#busy) this.#pauseHeld = true
    this.#stopFrames()
    this.#audio?.pause()
    this.#report('paused')
  }
  // BookOrbit: false when there is nothing to play yet (stopped, or the audio is still loading).
  resume() {
    if (this.#state === 'stopped') return false
    this.#pauseHeld = false
    this.#state = 'playing'
    if (this.#retry) {
      const retry = this.#retry
      this.#retry = null
      retry()
      return true
    }
    const entry = this.#activeAudio
    if (entry && entry.src !== this.#source) {
      if (this.#busy) return false
      const aimed = this.#aimed?.sectionIndex === this.#sectionIndex && this.#aimed.audioIndex === this.#audioIndex ? this.#aimed.at : null
      this.#replay(this.#audioIndex, this.#itemIndex, aimed)
      return true
    }
    if (!this.#source) return false
    this.#lit = false
    if (!this.#streamed) {
      this.#resumeAudio()
      return true
    }
    // A stream asks for data again on Play, so the sign-in is renewed first when it is near expiry.
    const [playbackId, source] = [this.#playbackId, this.#source]
    Promise.resolve()
      .then(() => this.book.prepareMedia?.())
      .catch(() => {})
      .then(() => {
        if (playbackId === this.#playbackId && source === this.#source && this.#state === 'playing') this.#resumeAudio()
      })
    return true
  }
  #resumeAudio() {
    if (this.#pendingSeek !== null && this.#audio.readyState >= 1) this.#seek(this.#pendingSeek)
    this.#playAudio()
  }
  stop() {
    this.#playbackId++
    this.#moveEpoch++
    this.#state = 'stopped'
    this.#pauseHeld = false
    this.#retry = null
    this.#recovering = null
    this.#needsRecovery = null
    this.#stopFrames()
    this.#audio?.pause()
    this.#unhighlight()
    this.#release()
    this.#reported = null
  }
  // BookOrbit: the chapter being narrated, read-only, for the lyrics view: its narrated items in
  // order and a fresh copy of its document (the page may show another chapter, or none yet).
  narratedChapter() {
    const section = this.book.sections[this.#sectionIndex]
    if (!this.#entries || !section?.createDocument || section.mediaOverlay !== this.#lastMediaOverlayItem) return null
    return {
      sectionIndex: this.#sectionIndex,
      href: section.id,
      items: this.#entries.flatMap((entry) => entry.items.map(({ text, sentence }) => ({ text, sentence }))),
      loadDocument: () => section.createDocument(),
    }
  }
  // BookOrbit: where narration is, for time left: the position inside this chapter's own audio
  // span (from its SMIL clips), and the book's `media:duration` figures around it. A seek not applied
  // yet counts as done. Undefined (no event) while a new file is under way, null when the chapter's
  // length is unknown.
  #clock() {
    const entries = this.#entries
    if (!this.#source || !entries?.length) return undefined
    if (this.#activeAudio?.src !== this.#source) return undefined
    return this.place()
  }
  // BookOrbit: the same for the place held now, loaded or not: a book opened with narration paused
  // shows its times before Play. Null when there is no place or the chapter's length is unknown.
  place() {
    if (!this.#entries?.length) return null
    const segments = this.#segments(this.#entries, this.#sectionIndex)
    const duration = this.#total(segments)
    const position = this.#chapterPosition(segments)
    if (duration === null || position === null) return null
    return { sectionIndex: this.#sectionIndex, position: Math.min(position, duration), duration, ...this.#bookTimes(this.#sectionIndex) }
  }
  // The book's `media:duration` figures around a chapter: the narrated chapters before and after it,
  // and the whole book. Null where the book does not give them.
  #bookTimes(sectionIndex) {
    const durations = this.book.media?.durations ?? {}
    const sum = (sections) =>
      sections.reduce((total, section) => {
        const seconds = durations[section.mediaOverlay.id]
        return total === null || !Number.isFinite(seconds) ? null : total + seconds
      }, 0)
    const narrated = this.book.sections.map((section, index) => ({ section, index })).filter(({ section }) => section.mediaOverlay)
    return {
      before: sum(narrated.filter(({ index }) => index < sectionIndex).map(({ section }) => section)),
      after: sum(narrated.filter(({ index }) => index > sectionIndex).map(({ section }) => section)),
      total: Number.isFinite(this.book.media?.duration) ? this.book.media.duration : null,
    }
  }
  // BookOrbit: previous and next step by sentence when the overlay groups words into sentences
  // (one item per word), and by item otherwise. Neither reloads the audio file. After the end of
  // the book they bring narration back, paused at the place chosen.
  #sentenceStart(audioIndex, itemIndex) {
    const sentence = this.#entries[audioIndex]?.items[itemIndex]?.sentence
    if (!sentence) return [audioIndex, itemIndex]
    let position = [audioIndex, itemIndex]
    for (let a = audioIndex, i = itemIndex - 1; a >= 0; a--, i = (this.#entries[a]?.items.length ?? 0) - 1) {
      for (; i >= 0; i--) {
        if (this.#entries[a].items[i].sentence !== sentence) return position
        position = [a, i]
      }
    }
    return position
  }
  #reopen() {
    if (this.#state !== 'stopped' || this.#reported !== 'ended') return
    this.#state = 'paused'
    this.#report('paused')
  }
  prev() {
    if (!this.#activeItem) return
    this.#moveEpoch++
    this.#reopen()
    const [a, i] = this.#sentenceStart(this.#audioIndex, this.#itemIndex)
    const before = i > 0 ? [a, i - 1] : a > 0 ? [a - 1, this.#entries[a - 1].items.length - 1] : null
    if (before) {
      this.#replay(...this.#sentenceStart(...before))
    } else if (this.#sectionIndex > 0) this.#startSectionFromEnd()
  }
  #startSectionFromEnd() {
    const playbackId = ++this.#playbackId
    return this.#move((mark) => {
      mark(playbackId)
      return this.#track(playbackId, async () => {
        try {
          for (let index = this.#sectionIndex - 1; index >= 0; index--) {
            const section = this.book.sections[index]
            if (!section.mediaOverlay) continue
            const entries = await this.#sectionEntries(section, playbackId)
            if (!entries?.length) return
            this.#commitSection(index, entries)
            const a = entries.length - 1
            const [pa, pi] = this.#sentenceStart(a, entries[a].items.length - 1)
            await this.#play(pa, pi, playbackId)
            return
          }
        } catch (e) {
          this.#fail(playbackId, e)
        }
      })
    })
  }
  // BookOrbit: next steps a whole sentence when the overlay groups words, and does nothing once ended.
  next() {
    if (!this.#activeItem) return
    if (this.#reported === 'ended') return
    this.#moveEpoch++
    const sentence = this.#activeItem?.sentence
    let [a, i] = [this.#audioIndex, this.#itemIndex]
    do {
      i++
      if (i >= (this.#entries[a]?.items.length ?? 0)) [a, i] = [a + 1, 0]
    } while (sentence && this.#entries[a]?.items[i].sentence === sentence)
    this.#replay(a, i)
  }
  // BookOrbit: moves narration by seconds of its audio, from chapter to chapter: before the first
  // narrated chapter it stays at 0, past the last one the book ends. Paused stays paused. After the
  // end, going back brings narration back, paused.
  seekBy(seconds) {
    const epoch = this.#moveEpoch
    return this.#move((mark) => this.#lastMove.then(() => (epoch === this.#moveEpoch ? this.#skip(seconds, mark) : undefined)))
  }
  async #skip(seconds, mark) {
    this.#recovering = null
    if (!this.#entries?.length || !Number.isFinite(seconds) || seconds === 0) return
    const ended = this.#reported === 'ended'
    if (ended ? seconds > 0 : this.#state === 'stopped') return
    // A skip only moves over audio whose length is known; otherwise narration stays where it is.
    let segments = this.#segments(this.#entries, this.#sectionIndex)
    let length = this.#total(segments)
    const from = ended ? length : this.#chapterPosition(segments)
    if (length === null || from === null || !segments.length) return
    const playbackId = ++this.#playbackId
    mark(playbackId)
    let target = null
    await this.#track(playbackId, async () => {
      try {
        let index = this.#sectionIndex
        let entries = this.#entries
        let position = from + seconds
        while (position < 0) {
          const before = await this.#narratedNeighbour(index, -1, playbackId)
          if (before === undefined) return
          if (!before) {
            position = 0
            break
          }
          ;({ index, entries } = before)
          segments = this.#segments(entries, index)
          length = this.#total(segments)
          if (length === null || !segments.length) return
          position += length
        }
        while (position > length) {
          const after = await this.#narratedNeighbour(index, 1, playbackId)
          if (after === undefined) return
          if (!after) {
            // The end of the book stays the place, so going back from it starts at the last chapter.
            const last = segments.at(-1)
            this.#commitSection(index, entries)
            this.#audioIndex = last.audioIndex
            this.#itemIndex = last.items.at(-1).itemIndex
            this.dispatchEvent(
              new CustomEvent('progress', { detail: { sectionIndex: index, position: length, duration: length, ...this.#bookTimes(index) } }),
            )
            return this.#end()
          }
          position -= length
          ;({ index, entries } = after)
          segments = this.#segments(entries, index)
          length = this.#total(segments)
          if (length === null || !segments.length) return
        }
        this.#reopen()
        target = this.#locate(segments, position)
        this.#commitSection(index, entries)
        const [audioIndex, itemIndex, at] = target
        await this.#play(audioIndex, itemIndex, playbackId, false, at)
        const clock = playbackId === this.#playbackId ? this.#clock() : undefined
        if (clock !== undefined) this.dispatchEvent(new CustomEvent('progress', { detail: clock }))
      } catch (e) {
        const retry = target
        this.#fail(playbackId, e, retry ? () => this.#replay(...retry) : null)
      }
    })
    // This skip found no place, and the move it replaced had not reached its own: that one goes on.
    if (target === null && playbackId === this.#playbackId && this.#landing !== null && this.#state !== 'stopped')
      this.#replay(this.#audioIndex, this.#itemIndex, this.#landing)
  }
  // The next (step 1) or previous (step -1) narrated section with its entries: null when there is
  // none, undefined when a newer move replaced this one.
  async #narratedNeighbour(sectionIndex, step, playbackId) {
    for (let index = sectionIndex + step; index >= 0 && index < this.book.sections.length; index += step) {
      const section = this.book.sections[index]
      if (!section?.mediaOverlay) continue
      const entries = await this.#sectionEntries(section, playbackId)
      if (!entries) return undefined
      if (entries.length) return { index, entries }
    }
    return null
  }
  // The clips of one section, file by file: an overlay file can hold several sections, each with its
  // own text href. A file without a clip end runs to the end of its audio when that is loaded, or takes
  // what the book's `media:duration` leaves when the section has the overlay to itself. Otherwise its
  // span is null: unknown, never guessed.
  #segments(entries, sectionIndex) {
    const href = this.book.sections[sectionIndex]?.id
    const segments = []
    let ownsOverlay = true
    entries.forEach((entry, audioIndex) => {
      const items = []
      entry.items.forEach((item, itemIndex) => {
        if (item.text.split('#')[0] === href) items.push({ begin: item.begin, end: item.end, itemIndex })
      })
      if (items.length !== entry.items.length) ownsOverlay = false
      if (!items.length) return
      const whole = items.length === entry.items.length
      const begin = whole ? entry.begin : (items[0].begin ?? entry.begin)
      const end = whole ? entry.end : items.at(-1).end
      const toFileEnd = items.at(-1).itemIndex === entry.items.length - 1
      let span = null
      if (Number.isFinite(end)) span = Math.max(0, end - begin)
      else if (toFileEnd && entry.src === this.#source && Number.isFinite(this.#audio?.duration)) span = Math.max(0, this.#audio.duration - begin)
      segments.push({ audioIndex, begin, items, span })
    })
    const unknown = segments.filter((segment) => segment.span === null)
    const duration = this.book.media?.durations?.[this.book.sections[sectionIndex]?.mediaOverlay?.id]
    if (ownsOverlay && unknown.length === 1 && Number.isFinite(duration))
      unknown[0].span = Math.max(0, duration - segments.reduce((total, segment) => total + (segment.span ?? 0), 0))
    return segments
  }
  #total(segments) {
    return segments.reduce((total, segment) => (total === null || segment.span === null ? null : total + segment.span), 0)
  }
  // Where narration is in this section, in seconds of its clips: the seek on its way when the audio
  // has not loaded yet, the time a failed skip aimed at, or the item's start while its file is being
  // swapped in. Null when a clip before it has an unknown length.
  #chapterPosition(segments) {
    const at = segments.findIndex((segment) => segment.audioIndex === this.#audioIndex)
    if (at < 0) return this.#total(segments)
    const before = this.#total(segments.slice(0, at))
    if (before === null) return null
    const segment = segments[at]
    const entry = this.#entries[segment.audioIndex]
    const aimed = this.#aimed?.sectionIndex === this.#sectionIndex && this.#aimed.audioIndex === segment.audioIndex ? this.#aimed.at : null
    const time =
      this.#landing ??
      (entry.src === this.#source && this.#audio
        ? (this.#pendingSeek ?? this.#audio.currentTime)
        : (aimed ?? this.#activeItem?.begin ?? segment.begin))
    const into = Math.max(0, time - segment.begin)
    return before + (segment.span === null ? into : Math.min(segment.span, into))
  }
  // The file, the item and the time of the file for a position in the section, picking the item the
  // way `#tick` does: the last one that has begun.
  #locate(segments, position) {
    let rest = position
    for (let i = 0; i < segments.length; i++) {
      const { audioIndex, begin, items, span } = segments[i]
      if (rest < span || i === segments.length - 1) {
        const at = begin + Math.min(Math.max(0, rest), span)
        let k = 0
        while (items[k + 1]?.begin <= at) k++
        return [audioIndex, items[k].itemIndex, at]
      }
      rest -= span
    }
    return [segments[0].audioIndex, segments[0].items[0].itemIndex, segments[0].begin]
  }
  // BookOrbit: whether `filter` accepts a narrated item of this section, without moving anything, so
  // a tap on text that is not narrated can do what a tap does instead.
  async narrates(sectionIndex, filter) {
    const section = this.book.sections[sectionIndex]
    const item = section?.mediaOverlay
    if (!section?.id || !item) return false
    try {
      let entries = this.#lastMediaOverlayItem === item ? this.#entries : null
      if (!entries) {
        entries = await this.#parseSMIL(item)
        this.#probed = { item, entries }
      }
      return entries.some(({ items }) => items.some((it, j) => it.text.split('#')[0] === section.id && filter(it, j, items)))
    } catch {
      return false
    }
  }
  setVolume(volume) {
    this.#volume = volume
    if (this.#audio) this.#audio.volume = volume
  }
  setRate(rate) {
    this.#rate = rate
    // BookOrbit: the default rate too, so the next file of the one audio element starts at this speed.
    if (this.#audio) {
      this.#audio.defaultPlaybackRate = rate
      this.#audio.playbackRate = rate
    }
  }
}

const isUUID = /([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})/

const getUUID = (opf) => {
  for (const el of opf.getElementsByTagNameNS(NS.DC, 'identifier')) {
    const [id] = getElementText(el).split(':').slice(-1)
    if (isUUID.test(id)) return id
  }
  return ''
}

const getIdentifier = (opf) =>
  getElementText(opf.getElementById(opf.documentElement.getAttribute('unique-identifier')) ?? opf.getElementsByTagNameNS(NS.DC, 'identifier')[0])

// https://www.w3.org/publishing/epub32/epub-ocf.html#sec-resource-obfuscation
const deobfuscate = async (key, length, blob) => {
  const array = new Uint8Array(await blob.slice(0, length).arrayBuffer())
  length = Math.min(length, array.length)
  for (var i = 0; i < length; i++) array[i] = array[i] ^ key[i % key.length]
  return new Blob([array, blob.slice(length)], { type: blob.type })
}

const sha1Digest = async (str) => {
  const data = new TextEncoder().encode(str)
  const subtle = globalThis.crypto?.subtle
  if (subtle) return new Uint8Array(await subtle.digest('SHA-1', data))

  // Plain HTTP LAN origins lack Web Crypto, but IDPF font obfuscation still requires SHA-1.
  const { sha1 } = await import('./vendor/sha1.js')
  return sha1(data)
}

const deobfuscators = (sha1 = sha1Digest) => ({
  'http://www.idpf.org/2008/embedding': {
    key: (opf) =>
      sha1(
        getIdentifier(opf)
          // eslint-disable-next-line no-control-regex
          .replaceAll(/[\u0020\u0009\u000d\u000a]/g, ''),
      ),
    decode: (key, blob) => deobfuscate(key, 1040, blob),
  },
  'http://ns.adobe.com/pdf/enc#RC': {
    key: (opf) => {
      const uuid = getUUID(opf).replaceAll('-', '')
      return Uint8Array.from({ length: 16 }, (_, i) => parseInt(uuid.slice(i * 2, i * 2 + 2), 16))
    },
    decode: (key, blob) => deobfuscate(key, 1024, blob),
  },
})

class Encryption {
  #uris = new Map()
  #decoders = new Map()
  #algorithms
  constructor(algorithms) {
    this.#algorithms = algorithms
  }
  async init(encryption, opf) {
    if (!encryption) return
    const data = Array.from(encryption.getElementsByTagNameNS(NS.ENC, 'EncryptedData'), (el) => ({
      algorithm: el.getElementsByTagNameNS(NS.ENC, 'EncryptionMethod')[0]?.getAttribute('Algorithm'),
      uri: el.getElementsByTagNameNS(NS.ENC, 'CipherReference')[0]?.getAttribute('URI'),
    }))
    for (const { algorithm, uri } of data) {
      if (!this.#decoders.has(algorithm)) {
        const algo = this.#algorithms[algorithm]
        if (!algo) {
          console.warn('Unknown encryption algorithm')
          continue
        }
        const key = await algo.key(opf)
        this.#decoders.set(algorithm, (blob) => algo.decode(key, blob))
      }
      this.#uris.set(uri, algorithm)
    }
  }
  getDecoder(uri) {
    return this.#decoders.get(this.#uris.get(uri)) ?? ((x) => x)
  }
}

class Resources {
  constructor({ opf, resolveHref }) {
    this.opf = opf
    const { $, $$, $$$ } = childGetter(opf, NS.OPF)

    const $manifest = $(opf.documentElement, 'manifest')
    const $spine = $(opf.documentElement, 'spine')
    const $$itemref = $$($spine, 'itemref')

    this.manifest = $$($manifest, 'item')
      .map(getAttributes('href', 'id', 'media-type', 'properties', 'media-overlay'))
      .map((item) => {
        item.href = resolveHref(item.href)
        item.properties = item.properties?.split(/\s/)
        return item
      })
    this.manifestById = new Map(this.manifest.map((item) => [item.id, item]))
    this.spine = $$itemref
      .map(getAttributes('idref', 'id', 'linear', 'properties'))
      .map((item) => ((item.properties = item.properties?.split(/\s/)), item))
    this.pageProgressionDirection = $spine.getAttribute('page-progression-direction')

    this.navPath = this.getItemByProperty('nav')?.href
    this.ncxPath = (this.getItemByID($spine.getAttribute('toc')) ?? this.manifest.find((item) => item.mediaType === MIME.NCX))?.href

    const $guide = $(opf.documentElement, 'guide')
    if ($guide)
      this.guide = $$($guide, 'reference')
        .map(getAttributes('type', 'title', 'href'))
        .map(({ type, title, href }) => ({
          label: title,
          type: type.split(/\s/),
          href: resolveHref(href),
        }))

    this.cover =
      this.getItemByProperty('cover-image') ??
      // EPUB 2 compat
      this.getItemByID($$$(opf, 'meta').find(filterAttribute('name', 'cover'))?.getAttribute('content')) ??
      this.getItemByHref(this.guide?.find((ref) => ref.type.includes('cover'))?.href)

    this.cfis = CFI.fromElements($$itemref)
  }
  getItemByID(id) {
    return this.manifestById.get(id)
  }
  getItemByHref(href) {
    return this.manifest.find((item) => item.href === href)
  }
  getItemByProperty(prop) {
    return this.manifest.find((item) => item.properties?.includes(prop))
  }
  resolveCFI(cfi) {
    const parts = CFI.parse(cfi)
    const top = (parts.parent ?? parts).shift()
    let $itemref = CFI.toElement(this.opf, top)
    // make sure it's an idref; if not, try again without the ID assertion
    // mainly because Epub.js used to generate wrong ID assertions
    // https://github.com/futurepress/epub.js/issues/1236
    if ($itemref && $itemref.nodeName !== 'idref') {
      top.at(-1).id = null
      $itemref = CFI.toElement(this.opf, top)
    }
    const idref = $itemref?.getAttribute('idref')
    const index = this.spine.findIndex((item) => item.idref === idref)
    const anchor = (doc) => CFI.toRange(doc, parts)
    return { index, anchor }
  }
}

class Loader {
  #cache = new Map()
  #children = new Map()
  #refCount = new Map()
  #getDirectUrl = null // Function to get direct streaming URLs for lazy loading
  eventTarget = new EventTarget()
  constructor({ loadText, loadBlob, resources, getDirectUrl }) {
    this.loadText = loadText
    this.loadBlob = loadBlob
    this.manifest = resources.manifest
    this.assets = resources.manifest
    this.#getDirectUrl = getDirectUrl ?? null
    // needed only when replacing in (X)HTML w/o parsing (see below)
    //.filter(({ mediaType }) => ![MIME.XHTML, MIME.HTML].includes(mediaType))
  }

  // Check if a media type is an image
  #isImage(mediaType) {
    return mediaType?.startsWith('image/') ?? false
  }

  // Check if a media type is a font
  #isFont(mediaType) {
    return (
      mediaType?.includes('font') ||
      mediaType === 'application/vnd.ms-opentype' ||
      mediaType === 'application/x-font-ttf' ||
      mediaType === 'application/x-font-otf' ||
      mediaType === 'application/x-font-woff' ||
      mediaType === 'font/otf' ||
      mediaType === 'font/ttf' ||
      mediaType === 'font/woff' ||
      mediaType === 'font/woff2'
    )
  }
  async createURL(href, data, type, parent) {
    if (!data) return ''
    const detail = { data, type }
    Object.defineProperty(detail, 'name', { value: href }) // readonly
    const event = new CustomEvent('data', { detail })
    this.eventTarget.dispatchEvent(event)
    const newData = await event.detail.data
    const newType = await event.detail.type
    const url = URL.createObjectURL(new Blob([newData], { type: newType }))
    this.#cache.set(href, url)
    this.#refCount.set(href, 1)
    if (parent) {
      const childList = this.#children.get(parent)
      if (childList) childList.push(href)
      else this.#children.set(parent, [href])
    }
    return url
  }
  ref(href, parent) {
    const childList = this.#children.get(parent)
    if (!childList?.includes(href)) {
      this.#refCount.set(href, this.#refCount.get(href) + 1)
      //console.log(`referencing ${href}, now ${this.#refCount.get(href)}`)
      if (childList) childList.push(href)
      else this.#children.set(parent, [href])
    }
    return this.#cache.get(href)
  }
  unref(href) {
    if (!this.#refCount.has(href)) return
    const count = this.#refCount.get(href) - 1
    //console.log(`unreferencing ${href}, now ${count}`)
    if (count < 1) {
      //console.log(`unloading ${href}`)
      URL.revokeObjectURL(this.#cache.get(href))
      this.#cache.delete(href)
      this.#refCount.delete(href)
      // unref children
      const childList = this.#children.get(href)
      if (childList) while (childList.length) this.unref(childList.pop())
      this.#children.delete(href)
    } else this.#refCount.set(href, count)
  }
  // load manifest item, recursively loading all resources as needed
  async loadItem(item, parents = []) {
    if (!item) return null
    const { href, mediaType } = item

    const isScript = MIME.JS.test(item.mediaType)
    const detail = { type: mediaType, isScript, allow: true }
    const event = new CustomEvent('load', { detail })
    this.eventTarget.dispatchEvent(event)
    const allow = await event.detail.allow
    if (!allow) return null

    const parent = parents.at(-1)
    if (this.#cache.has(href)) return this.ref(href, parent)

    const shouldReplace =
      (isScript || [MIME.XHTML, MIME.HTML, MIME.CSS, MIME.SVG].includes(mediaType)) &&
      // prevent circular references
      parents.every((p) => p !== href)
    if (shouldReplace) return this.loadReplaced(item, parents)
    // NOTE: this can be replaced with `Promise.try()`
    const tryLoadBlob = Promise.resolve().then(() => this.loadBlob(href))
    return this.createURL(href, tryLoadBlob, mediaType, parent)
  }
  async loadHref(href, base, parents = []) {
    if (isExternal(href)) return href
    const path = resolveURL(href, base)
    const item = this.manifest.find((item) => item.href === path)
    if (!item) return href
    return this.loadItem(item, parents.concat(base))
  }
  async loadReplaced(item, parents = []) {
    const { href, mediaType } = item
    const parent = parents.at(-1)
    let str = ''
    try {
      str = await this.loadText(href)
    } catch (e) {
      return this.createURL(href, Promise.reject(e), mediaType, parent)
    }
    if (!str) return null

    // note that one can also just use `replaceString` for everything:
    // ```
    // const replaced = await this.replaceString(str, href, parents)
    // return this.createURL(href, replaced, mediaType, parent)
    // ```
    // which is basically what Epub.js does, which is simpler, but will
    // break things like iframes (because you don't want to replace links)
    // or text that just happen to be paths

    // parse and replace in HTML
    if ([MIME.XHTML, MIME.HTML, MIME.SVG].includes(mediaType)) {
      let doc = new DOMParser().parseFromString(str, mediaType)
      // change to HTML if it's not valid XHTML
      if (mediaType === MIME.XHTML && (doc.querySelector('parsererror') || !doc.documentElement?.namespaceURI)) {
        console.warn(doc.querySelector('parsererror')?.innerText ?? 'Invalid XHTML')
        item.mediaType = MIME.HTML
        doc = new DOMParser().parseFromString(str, item.mediaType)
      }
      // replace hrefs in XML processing instructions
      // this is mainly for SVGs that use xml-stylesheet
      if ([MIME.XHTML, MIME.SVG].includes(item.mediaType)) {
        let child = doc.firstChild
        while (child instanceof ProcessingInstruction) {
          if (child.data) {
            const replacedData = await replaceSeries(child.data, /(?:^|\s*)(href\s*=\s*['"])([^'"]*)(['"])/i, (_, p1, p2, p3) =>
              this.loadHref(p2, href, parents).then((p2) => `${p1}${p2}${p3}`),
            )
            child.replaceWith(doc.createProcessingInstruction(child.target, replacedData))
          }
          child = child.nextSibling
        }
      }
      // replace hrefs (excluding anchors)
      const replace = async (el, attr) => el.setAttribute(attr, await this.loadHref(el.getAttribute(attr), href, parents))

      // Helper to check if element is an image that should use direct URL
      const shouldUseDirectUrl = (el, attr) => {
        if (!this.#getDirectUrl) return false
        const srcAttr = el.getAttribute(attr)
        if (!srcAttr || isExternal(srcAttr)) return false
        const path = resolveURL(srcAttr, href)
        const item = this.manifest.find((item) => item.href === path)
        return item && this.#isImage(item.mediaType)
      }

      // Replace with direct URL (for images) - browser loads on-demand
      const replaceWithDirectUrl = (el, attr) => {
        const srcAttr = el.getAttribute(attr)
        const path = resolveURL(srcAttr, href)
        const directUrl = this.#getDirectUrl(path)
        if (directUrl) {
          el.setAttribute(attr, directUrl)
          return true
        }
        return false
      }

      // Process link elements (stylesheets, etc.)
      for (const el of doc.querySelectorAll('link[href]')) await replace(el, 'href')

      // Process elements with src attribute
      // For images: use direct URLs so browser can load on-demand
      // For others: load and create blob URL
      for (const el of doc.querySelectorAll('[src]')) {
        if (shouldUseDirectUrl(el, 'src')) {
          replaceWithDirectUrl(el, 'src')
        } else {
          await replace(el, 'src')
        }
      }

      // Process poster attributes (videos)
      for (const el of doc.querySelectorAll('[poster]')) {
        if (shouldUseDirectUrl(el, 'poster')) {
          replaceWithDirectUrl(el, 'poster')
        } else {
          await replace(el, 'poster')
        }
      }

      for (const el of doc.querySelectorAll('object[data]')) await replace(el, 'data')
      for (const el of doc.querySelectorAll('[*|href]:not([href])'))
        el.setAttributeNS(NS.XLINK, 'href', await this.loadHref(el.getAttributeNS(NS.XLINK, 'href'), href, parents))

      // Process srcset attributes
      for (const el of doc.querySelectorAll('[srcset]'))
        el.setAttribute(
          'srcset',
          await replaceSeries(el.getAttribute('srcset'), /(\s*)(.+?)\s*((?:\s[\d.]+[wx])+\s*(?:,|$)|,\s+|$)/g, (_, p1, p2, p3) =>
            this.loadHref(p2, href, parents).then((p2) => `${p1}${p2}${p3}`),
          ),
        )
      // replace inline styles
      for (const el of doc.querySelectorAll('style')) {
        if (!el.textContent) continue
        const css = await this.replaceCSS(el.textContent, href, parents)
        el.textContent = isInSVG(el) ? css : await this.transformCSS(css, href)
      }
      for (const el of doc.querySelectorAll('[style]')) {
        const css = await this.replaceCSS(el.getAttribute('style'), href, parents)
        el.setAttribute('style', isInSVG(el) ? css : await this.transformCSS(css, href))
      }
      // TODO: replace inline scripts? probably not worth the trouble
      const result = new XMLSerializer().serializeToString(doc)
      return this.createURL(href, result, item.mediaType, parent)
    }

    const result =
      mediaType === MIME.CSS ? await this.transformCSS(await this.replaceCSS(str, href, parents), href) : await this.replaceString(str, href, parents)
    return this.createURL(href, result, mediaType, parent)
  }
  // Lets the host rewrite book CSS before it is used. CSS that styles SVG is never passed here,
  // because its sizes belong to the drawing's coordinate system rather than to the text.
  async transformCSS(css, href) {
    const detail = { data: css }
    Object.defineProperty(detail, 'name', { value: href })
    this.eventTarget.dispatchEvent(new CustomEvent('css', { detail }))
    return await detail.data
  }
  async replaceCSS(str, href, parents = []) {
    // For url() references, use direct URLs for fonts and images (lazy loading)
    // This avoids fetching all fonts/images upfront - browser fetches on-demand
    const replacedUrls = await replaceSeries(str, /url\(\s*["']?([^'"\n]*?)\s*["']?\s*\)/gi, async (_, url) => {
      if (isExternal(url)) return `url("${url}")`

      const path = resolveURL(url, href)
      const item = this.manifest.find((item) => item.href === path)

      // If we have getDirectUrl and this is a font or image, use direct URL
      // This lets the browser fetch on-demand instead of us prefetching everything
      if (this.#getDirectUrl && item && (this.#isFont(item.mediaType) || this.#isImage(item.mediaType))) {
        const directUrl = this.#getDirectUrl(path)
        if (directUrl) return `url("${directUrl}")`
      }

      // For other resources (like CSS), load them normally
      const loadedUrl = await this.loadHref(url, href, parents)
      return `url("${loadedUrl}")`
    })

    // apart from `url()`, strings can be used for `@import` (but why?!)
    // CSS imports need to be loaded and processed
    const replacedImports = await replaceSeries(replacedUrls, /@import\s*["']([^"'\n]*?)["']/gi, (_, url) =>
      this.loadHref(url, href, parents).then((url) => `@import "${url}"`),
    )

    // Add font-display: swap to @font-face rules that don't have it
    // This ensures text is visible immediately while fonts load
    return replacedImports.replace(/@font-face\s*\{([^}]*)\}/gi, (match, content) => {
      // Check if font-display is already set
      if (/font-display\s*:/i.test(content)) {
        return match
      }
      // Add font-display: swap before the closing brace
      return `@font-face {${content}font-display: swap;}`
    })
  }
  // find & replace all possible relative paths for all assets without parsing
  replaceString(str, href, parents = []) {
    const assetMap = new Map()
    const urls = this.assets
      .map((asset) => {
        // do not replace references to the file itself
        if (asset.href === href) return
        // href was decoded and resolved when parsing the manifest
        const relative = pathRelative(pathDirname(href), asset.href)
        const relativeEnc = encodeURI(relative)
        const rootRelative = '/' + asset.href
        const rootRelativeEnc = encodeURI(rootRelative)
        const set = new Set([relative, relativeEnc, rootRelative, rootRelativeEnc])
        for (const url of set) assetMap.set(url, asset)
        return Array.from(set)
      })
      .flat()
      .filter((x) => x)
    if (!urls.length) return str
    const regex = new RegExp(urls.map(regexEscape).join('|'), 'g')
    return replaceSeries(str, regex, async (match) => this.loadItem(assetMap.get(match.replace(/^\//, '')), parents.concat(href)))
  }
  unloadItem(item) {
    this.unref(item?.href)
  }
  destroy() {
    for (const url of this.#cache.values()) URL.revokeObjectURL(url)
  }
}

const getHTMLFragment = (doc, id) => doc.getElementById(id) ?? doc.querySelector(`[name="${CSS.escape(id)}"]`)

const getPageSpread = (properties) => {
  for (const p of properties) {
    if (p === 'page-spread-left' || p === 'rendition:page-spread-left') return 'left'
    if (p === 'page-spread-right' || p === 'rendition:page-spread-right') return 'right'
    if (p === 'rendition:page-spread-center') return 'center'
  }
}

const getDisplayOptions = (doc) => {
  if (!doc) return null
  return {
    fixedLayout: getElementText(doc.querySelector('option[name="fixed-layout"]')),
    openToSpread: getElementText(doc.querySelector('option[name="open-to-spread"]')),
  }
}

export class EPUB {
  parser = new DOMParser()
  #loader
  #encryption
  #getDirectUrl = null
  // BookOrbit: a streamed book also gives `getMediaUrl` (the URL a narration file streams from),
  // `warmMedia` (asks for a file's first bytes), `prepareMedia` (keeps the sign-in fresh before a
  // stream) and `recoverMedia` (forces a new sign-in after a stream failed). A book opened from a
  // file has none, and its narration is downloaded.
  constructor({ loadText, loadBlob, getSize, getDirectUrl, sha1, getMediaUrl, warmMedia, prepareMedia, recoverMedia }) {
    this.loadText = loadText
    this.loadBlob = loadBlob
    this.getSize = getSize
    this.getMediaUrl = getMediaUrl
    this.warmMedia = warmMedia
    this.prepareMedia = prepareMedia
    this.recoverMedia = recoverMedia
    this.#getDirectUrl = getDirectUrl ?? null
    this.#encryption = new Encryption(deobfuscators(sha1))
  }
  async #loadXML(uri) {
    const str = await this.loadText(uri)
    if (!str) return null
    const doc = this.parser.parseFromString(str, MIME.XML)
    if (doc.querySelector('parsererror'))
      throw new Error(`XML parsing error: ${uri}
${doc.querySelector('parsererror').innerText}`)
    return doc
  }
  async init() {
    const $container = await this.#loadXML('META-INF/container.xml')
    if (!$container) throw new Error('Failed to load container file')

    const opfs = Array.from($container.getElementsByTagNameNS(NS.CONTAINER, 'rootfile'), getAttributes('full-path', 'media-type')).filter(
      (file) => file.mediaType === 'application/oebps-package+xml',
    )

    if (!opfs.length) throw new Error('No package document defined in container')
    const opfPath = opfs[0].fullPath
    const opf = await this.#loadXML(opfPath)
    if (!opf) throw new Error('Failed to load package document')

    const $encryption = await this.#loadXML('META-INF/encryption.xml')
    await this.#encryption.init($encryption, opf)

    this.resources = new Resources({
      opf,
      resolveHref: (url) => resolveURL(url, opfPath),
    })
    this.#loader = new Loader({
      loadText: this.loadText,
      loadBlob: (uri) => Promise.resolve(this.loadBlob(uri)).then(this.#encryption.getDecoder(uri)),
      resources: this.resources,
      getDirectUrl: this.#getDirectUrl,
    })
    this.transformTarget = this.#loader.eventTarget
    this.sections = this.resources.spine
      .map((spineItem, index) => {
        const { idref, linear, properties = [] } = spineItem
        const item = this.resources.getItemByID(idref)
        if (!item) {
          console.warn(`Could not find item with ID "${idref}" in manifest`)
          return null
        }
        return {
          id: item.href,
          load: () => this.#loader.loadItem(item),
          unload: () => this.#loader.unloadItem(item),
          createDocument: () => this.loadDocument(item),
          size: this.getSize(item.href),
          cfi: this.resources.cfis[index],
          linear,
          pageSpread: getPageSpread(properties),
          resolveHref: (href) => resolveURL(href, item.href),
          mediaOverlay: item.mediaOverlay ? this.resources.getItemByID(item.mediaOverlay) : null,
        }
      })
      .filter((s) => s)

    const { navPath, ncxPath } = this.resources
    if (navPath)
      try {
        const resolve = (url) => resolveURL(url, navPath)
        const navDoc = await this.#loadXML(navPath)
        if (navDoc) {
          const nav = parseNav(navDoc, resolve)
          this.toc = nav.toc
          this.pageList = nav.pageList
          this.landmarks = nav.landmarks
        }
      } catch (e) {
        console.warn(e)
      }
    if (!this.toc && ncxPath)
      try {
        const resolve = (url) => resolveURL(url, ncxPath)
        const ncxDoc = await this.#loadXML(ncxPath)
        if (ncxDoc) {
          const ncx = parseNCX(ncxDoc, resolve)
          this.toc = ncx.toc
          this.pageList = ncx.pageList
        }
      } catch (e) {
        console.warn(e)
      }
    this.landmarks ??= this.resources.guide

    const { metadata, rendition, media } = getMetadata(opf)
    this.metadata = metadata
    this.rendition = rendition
    this.media = media
    this.dir = this.resources.pageProgressionDirection
    const displayOptions = getDisplayOptions(
      (await this.#loadXML('META-INF/com.apple.ibooks.display-options.xml')) ?? (await this.#loadXML('META-INF/com.kobobooks.display-options.xml')),
    )
    if (displayOptions) {
      if (displayOptions.fixedLayout === 'true') this.rendition.layout ??= 'pre-paginated'
      if (displayOptions.openToSpread === 'false')
        this.sections.find((section) => section.linear !== 'no').pageSpread ??= this.dir === 'rtl' ? 'left' : 'right'
    }
    return this
  }
  async loadDocument(item) {
    const str = await this.loadText(item.href)
    if (!str) throw new Error(`Failed to load section document: ${item.href}`)
    return this.parser.parseFromString(str, item.mediaType)
  }
  getMediaOverlay() {
    return new MediaOverlay(this, this.#loadXML.bind(this))
  }
  resolveCFI(cfi) {
    return this.resources.resolveCFI(cfi)
  }
  resolveHref(href) {
    const [path, hash] = href.split('#')
    const item = this.resources.getItemByHref(decodeURI(path))
    if (!item) return null
    const index = this.resources.spine.findIndex(({ idref }) => idref === item.id)
    const anchor = hash ? (doc) => getHTMLFragment(doc, hash) : () => 0
    return { index, anchor }
  }
  splitTOCHref(href) {
    return href?.split('#') ?? []
  }
  getTOCFragment(doc, id) {
    return doc.getElementById(id) ?? doc.querySelector(`[name="${CSS.escape(id)}"]`)
  }
  isExternal(uri) {
    return isExternal(uri)
  }
  async getCover() {
    const cover = this.resources?.cover
    return cover?.href ? new Blob([await this.loadBlob(cover.href)], { type: cover.mediaType }) : null
  }
  async getCalibreBookmarks() {
    const txt = await this.loadText('META-INF/calibre_bookmarks.txt')
    const magic = 'encoding=json+base64:'
    if (txt?.startsWith(magic)) {
      const json = atob(txt.slice(magic.length))
      return JSON.parse(json)
    }
  }
  destroy() {
    this.#loader?.destroy()
  }
}
