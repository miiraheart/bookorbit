import { HardcoverPace } from '../provider-pace/hardcover-pace';

/**
 * The shared Hardcover pace with its waits skipped, for tests of the clients that use it: its own clock moves on by
 * each wait instead, so the pace sees the time pass and nothing really waits.
 */
export function testHardcoverPace(): HardcoverPace {
  const pace = new HardcoverPace();
  let clock = Date.now();
  pace.now = () => clock;
  pace.sleep = (ms: number) => {
    clock += ms;
    return Promise.resolve();
  };
  return pace;
}
