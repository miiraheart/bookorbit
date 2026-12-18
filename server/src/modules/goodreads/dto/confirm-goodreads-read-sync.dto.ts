import { ArrayMaxSize, IsArray, IsInt, IsPositive } from 'class-validator';

/** Her Confirm of the read sync's preview: the copies set to "unread" by hand that she ticked to mark as well. */
export class ConfirmGoodreadsReadSyncDto {
  @IsArray()
  @ArrayMaxSize(5000)
  @IsInt({ each: true })
  @IsPositive({ each: true })
  includeBookIds!: number[];
}
