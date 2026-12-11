import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import {
  ICON_VALUE_MAX_LENGTH,
  PLAYLIST_FORMATS,
  PLAYLIST_IMPORT_FORMATS,
  PLAYLIST_KINDS,
  PLAYLIST_LIMIT_PICKS,
  PLAYLIST_MAX_ITEMS,
  PLAYLIST_NAME_MAX_LENGTH,
  PLAYLIST_NOTE_MAX_LENGTH,
  type GroupRule,
  type PlaylistFormat,
  type PlaylistImportFormat,
  type PlaylistKind,
  type PlaylistLimitPick,
  UP_NEXT_FILL_MODES,
  type UpNextFillMode,
} from '@bookorbit/types';
import { SortSpecDto } from '../../smart-scope/dto/create-smart-scope.dto';

export class PlaylistFieldsDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(4000)
  description?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(ICON_VALUE_MAX_LENGTH)
  icon?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(32)
  color?: string | null;

  @IsOptional()
  @IsIn(PLAYLIST_KINDS.filter((kind) => kind !== 'queue'))
  kind?: PlaylistKind;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsObject()
  filter?: GroupRule | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => SortSpecDto)
  sort?: SortSpecDto[];

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  limitCount?: number | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  @Min(1)
  limitMinutes?: number | null;

  @IsOptional()
  @IsIn(PLAYLIST_LIMIT_PICKS)
  limitPick?: PlaylistLimitPick;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsDateString({ strict: true })
  targetDate?: string | null;

  @IsOptional()
  @IsBoolean()
  pinnedHome?: boolean;

  @IsOptional()
  @IsBoolean()
  pinnedSidebar?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  pinOrder?: number;

  @IsOptional()
  @IsBoolean()
  archived?: boolean;
}

export class CreatePlaylistDto extends PlaylistFieldsDto {
  @IsString()
  @MaxLength(PLAYLIST_NAME_MAX_LENGTH)
  name: string;
}

export class UpdatePlaylistDto extends PlaylistFieldsDto {
  @IsOptional()
  @IsString()
  @MaxLength(PLAYLIST_NAME_MAX_LENGTH)
  name?: string;
}

export class PlaylistWantedDto {
  @IsString()
  @MaxLength(1000)
  title: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(1000)
  author?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20)
  isbn?: string | null;
}

export class AddPlaylistBooksDto {
  @IsArray()
  @ArrayMaxSize(PLAYLIST_MAX_ITEMS)
  @IsInt({ each: true })
  bookIds: number[];

  /** Books the library does not have yet, kept as wanted rows at the end. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PlaylistWantedDto)
  wanted?: PlaylistWantedDto[];

  /** 'end', 'start', or a 1-based position; checked by the service. */
  @IsOptional()
  at?: 'end' | 'start' | number;
}

export class RemovePlaylistItemsDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PLAYLIST_MAX_ITEMS)
  @IsInt({ each: true })
  itemIds?: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PLAYLIST_MAX_ITEMS)
  @IsInt({ each: true })
  bookIds?: number[];
}

export class ReorderPlaylistItemsDto {
  @IsArray()
  @ArrayMaxSize(PLAYLIST_MAX_ITEMS)
  @IsInt({ each: true })
  itemIds: number[];
}

export class ReorderPlaylistsDto {
  @IsArray()
  @ArrayMaxSize(1000)
  @IsInt({ each: true })
  ids: number[];
}

export class UpdatePlaylistItemDto {
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(PLAYLIST_NOTE_MAX_LENGTH)
  note?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsDateString({ strict: true })
  dueDate?: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(32)
  label?: string | null;

  @IsOptional()
  @IsIn(PLAYLIST_FORMATS)
  format?: PlaylistFormat;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  requestId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  position?: number;
}

export class MovePlaylistItemsDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(PLAYLIST_MAX_ITEMS)
  @IsInt({ each: true })
  itemIds: number[];

  @IsInt()
  toPlaylistId: number;

  @IsOptional()
  @IsBoolean()
  copy?: boolean;
}

export class PlaylistBulkCreateDto {
  @IsString()
  @MaxLength(PLAYLIST_NAME_MAX_LENGTH)
  name: string;
}

export class PlaylistBulkDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(PLAYLIST_MAX_ITEMS)
  @IsInt({ each: true })
  bookIds: number[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsInt({ each: true })
  playlistIds?: number[];

  @IsOptional()
  @ValidateNested()
  @Type(() => PlaylistBulkCreateDto)
  create?: PlaylistBulkCreateDto;
}

export class PlaylistImportPreviewDto {
  @IsIn(PLAYLIST_IMPORT_FORMATS)
  format: PlaylistImportFormat;

  @IsString()
  @MaxLength(2_000_000)
  content: string;

  @IsOptional()
  @IsString()
  @MaxLength(PLAYLIST_NAME_MAX_LENGTH)
  name?: string;
}

export class PlaylistImportRowDto {
  @IsString()
  @MaxLength(1000)
  title: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(1000)
  author: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(20)
  isbn: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(32)
  label: string | null;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsInt()
  bookId: number | null;

  @IsString()
  @MaxLength(2000)
  sourceKey: string;

  @IsBoolean()
  remember: boolean;
}

export class PlaylistImportConfirmDto {
  @IsString()
  @MaxLength(PLAYLIST_NAME_MAX_LENGTH)
  name: string;

  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsString()
  @MaxLength(4000)
  description?: string | null;

  @IsArray()
  @ArrayMaxSize(PLAYLIST_MAX_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => PlaylistImportRowDto)
  rows: PlaylistImportRowDto[];
}

export class UpNextUndoDto {
  @IsInt()
  bookId: number;
}

export class UpNextFillDto {
  @IsIn(['playlist', 'series'])
  source: 'playlist' | 'series';

  @IsInt()
  id: number;

  @IsIn(UP_NEXT_FILL_MODES)
  mode: UpNextFillMode;
}
