import { ArrayMaxSize, ArrayMinSize, IsArray, IsInt, Min } from 'class-validator';

import { BOOK_FILE_EXTENSION_PREVIEW_LIMIT, type StartBookFileExtensionRun } from '@bookorbit/types';

export class StartBookFileExtensionRunDto implements StartBookFileExtensionRun {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(BOOK_FILE_EXTENSION_PREVIEW_LIMIT)
  @IsInt({ each: true })
  @Min(1, { each: true })
  fileIds!: number[];
}
