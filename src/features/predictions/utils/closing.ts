import { HALT_END_MINUTE, HALT_START_MINUTE } from '../../../utils/marketHours';

const MINUTE = 60 * 1000;
const DAY = 24 * 60 * MINUTE;
const THURSDAY = 4;

// When betting on a weekly question really stops. The Thursday halt ends it
// (placeBet refuses from the first minute), so a question saved with an end time
// inside the halt closes when the halt begins. Until 2026-12-30 every question
// was saved with 13:55 UTC, and the page promised 55 minutes that weren't there.
export const bettingClosesAt = (endsAt: number | null | undefined): number => {
  if (!endsAt) return 0;
  if (new Date(endsAt).getUTCDay() !== THURSDAY) return endsAt;
  const midnight = Math.floor(endsAt / DAY) * DAY;
  const haltStart = midnight + HALT_START_MINUTE * MINUTE;
  const haltEnd = midnight + HALT_END_MINUTE * MINUTE;
  return endsAt > haltStart && endsAt <= haltEnd ? haltStart : endsAt;
};
