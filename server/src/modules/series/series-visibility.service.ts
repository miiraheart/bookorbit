import { Injectable, NotFoundException } from '@nestjs/common';

import { withoutHiddenLibraries } from '../../common/library-visibility/library-visibility';
import type { RequestUser } from '../../common/types/request-user';
import { LibraryService } from '../library/library.service';
import { SeriesRepository } from './series.repository';

/** Which of a reader's libraries a series page reads from, the one rule every series route applies. */
@Injectable()
export class SeriesVisibilityService {
  constructor(
    private readonly seriesRepo: SeriesRepository,
    private readonly libraryService: LibraryService,
  ) {}

  /**
   * The libraries not hidden from Series, or every library the reader can open when the series lives
   * only in hidden ones (so it still opens from a book's page). Not found when the reader can see no
   * book of it.
   */
  async visibleLibraryIds(user: RequestUser, seriesId: number): Promise<number[]> {
    const accessible = await this.libraryService.findAccessibleLibraryIds(user);
    const contentFilters = user.isSuperuser ? undefined : user.contentFilters;
    const shown = withoutHiddenLibraries(accessible, user, 'series');
    if (shown.length > 0 && shown.length < accessible.length && (await this.seriesRepo.hasVisibleBooks(seriesId, shown, contentFilters))) {
      return shown;
    }
    if (accessible.length > 0 && (await this.seriesRepo.hasVisibleBooks(seriesId, accessible, contentFilters))) return accessible;
    throw new NotFoundException('Series not found');
  }
}
