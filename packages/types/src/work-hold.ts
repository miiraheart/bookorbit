/**
 * A deploy holds new in-process work (read-aloud claims, automated request searches, a person's
 * grab or publish) while it switches the app to a new image, and releases it at the end.
 */
export const WORK_HOLD_STATUSES = ["active", "released", "expired", "cancelled"] as const;
export type WorkHoldStatus = (typeof WORK_HOLD_STATUSES)[number];

/** Answered with 409 to a person whose action would start new work while a hold is on. Carries `until` when known. */
export const WORK_HELD_ERROR_CODE = "WORK_HELD" as const;
