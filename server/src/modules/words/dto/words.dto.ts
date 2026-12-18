import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, MaxLength, Min, MinLength } from 'class-validator';
import {
  WORD_MAX_LENGTH,
  WORD_NOTE_MAX_LENGTH,
  WORD_SENTENCE_MAX_LENGTH,
  WORD_SESSION_TITLE_MAX,
  WORD_AI_KINDS,
  WORD_STATUSES,
  WORD_TRANSLATIONS_MAX,
  type AnkiSyncedRequest,
  type SaveWordRequest,
  type UpdateWordRequest,
  type WordAiKind,
  type WordAiRequest,
  type WordExportScope,
  type WordLookupRequest,
  type WordStatus,
} from '@bookorbit/types';

export class WordLookupDto implements WordLookupRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(WORD_MAX_LENGTH)
  word!: string;

  @IsString()
  @MaxLength(WORD_SENTENCE_MAX_LENGTH)
  sentence!: string;

  @IsInt()
  @Min(0)
  wordPos!: number;

  @IsOptional()
  @IsBoolean()
  retryNow?: boolean;
}

export class SaveWordDto implements SaveWordRequest {
  @IsString()
  @MinLength(1)
  @MaxLength(WORD_MAX_LENGTH)
  lemma!: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  pos?: string | null;

  @IsArray()
  @ArrayMaxSize(WORD_TRANSLATIONS_MAX)
  @IsString({ each: true })
  @MaxLength(WORD_MAX_LENGTH, { each: true })
  translations!: string[];

  @IsString()
  @MinLength(1)
  @MaxLength(WORD_MAX_LENGTH)
  surface!: string;

  @IsString()
  @MaxLength(WORD_SENTENCE_MAX_LENGTH)
  sentence!: string;

  @IsInt()
  @Min(1)
  bookId!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  bookFileId?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  cfi?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  chapterTitle?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  fragment?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  annotationId?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(WORD_NOTE_MAX_LENGTH)
  definition?: string | null;
}

export class UpdateWordDto implements UpdateWordRequest {
  @IsOptional()
  @IsIn(WORD_STATUSES)
  status?: WordStatus;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(WORD_TRANSLATIONS_MAX)
  @IsString({ each: true })
  @MaxLength(WORD_MAX_LENGTH, { each: true })
  translations?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(WORD_NOTE_MAX_LENGTH)
  notes?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(WORD_NOTE_MAX_LENGTH)
  definition?: string | null;
}

export class WordListQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  bookId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  sessionId?: number;

  @IsOptional()
  @IsIn(WORD_STATUSES)
  status?: WordStatus;

  @IsOptional()
  @IsString()
  @MaxLength(WORD_MAX_LENGTH)
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  pageSize?: number;
}

export class SavedLemmasQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  bookId?: number;
}

export class StartSessionDto {
  @IsOptional()
  @IsString()
  @MaxLength(WORD_SESSION_TITLE_MAX)
  title?: string;
}

export class UpdateSessionDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(WORD_SESSION_TITLE_MAX)
  title?: string;

  @IsOptional()
  @IsBoolean()
  end?: boolean;
}

export class WordAiDto implements WordAiRequest {
  @IsIn(WORD_AI_KINDS)
  kind!: WordAiKind;

  @IsString()
  @MinLength(1)
  @MaxLength(WORD_MAX_LENGTH)
  word!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(WORD_MAX_LENGTH)
  lemma!: string;

  @IsString()
  @MaxLength(WORD_SENTENCE_MAX_LENGTH)
  sentence!: string;
}

export class ClipQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  bookId!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  fileId!: number;

  @IsString()
  @MinLength(1)
  @MaxLength(1000)
  fragment!: string;
}

export class ExportQueryDto {
  @IsIn(['all', 'book', 'session'])
  scope!: WordExportScope;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id?: number;
}

export class ApkgExportQueryDto extends ExportQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  deck?: string;
}

/** Either the words named by `ids`, or one page of a scope. */
export class AnkiNotesQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  ids?: string;

  @IsOptional()
  @IsIn(['all', 'book', 'session'])
  scope?: WordExportScope;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  id?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;
}

export class AnkiSyncedDto implements AnkiSyncedRequest {
  @IsInt()
  @Min(1)
  wordId!: number;

  @IsInt()
  @Min(1)
  noteId!: number;

  @IsString()
  @MinLength(64)
  @MaxLength(64)
  hash!: string;
}
