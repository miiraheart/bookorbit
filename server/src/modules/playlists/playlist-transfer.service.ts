import { Injectable } from '@nestjs/common';

import type { PlaylistDetail, PlaylistExportFormat, PlaylistImportPreview, PlaylistImportRow } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import type { PlaylistImportConfirmDto, PlaylistImportPreviewDto } from './dto/playlist.dto';
import { PlaylistMatchRepository } from './playlist-match.repository';
import { cblListName, normalizeIsbn, normalizeText, parseImport, renderExport, sourceKeyOf } from './playlist-transfer-format';
import { PlaylistViewService } from './playlist-view.service';
import { PlaylistsRepository } from './playlists.repository';
import { PlaylistsService } from './playlists.service';

/** Import with a match step (remembered fixes first, then ISBN, then title) and export in four formats. */
@Injectable()
export class PlaylistTransferService {
  constructor(
    private readonly repo: PlaylistsRepository,
    private readonly matches: PlaylistMatchRepository,
    private readonly views: PlaylistViewService,
    private readonly playlists: PlaylistsService,
  ) {}

  async preview(dto: PlaylistImportPreviewDto, user: RequestUser): Promise<PlaylistImportPreview> {
    const parsed = parseImport(dto.format, dto.content);
    const keys = parsed.map(sourceKeyOf);
    const remaps = await this.repo.findRemaps(user.id, [...new Set(keys)]);
    const byIsbn = await this.matches.byIsbn([
      ...new Set(parsed.map((row) => normalizeIsbn(row.isbn)).filter((isbn): isbn is string => isbn !== null)),
    ]);
    const proposed = new Set<number>([...remaps.values(), ...byIsbn.values()]);

    const rows: PlaylistImportRow[] = [];
    for (const [index, row] of parsed.entries()) {
      const sourceKey = keys[index]!;
      const remembered = remaps.get(sourceKey);
      const isbnHit = row.isbn ? byIsbn.get(normalizeIsbn(row.isbn)!) : undefined;
      const candidates = remembered || isbnHit ? [] : await this.matches.byTitle(row.title);
      candidates.forEach((candidate) => proposed.add(candidate.bookId));
      const confident = candidates.find((candidate) => this.sameBook(row.title, row.author, candidate.title, candidate.authors));
      rows.push({
        index,
        title: row.title,
        author: row.author,
        isbn: row.isbn,
        label: row.label,
        sourceKey,
        status: remembered ? 'remembered' : isbnHit || confident ? 'matched' : 'unmatched',
        bookId: remembered ?? isbnHit ?? confident?.bookId ?? null,
        candidates,
      });
    }

    const visible = new Set(await this.views.visibleIds(user, [...proposed]));
    const chosen = await this.matches.describe(rows.map((row) => row.bookId).filter((id): id is number => id !== null && visible.has(id)));
    for (const row of rows) {
      row.candidates = row.candidates.filter((candidate) => visible.has(candidate.bookId));
      if (row.bookId !== null && !visible.has(row.bookId)) {
        row.bookId = null;
        row.status = 'unmatched';
      }
      const picked = row.bookId !== null ? chosen.get(row.bookId) : undefined;
      if (picked && !row.candidates.some((candidate) => candidate.bookId === picked.bookId)) row.candidates.unshift(picked);
    }
    const name = dto.name?.trim() || (dto.format === 'cbl' ? cblListName(dto.content) : null) || 'Imported list';
    return { name, rows };
  }

  async confirm(dto: PlaylistImportConfirmDto, user: RequestUser): Promise<PlaylistDetail> {
    const chosen = dto.rows.map((row) => row.bookId).filter((id): id is number => id !== null);
    const visible = new Set(await this.views.visibleIds(user, chosen));
    const rows = dto.rows.map((row) => ({ ...row, bookId: row.bookId !== null && visible.has(row.bookId) ? row.bookId : null }));
    const created = await this.playlists.create({ name: dto.name, description: dto.description ?? null }, user);
    await this.repo.insertWanted(
      created.id,
      rows.map((row) => ({ title: row.title, author: row.author, isbn: normalizeIsbn(row.isbn), label: row.label, bookId: row.bookId })),
    );
    await this.repo.saveRemaps(
      user.id,
      rows.filter((row) => row.remember && row.bookId !== null).map((row) => ({ sourceKey: row.sourceKey, bookId: row.bookId! })),
    );
    return this.playlists.findOne(created.id, user);
  }

  async export(id: number, format: PlaylistExportFormat, user: RequestUser) {
    const playlist = await this.playlists.ownedOrThrow(id, user);
    const items = await this.views.items(user, playlist);
    const rendered = renderExport(format, playlist.name, items);
    const safeName = playlist.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'playlist';
    return { ...rendered, filename: `${safeName}.${rendered.extension}` };
  }

  /** Same normalised title, and the author matches when the row names one. */
  private sameBook(title: string, author: string | null, candidateTitle: string | null, candidateAuthors: string[]): boolean {
    if (normalizeText(title) !== normalizeText(candidateTitle)) return false;
    if (!author) return true;
    const wanted = normalizeText(author);
    return candidateAuthors.some((name) => {
      const have = normalizeText(name);
      return have === wanted || have.split(' ').reverse().join(' ') === wanted || wanted.includes(have) || have.includes(wanted);
    });
  }
}
