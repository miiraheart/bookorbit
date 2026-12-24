import { Injectable } from '@nestjs/common';

import { chapterIndexFromSpineStep, compareCfi, findElementById, parseCfi } from './cfi.utils';
import { EpubDomService } from './epub-dom.service';
import {
  CfiToXPointerResult,
  ChapterDocument,
  ConversionResult,
  CONVERTER_VERSION,
  cfiPointToCollapsedCp,
  cfiPointToXPointer,
  cfiRangeToXPointer,
  collapsedPointToCfi,
  collapsedPointToXPointer,
  xpointerPointToCollapsed,
  xpointerPointToCfi,
  xpointerRangeToCfi,
} from './position-converter.core';
import { parseXPointer } from './xpointer.utils';

export interface XPointerToCfiParams {
  bookFileId: number;
  pos0: string;
  pos1: string | null;
  text: string | null;
}

export interface CfiToXPointerParams {
  bookFileId: number;
  cfi: string;
  text: string | null;
}

export interface XPointerToCfiOutcome extends Record<string, unknown> {
  status: 'exact' | 'repaired' | 'failed';
  cfi?: string;
  chapterIndex?: number;
  reason?: string;
}

export interface CfiToXPointerOutcome extends Record<string, unknown> {
  status: 'exact' | 'repaired' | 'failed';
  pos0?: string;
  pos1?: string;
  chapterIndex?: number;
  reason?: string;
}

export interface FragmentToPositionsOutcome extends Record<string, unknown> {
  status: 'exact' | 'repaired' | 'failed';
  cfi?: string;
  koreaderProgress?: string | null;
  chapterIndex?: number;
  reason?: string;
}

export interface NearestFragmentOutcome extends Record<string, unknown> {
  status: 'exact' | 'repaired' | 'failed';
  fragment?: string;
  chapterIndex?: number;
  reason?: string;
}

// Every section read here is parsed, and a book of pictures has hundreds without a word.
const NEAREST_TEXT_SECTIONS = 5;

@Injectable()
export class PositionConverterService {
  readonly version = CONVERTER_VERSION;

  constructor(private readonly epubDom: EpubDomService) {}

  async xpointerToCfi(params: XPointerToCfiParams): Promise<XPointerToCfiOutcome> {
    const parsed = parseXPointer(params.pos0);
    if (!parsed) return { status: 'failed', reason: 'unparsable_pos0' };
    const chapterIndex = parsed.docFragmentIndex - 1;
    if (chapterIndex < 0) return { status: 'failed', reason: 'invalid_fragment' };

    const doc = await this.epubDom.getChapter(params.bookFileId, chapterIndex);
    if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex };

    const result: ConversionResult = xpointerRangeToCfi(doc, chapterIndex, params.pos0, params.pos1, params.text);
    if (result.status === 'failed') return { status: 'failed', reason: result.reason, chapterIndex };
    return { status: result.status, cfi: result.pos0, chapterIndex };
  }

  /** Converts a single reading-position xpointer (point, not range) to a point CFI. */
  async xpointerPointToCfi(params: { bookFileId: number; pos: string }): Promise<XPointerToCfiOutcome> {
    const parsed = parseXPointer(params.pos);
    if (!parsed) return { status: 'failed', reason: 'unparsable_pos0' };
    const chapterIndex = parsed.docFragmentIndex - 1;
    if (chapterIndex < 0) return { status: 'failed', reason: 'invalid_fragment' };

    const doc = await this.epubDom.getChapter(params.bookFileId, chapterIndex);
    if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex };

    const cfi = xpointerPointToCfi(doc, chapterIndex, params.pos);
    if (!cfi) return { status: 'failed', reason: 'unresolvable_structure', chapterIndex };
    return { status: 'exact', cfi, chapterIndex };
  }

  /**
   * Converts a collapsed point CFI to a single xpointer. Dogears have no highlighted
   * text to repair against, so this is structural only: it resolves or it fails.
   */
  async cfiPointToXpointer(params: { bookFileId: number; cfi: string; sourceBookFileId?: number }): Promise<CfiToXPointerOutcome> {
    const parsed = parseCfi(params.cfi);
    if (!parsed) return { status: 'failed', reason: 'unparsable_cfi' };
    const chapterIndex = chapterIndexFromSpineStep(parsed.spineStep);
    if (chapterIndex == null) return { status: 'failed', reason: 'missing_spine_step' };

    const doc = await this.epubDom.getChapter(params.bookFileId, chapterIndex);
    if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex };

    if (params.sourceBookFileId != null && params.sourceBookFileId !== params.bookFileId) {
      const source = await this.epubDom.getChapter(params.sourceBookFileId, chapterIndex);
      const point = source ? cfiPointToCollapsedCp(source, params.cfi) : null;
      const mapped = source && point != null ? this.mapEquivalentChapterPoint(source, doc, point) : null;
      if (mapped == null) return { status: 'failed', reason: 'chapter_text_mismatch', chapterIndex };
      const pos = collapsedPointToXPointer(doc, chapterIndex, mapped);
      return pos ? { status: 'repaired', pos0: pos, chapterIndex } : { status: 'failed', reason: 'unresolvable_structure', chapterIndex };
    }

    const pos = cfiPointToXPointer(doc, chapterIndex, params.cfi);
    if (!pos) return { status: 'failed', reason: 'unresolvable_structure', chapterIndex };
    return { status: 'exact', pos0: pos, chapterIndex };
  }

  async cfiToXpointer(params: CfiToXPointerParams): Promise<CfiToXPointerOutcome> {
    const parsed = parseCfi(params.cfi);
    if (!parsed) return { status: 'failed', reason: 'unparsable_cfi' };
    const chapterIndex = chapterIndexFromSpineStep(parsed.spineStep);
    if (chapterIndex == null) return { status: 'failed', reason: 'missing_spine_step' };

    const doc = await this.epubDom.getChapter(params.bookFileId, chapterIndex);
    if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex };

    const result: CfiToXPointerResult = cfiRangeToXPointer(doc, chapterIndex, params.cfi, params.text);
    if (result.status === 'failed') return { status: 'failed', reason: result.reason, chapterIndex };
    return { status: result.status, pos0: result.pos0, pos1: result.pos1, chapterIndex };
  }

  /** Orders two CFIs by reading position: negative when `a` comes first, null when either cannot be read. */
  compareCfi(a: string, b: string): number | null {
    return compareCfi(a, b);
  }

  async fragmentToPositions(params: {
    bookFileId: number;
    chapterIndex: number;
    fragment: string;
    sourceBookFileId?: number;
  }): Promise<FragmentToPositionsOutcome> {
    const fragment = params.fragment.replace(/^#/, '').trim();
    if (!fragment) return { status: 'failed', reason: 'missing_fragment' };
    if (params.chapterIndex < 0) return { status: 'failed', reason: 'invalid_chapter_index' };

    const doc = await this.epubDom.getChapter(params.bookFileId, params.chapterIndex);
    if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex: params.chapterIndex };

    let cp: number | null;
    let status: 'exact' | 'repaired' = 'exact';
    if (params.sourceBookFileId != null && params.sourceBookFileId !== params.bookFileId) {
      const sourceDoc = await this.epubDom.getChapter(params.sourceBookFileId, params.chapterIndex);
      const sourceElement = sourceDoc ? findElementById(sourceDoc.root, fragment) : null;
      const sourceRun = sourceElement && sourceDoc ? sourceDoc.index.firstRunWithin(sourceElement) : null;
      if (!sourceDoc || !sourceRun || sourceRun.collapsedLength <= 0) {
        return { status: 'failed', reason: 'source_fragment_not_found', chapterIndex: params.chapterIndex };
      }
      cp = this.mapEquivalentChapterPoint(sourceDoc, doc, sourceRun.collapsedStart);
      if (cp == null) return { status: 'failed', reason: 'chapter_text_mismatch', chapterIndex: params.chapterIndex };
      status = 'repaired';
    } else {
      const element = findElementById(doc.root, fragment);
      const run = element ? doc.index.firstRunWithin(element) : null;
      if (element && (!run || run.collapsedLength <= 0)) {
        return { status: 'failed', reason: 'fragment_has_no_text', chapterIndex: params.chapterIndex };
      }
      cp = run?.collapsedStart ?? null;
    }
    if (cp == null) return { status: 'failed', reason: 'fragment_not_found', chapterIndex: params.chapterIndex };

    const cfi = collapsedPointToCfi(doc, params.chapterIndex, cp);
    if (!cfi) return { status: 'failed', reason: 'cfi_generation_failed', chapterIndex: params.chapterIndex };

    return {
      status,
      cfi,
      koreaderProgress: collapsedPointToXPointer(doc, params.chapterIndex, cp),
      chapterIndex: params.chapterIndex,
    };
  }

  /**
   * The place a percentage of the text stands for, found the way the web reader finds it: the
   * sections weigh what their files do. Within a section the reader goes by the laid out page,
   * which only a screen has, so the share of its characters stands in and the place is near, not exact.
   */
  async percentageToPositions(params: { bookFileId: number; percentage: number }): Promise<FragmentToPositionsOutcome> {
    if (!Number.isFinite(params.percentage) || params.percentage < 0 || params.percentage > 100) {
      return { status: 'failed', reason: 'invalid_percentage' };
    }
    const sizes = await this.epubDom.getSpineSizes(params.bookFileId);
    const section = sizes ? this.sectionAtPercentage(sizes, params.percentage) : null;
    if (!section) return { status: 'failed', reason: 'spine_unavailable' };

    const doc = await this.epubDom.getChapter(params.bookFileId, section.chapterIndex);
    if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex: section.chapterIndex };
    if (doc.index.collapsedCpLength === 0) return this.nearestTextPositions(params.bookFileId, sizes!, section.chapterIndex);

    const { chapterIndex, fraction } = section;

    const last = Math.max(0, doc.index.collapsedCpLength - 1);
    const at = Math.min(Math.floor(fraction * doc.index.collapsedCpLength), last);
    const cp = this.letterAt(doc, chapterIndex, at);
    const cfi = collapsedPointToCfi(doc, chapterIndex, cp);
    if (!cfi) return { status: 'failed', reason: 'cfi_generation_failed', chapterIndex };
    return { status: 'repaired', cfi, koreaderProgress: collapsedPointToXPointer(doc, chapterIndex, cp), chapterIndex };
  }

  async nearestFragmentForPosition(params: {
    bookFileId: number;
    cfi?: string | null;
    xpointer?: string | null;
    candidates: Array<{ chapterIndex: number; fragment: string }>;
    sourceBookFileId?: number;
  }): Promise<NearestFragmentOutcome> {
    const resolved = await this.resolvePositionCp(params.bookFileId, params.cfi ?? null, params.xpointer ?? null);
    if (resolved.status === 'failed') return resolved;

    const candidates = params.candidates.filter((candidate) => candidate.chapterIndex === resolved.chapterIndex);
    if (candidates.length === 0) return { status: 'failed', reason: 'no_candidate_fragments', chapterIndex: resolved.chapterIndex };

    let candidateDoc = resolved.doc;
    let candidateCp = resolved.cp;
    let status: 'exact' | 'repaired' = 'exact';
    if (params.sourceBookFileId != null && params.sourceBookFileId !== params.bookFileId) {
      const sourceDoc = await this.epubDom.getChapter(params.sourceBookFileId, resolved.chapterIndex);
      if (!sourceDoc) return { status: 'failed', reason: 'source_chapter_unavailable', chapterIndex: resolved.chapterIndex };
      const mappedCp = this.mapEquivalentChapterPoint(resolved.doc, sourceDoc, resolved.cp);
      if (mappedCp == null) return { status: 'failed', reason: 'chapter_text_mismatch', chapterIndex: resolved.chapterIndex };
      candidateDoc = sourceDoc;
      candidateCp = mappedCp;
      status = 'repaired';
    }

    let bestBefore: { fragment: string; distance: number } | null = null;
    let bestAfter: { fragment: string; distance: number } | null = null;
    for (const candidate of candidates) {
      const element = findElementById(candidateDoc.root, candidate.fragment);
      if (!element) continue;
      const run = candidateDoc.index.firstRunWithin(element);
      if (!run || run.collapsedLength <= 0) continue;
      const distance = candidateCp - run.collapsedStart;
      if (distance >= 0) {
        if (!bestBefore || distance < bestBefore.distance) bestBefore = { fragment: candidate.fragment, distance };
      } else {
        const afterDistance = Math.abs(distance);
        if (!bestAfter || afterDistance < bestAfter.distance) bestAfter = { fragment: candidate.fragment, distance: afterDistance };
      }
    }

    const best = bestBefore ?? bestAfter;
    if (!best) return { status: 'failed', reason: 'candidate_fragment_not_found', chapterIndex: resolved.chapterIndex };
    return { status, fragment: best.fragment, chapterIndex: resolved.chapterIndex };
  }

  /**
   * The space between two sentences has no pointer, and on a Kobo it is a blank span of its own. The
   * next letter stands in, or the one before where the section ends on a space.
   */
  private letterAt(doc: ChapterDocument, chapterIndex: number, at: number): number {
    const last = doc.index.collapsedCpLength - 1;
    return [at, at + 1, at - 1].find((near) => near >= 0 && near <= last && collapsedPointToXPointer(doc, chapterIndex, near)) ?? at;
  }

  /** A cover or a picture page has no text to point at: the text after it starts there, or the text before it ends there. */
  private async nearestTextPositions(bookFileId: number, sizes: number[], from: number): Promise<FragmentToPositionsOutcome> {
    const after = sizes.map((_, index) => index).filter((index) => index > from && sizes[index]! > 0);
    const before = sizes.map((_, index) => index).filter((index) => index < from && sizes[index]! > 0);
    for (const chapterIndex of [...after.slice(0, NEAREST_TEXT_SECTIONS), ...before.reverse().slice(0, NEAREST_TEXT_SECTIONS)]) {
      const doc = await this.epubDom.getChapter(bookFileId, chapterIndex);
      if (!doc || doc.index.collapsedCpLength === 0) continue;
      const cp = this.letterAt(doc, chapterIndex, chapterIndex > from ? 0 : doc.index.collapsedCpLength - 1);
      const cfi = collapsedPointToCfi(doc, chapterIndex, cp);
      if (cfi) return { status: 'repaired', cfi, koreaderProgress: collapsedPointToXPointer(doc, chapterIndex, cp), chapterIndex };
    }
    return { status: 'failed', reason: 'no_text', chapterIndex: from };
  }

  /** How far into the text a CFI is, as a reader counts it: the reverse of `percentageToPositions`. */
  async cfiToPercentage(params: { bookFileId: number; cfi: string }): Promise<number | null> {
    const parsed = parseCfi(params.cfi);
    const chapterIndex = parsed ? chapterIndexFromSpineStep(parsed.spineStep) : null;
    if (chapterIndex == null) return null;
    const sizes = await this.epubDom.getSpineSizes(params.bookFileId);
    const doc = await this.epubDom.getChapter(params.bookFileId, chapterIndex);
    if (!sizes || !doc || doc.index.collapsedCpLength === 0) return null;
    const cp = cfiPointToCollapsedCp(doc, params.cfi);
    const total = sizes.reduce((sum, size) => sum + size, 0);
    if (cp == null || total <= 0) return null;
    const before = sizes.slice(0, chapterIndex).reduce((sum, size) => sum + size, 0);
    return ((before + (cp / doc.index.collapsedCpLength) * (sizes[chapterIndex] ?? 0)) / total) * 100;
  }

  private sectionAtPercentage(sizes: number[], percentage: number): { chapterIndex: number; fraction: number } | null {
    const total = sizes.reduce((sum, size) => sum + size, 0);
    if (total <= 0) return null;
    const target = (percentage / 100) * total;
    let before = 0;
    for (const [chapterIndex, size] of sizes.entries()) {
      if (size > 0 && target < before + size) return { chapterIndex, fraction: (target - before) / size };
      before += size;
    }
    return { chapterIndex: sizes.findLastIndex((size) => size > 0), fraction: 1 };
  }

  private mapEquivalentChapterPoint(source: ChapterDocument, target: ChapterDocument, sourceCp: number): number | null {
    if (source.index.collapsed !== target.index.collapsed) return null;
    return Math.max(0, Math.min(sourceCp, target.index.collapsedCpLength));
  }

  private async resolvePositionCp(
    bookFileId: number,
    cfi: string | null,
    xpointer: string | null,
  ): Promise<
    { status: 'exact'; chapterIndex: number; cp: number; doc: ChapterDocument } | { status: 'failed'; reason: string; chapterIndex?: number }
  > {
    if (xpointer) {
      const parsed = parseXPointer(xpointer);
      if (!parsed) return { status: 'failed', reason: 'unparsable_xpointer' };
      const chapterIndex = parsed.docFragmentIndex - 1;
      if (chapterIndex < 0) return { status: 'failed', reason: 'invalid_fragment' };
      const doc = await this.epubDom.getChapter(bookFileId, chapterIndex);
      if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex };
      const cp = xpointerPointToCollapsed(doc, xpointer);
      if (cp == null) return { status: 'failed', reason: 'unresolvable_structure', chapterIndex };
      return { status: 'exact', chapterIndex, cp, doc };
    }

    if (cfi) {
      const parsed = parseCfi(cfi);
      if (!parsed) return { status: 'failed', reason: 'unparsable_cfi' };
      const chapterIndex = chapterIndexFromSpineStep(parsed.spineStep);
      if (chapterIndex == null) return { status: 'failed', reason: 'missing_spine_step' };
      const doc = await this.epubDom.getChapter(bookFileId, chapterIndex);
      if (!doc) return { status: 'failed', reason: 'chapter_unavailable', chapterIndex };
      const cp = cfiPointToCollapsedCp(doc, cfi);
      if (cp == null) return { status: 'failed', reason: 'unresolvable_structure', chapterIndex };
      return { status: 'exact', chapterIndex, cp, doc };
    }

    return { status: 'failed', reason: 'missing_position' };
  }
}
