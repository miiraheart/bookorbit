import { Injectable } from '@nestjs/common';

import type { PlaylistExportFormat } from '@bookorbit/types';
import type { RequestUser } from '../../common/types/request-user';
import { renderExport } from './playlist-transfer-format';
import { PlaylistViewService } from './playlist-view.service';
import { PlaylistsService } from './playlists.service';

/** Export in four formats. */
@Injectable()
export class PlaylistTransferService {
  constructor(
    private readonly views: PlaylistViewService,
    private readonly playlists: PlaylistsService,
  ) {}

  async export(id: number, format: PlaylistExportFormat, user: RequestUser) {
    const playlist = await this.playlists.ownedOrThrow(id, user);
    const items = await this.views.items(user, playlist);
    const rendered = renderExport(format, playlist.name, items);
    const safeName = playlist.name.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'playlist';
    return { ...rendered, filename: `${safeName}.${rendered.extension}` };
  }
}
