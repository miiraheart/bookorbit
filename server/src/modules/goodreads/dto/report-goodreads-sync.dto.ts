import { IsIn, IsString, MaxLength, MinLength, ValidateIf } from 'class-validator';

export const GOODREADS_SYNC_PHASES = ['run-started', 'source-started', 'run-finished'] as const;
export type GoodreadsSyncPhase = (typeof GOODREADS_SYNC_PHASES)[number];

/** Where the sync job is in a run. `source` names the source it starts reading. */
export class ReportGoodreadsSyncDto {
  @IsIn(GOODREADS_SYNC_PHASES)
  phase!: GoodreadsSyncPhase;

  @ValidateIf((dto: ReportGoodreadsSyncDto) => dto.phase === 'source-started')
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  source?: string;
}
