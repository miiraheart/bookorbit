/** The sync job's run under way as stored in the snapshot, or null when the stored value is not one. */
export function parseGoodreadsRun(value: unknown): { startedAt: string; beatAt: string } | null {
  const run = value as { startedAt?: unknown; beatAt?: unknown } | null | undefined;
  return typeof run?.startedAt === 'string' && typeof run.beatAt === 'string' ? { startedAt: run.startedAt, beatAt: run.beatAt } : null;
}
