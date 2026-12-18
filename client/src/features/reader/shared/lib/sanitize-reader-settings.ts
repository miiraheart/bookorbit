import {
  CBX_SPREAD_GAP_MAX,
  CBX_SPREAD_GAP_MIN,
  CBX_READER_DEFAULTS,
  EPUB_FONT_SIZE_MAX,
  EPUB_FONT_SIZE_MIN,
  EPUB_LETTER_SPACING_MAX,
  EPUB_LETTER_SPACING_MIN,
  EPUB_PARAGRAPH_SPACING_MAX,
  EPUB_PARAGRAPH_SPACING_MIN,
  EPUB_READER_DEFAULTS,
  EPUB_TEXT_INDENT_MAX,
  EPUB_TEXT_INDENT_MIN,
  EPUB_WORD_SPACING_MAX,
  EPUB_WORD_SPACING_MIN,
  PDF_READER_DEFAULTS,
  type CbxReaderSettings,
  type EpubReaderSettings,
  type PdfReaderSettings,
  type ReaderFormatGroup,
  type ReaderSettings,
  isCssFontWeight,
  isSafeFontFamily,
} from '@bookorbit/types'
import { sanitizeEpubComfortSettings } from './sanitize-epub-comfort'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isNumberInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function isIntegerInRange(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && isNumberInRange(value, min, max)
}

function isNullableNumberInRange(value: unknown, min: number, max: number): value is number | null {
  return value === null || isNumberInRange(value, min, max)
}

function sanitizeEpubPartialSettings(settings: unknown): Partial<EpubReaderSettings> | null {
  if (!isRecord(settings)) return null

  const out: Partial<EpubReaderSettings> = {}

  if (typeof settings.themeName === 'string' && settings.themeName.length > 0) {
    out.themeName = settings.themeName
  }
  if (typeof settings.isDark === 'boolean') {
    out.isDark = settings.isDark
  }
  if (isSafeFontFamily(settings.fontFamily) || settings.fontFamily === null) {
    out.fontFamily = settings.fontFamily
  }
  if (isCssFontWeight(settings.fontWeight)) {
    out.fontWeight = settings.fontWeight
  }
  if (settings.fontStyle === 'normal' || settings.fontStyle === 'italic') {
    out.fontStyle = settings.fontStyle
  }
  if (isNumberInRange(settings.fontSize, EPUB_FONT_SIZE_MIN, EPUB_FONT_SIZE_MAX)) {
    out.fontSize = settings.fontSize
  }
  if (isNumberInRange(settings.lineHeight, 0.8, 3)) {
    out.lineHeight = settings.lineHeight
  }
  if (isNumberInRange(settings.paragraphSpacing, EPUB_PARAGRAPH_SPACING_MIN, EPUB_PARAGRAPH_SPACING_MAX)) {
    out.paragraphSpacing = settings.paragraphSpacing
  }
  if (isNullableNumberInRange(settings.letterSpacing, EPUB_LETTER_SPACING_MIN, EPUB_LETTER_SPACING_MAX)) {
    out.letterSpacing = settings.letterSpacing
  }
  if (isNullableNumberInRange(settings.wordSpacing, EPUB_WORD_SPACING_MIN, EPUB_WORD_SPACING_MAX)) {
    out.wordSpacing = settings.wordSpacing
  }
  if (isNullableNumberInRange(settings.textIndent, EPUB_TEXT_INDENT_MIN, EPUB_TEXT_INDENT_MAX)) {
    out.textIndent = settings.textIndent
  }
  if (isIntegerInRange(settings.maxColumnCount, 1, 10)) {
    out.maxColumnCount = settings.maxColumnCount
  }
  if (isNumberInRange(settings.gap, 0, 0.5)) {
    out.gap = settings.gap
  }
  if (isIntegerInRange(settings.maxInlineSize, 400, 1600)) {
    out.maxInlineSize = settings.maxInlineSize
  }
  if (isIntegerInRange(settings.maxBlockSize, 600, 2400)) {
    out.maxBlockSize = settings.maxBlockSize
  }
  if (typeof settings.justify === 'boolean') {
    out.justify = settings.justify
  }
  if (typeof settings.hyphenate === 'boolean') {
    out.hyphenate = settings.hyphenate
  }
  if (settings.flow === 'paginated' || settings.flow === 'scrolled') {
    out.flow = settings.flow
  }
  if (typeof settings.overrideBookFormatting === 'boolean') {
    out.overrideBookFormatting = settings.overrideBookFormatting
  }
  if (settings.footerDisplayMode === 0 || settings.footerDisplayMode === 1 || settings.footerDisplayMode === 2) {
    out.footerDisplayMode = settings.footerDisplayMode
  }
  if (settings.fixedLayoutSpread === 'auto' || settings.fixedLayoutSpread === 'none') {
    out.fixedLayoutSpread = settings.fixedLayoutSpread
  }
  if (settings.pageChosen === true) {
    out.pageChosen = true
  }

  return { ...out, ...sanitizeEpubComfortSettings(settings) }
}

function sanitizeCbxPartialSettings(settings: unknown): Partial<CbxReaderSettings> | null {
  if (!isRecord(settings)) return null

  const out: Partial<CbxReaderSettings> = {}

  if (settings.fitMode === 'fit-page' || settings.fitMode === 'fit-width' || settings.fitMode === 'fit-height' || settings.fitMode === 'actual') {
    out.fitMode = settings.fitMode
  }
  if (settings.viewMode === 'single' || settings.viewMode === 'two-page') {
    out.viewMode = settings.viewMode
  }
  if (settings.scrollMode === 'paginated' || settings.scrollMode === 'infinite' || settings.scrollMode === 'long-strip') {
    out.scrollMode = settings.scrollMode
  }
  if (settings.direction === 'ltr' || settings.direction === 'rtl') {
    out.direction = settings.direction
  }
  if (settings.spreadAlignment === 'normal' || settings.spreadAlignment === 'shifted') {
    out.spreadAlignment = settings.spreadAlignment
  }
  if (isIntegerInRange(settings.spreadGap, CBX_SPREAD_GAP_MIN, CBX_SPREAD_GAP_MAX)) {
    out.spreadGap = settings.spreadGap
  }
  if (typeof settings.forceTwoPage === 'boolean') {
    out.forceTwoPage = settings.forceTwoPage
  }
  if (settings.widePageSingletonMode === 'auto' || settings.widePageSingletonMode === 'disable') {
    out.widePageSingletonMode = settings.widePageSingletonMode
  }
  if (settings.bgColor === 'black' || settings.bgColor === 'gray' || settings.bgColor === 'white') {
    out.bgColor = settings.bgColor
  }
  if (typeof settings.autoAdvance === 'boolean') {
    out.autoAdvance = settings.autoAdvance
  }

  return out
}

function sanitizePdfPartialSettings(settings: unknown): Partial<PdfReaderSettings> | null {
  if (!isRecord(settings)) return null

  const out: Partial<PdfReaderSettings> = {}

  if (settings.scrollMode === 'vertical' || settings.scrollMode === 'horizontal' || settings.scrollMode === 'page') {
    out.scrollMode = settings.scrollMode
  } else if (settings.scrollMode === 'wrapped') {
    out.scrollMode = 'vertical'
  }
  if (settings.spread === 'none' || settings.spread === 'odd' || settings.spread === 'even' || settings.spread === 'auto') {
    out.spread = settings.spread
  }
  if (settings.zoomMode === 'fit-width' || settings.zoomMode === 'fit-page' || settings.zoomMode === 'automatic' || settings.zoomMode === 'custom') {
    out.zoomMode = settings.zoomMode
  }
  if (isNumberInRange(settings.customScale, 0.25, 4)) {
    out.customScale = settings.customScale
  }
  if (settings.rotation === 0 || settings.rotation === 90 || settings.rotation === 180 || settings.rotation === 270) {
    out.rotation = settings.rotation
  }

  return out
}

/** Preset records describe the account defaults only; the server refuses them on a book. */
function withoutPresetRecords(delta: Partial<EpubReaderSettings> | null): Partial<EpubReaderSettings> | null {
  if (!delta) return null
  const { comfortPresetDyslexia: _dyslexia, comfortPresetAdhd: _adhd, ...rest } = delta
  return rest
}

export function sanitizeBookDelta(group: ReaderFormatGroup, raw: unknown): Partial<ReaderSettings> | null {
  if (group === 'epub') return withoutPresetRecords(sanitizeEpubPartialSettings(raw)) as Partial<ReaderSettings> | null
  if (group === 'pdf') return sanitizePdfPartialSettings(raw) as Partial<ReaderSettings> | null
  if (group !== 'cbx') return isRecord(raw) ? (raw as Partial<ReaderSettings>) : null
  const sanitized = sanitizeCbxPartialSettings(raw)
  return sanitized as Partial<ReaderSettings> | null
}

export function sanitizeDefaultSettings(group: ReaderFormatGroup, raw: unknown): ReaderSettings | null {
  if (group === 'epub') {
    const sanitized = sanitizeEpubPartialSettings(raw)
    if (!sanitized) return null
    return {
      ...EPUB_READER_DEFAULTS,
      ...sanitized,
    } as ReaderSettings
  }
  if (group === 'pdf') {
    const sanitized = sanitizePdfPartialSettings(raw)
    if (!sanitized) return null
    return {
      ...PDF_READER_DEFAULTS,
      ...sanitized,
    } as ReaderSettings
  }
  if (group !== 'cbx') return isRecord(raw) ? (raw as unknown as ReaderSettings) : null

  const sanitized = sanitizeCbxPartialSettings(raw)
  if (!sanitized) return null

  return {
    ...CBX_READER_DEFAULTS,
    ...sanitized,
  } as ReaderSettings
}
