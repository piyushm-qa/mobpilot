/**
 * The one source of "now" for time-based rules (token expiry, cooldowns, lockouts, trials).
 * Tests move it forward instead of waiting; production code never sets the offset.
 */
let offsetMs = 0;

export const clock = {
  now: (): Date => new Date(Date.now() + offsetMs),
  /** Tests only. */
  advance: (ms: number) => {
    offsetMs += ms;
  },
  /** Tests only. */
  reset: () => {
    offsetMs = 0;
  },
};
