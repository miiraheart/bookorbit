import ms, { type StringValue } from 'ms';

/**
 * A positive `ms` duration such as `30d` or `720h`, in milliseconds; null when it is not one.
 * A bare number is refused: `ms` reads `30` as 30 milliseconds, which would end every session at once.
 */
export function parsePositiveDuration(value: string | undefined): number | null {
  const trimmed = value?.trim();
  if (!trimmed || !/[a-z]$/i.test(trimmed)) return null;
  const parsed: unknown = ms(trimmed as StringValue);
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}
