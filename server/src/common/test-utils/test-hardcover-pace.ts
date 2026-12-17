import { HardcoverPace } from '../provider-pace/hardcover-pace';

/** The shared Hardcover pace with its waits skipped, for tests of the clients that use it. */
export function testHardcoverPace(): HardcoverPace {
  const pace = new HardcoverPace();
  pace.sleep = () => Promise.resolve();
  return pace;
}
