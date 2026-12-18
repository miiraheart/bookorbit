import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { OutsideBookQueryDto } from './dto/outside-book-query.dto';
import { RecommendationService } from './recommendation.service';

@Controller('books')
export class RecommendationController {
  constructor(private readonly recommendationService: RecommendationService) {}

  @Get(':id/recommendations')
  getRecommendations(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.recommendationService.getRecommendations(id, user);
  }

  @Get(':id/series-books')
  getSeriesBooks(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.recommendationService.getSeriesBooks(id, user);
  }

  @Get(':id/author-books')
  getAuthorBooks(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: RequestUser) {
    return this.recommendationService.getAuthorBooks(id, user);
  }
}

/** Library books like a book that is not in the library, for the Goodreads detail and the Discover sheet. */
@Controller('similar-books')
export class OutsideRecommendationController {
  constructor(private readonly recommendationService: RecommendationService) {}

  @Get()
  getSimilar(@Query() query: OutsideBookQueryDto, @CurrentUser() user: RequestUser) {
    return this.recommendationService.getSimilarToOutside(query, user);
  }
}
