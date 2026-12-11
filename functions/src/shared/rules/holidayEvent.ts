// GENERATED from src/rules/holidayEvent.ts by `npm run sync:chars`. Do not edit.
// 12 Days of Stockism (2026-12-14 to 2026-12-25). Shared rule module (see
// src/rules/ladder.ts for what that means): the calendar card shows these
// doors and the openHolidayDoor callable pays them, so they live once, here.
//
// One door a day, unlocking at 00:00 UTC. A player can open today's door and
// up to HOLIDAY_CATCH_UP_DAYS doors before it; anything older stays shut, so
// someone arriving on day 8 can still open days 5 to 8 and no further back
// (Darth YG, 2026-12-10). Every door pays at least one raffle ticket and has a
// HOLIDAY_PIRATE_CHANCE shot at a Pirate Token: one share of every stock and
// ETF. The raffle draws when the event ends.

import type { GiveawayTier } from './giveaways';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Door 1 unlocks here: Monday 2026-12-14 00:00 UTC. */
export const HOLIDAY_START = Date.UTC(2026, 11, 14);
export const HOLIDAY_DAYS = 12;
/** The event closes when door 12's day ends: 2026-12-26 00:00 UTC (18:00 Central on Christmas). */
export const HOLIDAY_END = HOLIDAY_START + HOLIDAY_DAYS * DAY_MS;
/** How many missed doors before today can still be opened. */
export const HOLIDAY_CATCH_UP_DAYS = 3;
/** Chance that opening a door also finds a Pirate Token. */
export const HOLIDAY_PIRATE_CHANCE = 0.01;
/** Raffle tickets every door pays on top of its own reward. */
export const HOLIDAY_BASE_TICKETS = 1;
/** The raffle draws when the event closes, so door 12's tickets count. */
export const HOLIDAY_RAFFLE_AT = HOLIDAY_END;

/**
 * Shop Sale Day: opening door 8 takes this much off everything in the shop for
 * that player, for 24 hours from the moment they open it (so a door opened on
 * catch-up still gets its full day). Players who haven't opened it pay full price.
 */
export const HOLIDAY_SALE_DISCOUNT = 0.35;
export const HOLIDAY_SALE_DAY = 8;
export const HOLIDAY_SALE_MS = 24 * 60 * 60 * 1000;

// Seasonal art. A door whose pin collection or cosmetic doesn't exist yet pays
// HOLIDAY_ART_FALLBACK_CREDIT instead, so the art can land mid-event.
export const HOLIDAY_PIN_COLLECTION = 'christmas_2026';
export const HOLIDAY_COSMETIC_ID = 'backdrop_christmas_2026';
export const HOLIDAY_ART_FALLBACK_CREDIT = 10_000;

export type DoorReward =
  | { kind: 'cash'; amount: number }
  | { kind: 'credit'; amount: number }
  | { kind: 'ladderChips'; amount: number }
  | { kind: 'tickets'; amount: number }
  | { kind: 'drop'; jackpot: boolean }
  | { kind: 'pin'; collection: string }
  | { kind: 'cosmetic'; cosmeticId: string }
  | { kind: 'sale' };

export interface HolidayDoor {
  day: number;
  title: string;
  rewards: DoorReward[];
}

export const HOLIDAY_DOORS: HolidayDoor[] = [
  { day: 1, title: '$5,000 cash', rewards: [{ kind: 'cash', amount: 5_000 }] },
  { day: 2, title: 'Bonus daily drop', rewards: [{ kind: 'drop', jackpot: false }] },
  { day: 3, title: '$25,000 shop credit', rewards: [{ kind: 'credit', amount: 25_000 }] },
  { day: 4, title: '$2,500 ladder chips', rewards: [{ kind: 'ladderChips', amount: 2_500 }] },
  { day: 5, title: '3 raffle tickets', rewards: [{ kind: 'tickets', amount: 3 }] },
  {
    day: 6,
    title: 'A Christmas pin',
    rewards: [{ kind: 'pin', collection: HOLIDAY_PIN_COLLECTION }],
  },
  { day: 7, title: '$10,000 cash', rewards: [{ kind: 'cash', amount: 10_000 }] },
  {
    day: 8,
    title: 'Shop Sale Day',
    rewards: [{ kind: 'sale' }, { kind: 'credit', amount: 10_000 }],
  },
  { day: 9, title: 'Jackpot drop', rewards: [{ kind: 'drop', jackpot: true }] },
  { day: 10, title: '5 raffle tickets', rewards: [{ kind: 'tickets', amount: 5 }] },
  {
    day: 11,
    title: 'A Christmas cosmetic',
    rewards: [{ kind: 'cosmetic', cosmeticId: HOLIDAY_COSMETIC_ID }],
  },
  {
    day: 12,
    title: '$25,000 cash',
    rewards: [
      { kind: 'cash', amount: 25_000 },
      { kind: 'tickets', amount: 5 },
    ],
  },
];

/** The door's day number for a time: 1 to 12 during the event, 0 before, 13+ after. */
export const holidayDay = (now: number = Date.now()): number =>
  now < HOLIDAY_START ? 0 : Math.floor((now - HOLIDAY_START) / DAY_MS) + 1;

export const holidayActive = (now: number = Date.now()) => now >= HOLIDAY_START && now < HOLIDAY_END;

/** When a door unlocks. */
export const doorUnlocksAt = (day: number) => HOLIDAY_START + (day - 1) * DAY_MS;

/** A door's state for one player at one time. */
export type DoorState = 'opened' | 'open' | 'locked' | 'missed';

export const doorState = (day: number, opened: Record<string, unknown> | null | undefined, now = Date.now()) => {
  if (opened?.[day]) return 'opened';
  const today = holidayDay(now);
  if (!holidayActive(now)) return today < 1 ? 'locked' : 'missed';
  if (day > today) return 'locked';
  return day >= today - HOLIDAY_CATCH_UP_DAYS ? 'open' : 'missed';
};

/** Whether this door can be opened right now by a player who has opened `opened`. */
export const canOpenDoor = (day: number, opened: Record<string, unknown> | null | undefined, now = Date.now()) =>
  Number.isInteger(day) && day >= 1 && day <= HOLIDAY_DAYS && doorState(day, opened, now) === 'open';

/** Raffle tickets a door pays in all: the base ticket plus any ticket reward. */
export const doorTickets = (door: HolidayDoor) =>
  HOLIDAY_BASE_TICKETS + door.rewards.reduce((s, r) => s + (r.kind === 'tickets' ? r.amount : 0), 0);

/** When this player's sale ends: 24 hours after they opened door 8, or null if they haven't. */
export const holidaySaleEndsAt = (opened: Record<string, unknown> | null | undefined) => {
  const at = opened?.[HOLIDAY_SALE_DAY];
  return typeof at === 'number' && Number.isFinite(at) ? at + HOLIDAY_SALE_MS : null;
};

/** Whether this player's shop sale is running at this time. */
export const holidaySaleActive = (opened: Record<string, unknown> | null | undefined, now: number = Date.now()) => {
  const end = holidaySaleEndsAt(opened);
  return end !== null && now < end;
};

/**
 * A shop price with this player's holiday sale taken off, if it's running.
 * Items the shop never discounts (`neverDiscounted`) keep their price. Whole dollars.
 */
export const holidaySalePrice = (
  price: number,
  opened: Record<string, unknown> | null | undefined,
  now: number = Date.now(),
  neverDiscounted = false,
) => (holidaySaleActive(opened, now) && !neverDiscounted ? Math.round(price * (1 - HOLIDAY_SALE_DISCOUNT)) : price);

// The raffle: the Thanksgiving shape, scaled up, plus a Pirate Token and the
// one-of-one cosmetic. Draw 1 first, nobody wins twice within a draw.
export const HOLIDAY_RAFFLE_COSMETIC_ID = 'frame_christmas_2026_one';
export const HOLIDAY_RAFFLE_TIERS: GiveawayTier[] = [
  { prize: { kind: 'pirate' }, winners: 1, draw: 1 },
  { prize: { kind: 'cosmetic', cosmeticId: HOLIDAY_RAFFLE_COSMETIC_ID }, winners: 1, draw: 1 },
  { prize: { kind: 'credit', amount: 150_000 }, winners: 2, draw: 1 },
  { prize: { kind: 'credit', amount: 100_000 }, winners: 3, draw: 1 },
  { prize: { kind: 'credit', amount: 50_000 }, winners: 5, draw: 1 },
  { prize: { kind: 'cash', amount: 75_000 }, winners: 2, draw: 2, skipTop: 10 },
  { prize: { kind: 'cash', amount: 25_000 }, winners: 3, draw: 2 },
];
