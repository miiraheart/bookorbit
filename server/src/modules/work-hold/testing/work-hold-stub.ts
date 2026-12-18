import { WorkHeldException } from '../work-held.exception';

/** A stand-in for `WorkHoldService` that answers from a flag the test flips. */
export function workHoldStub(held = false) {
  const stub = {
    held,
    refuseWhileHeld: (): void => {
      if (stub.held) throw new WorkHeldException(null);
    },
  };
  return stub;
}
