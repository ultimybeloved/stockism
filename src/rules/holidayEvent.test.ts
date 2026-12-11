import { describe, it, expect } from 'vitest';
import {
  canOpenDoor,
  doorState,
  doorTickets,
  holidayDay,
  holidaySaleActive,
  holidaySalePrice,
  HOLIDAY_SALE_MS,
  HOLIDAY_DOORS,
  HOLIDAY_END,
  HOLIDAY_START,
} from './holidayEvent';

const DAY = 24 * 60 * 60 * 1000;
const onDay = (d: number, hour = 12) => HOLIDAY_START + (d - 1) * DAY + hour * 60 * 60 * 1000;

describe('12 Days of Stockism calendar', () => {
  it('runs Monday 2026-12-14 to the end of Christmas Day UTC', () => {
    expect(new Date(HOLIDAY_START).toISOString()).toBe('2026-12-14T00:00:00.000Z');
    expect(new Date(HOLIDAY_END).toISOString()).toBe('2026-12-26T00:00:00.000Z');
    expect(HOLIDAY_DOORS.map((d) => d.day)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  it('counts days from 00:00 UTC', () => {
    expect(holidayDay(HOLIDAY_START - 1)).toBe(0);
    expect(holidayDay(HOLIDAY_START)).toBe(1);
    expect(holidayDay(onDay(12, 23))).toBe(12);
    expect(holidayDay(HOLIDAY_END)).toBe(13);
  });

  it('opens today plus the 3 doors before it, never older or future ones', () => {
    const now = onDay(8);
    expect([4, 5, 6, 7, 8, 9].map((d) => doorState(d, {}, now))).toEqual([
      'missed',
      'open',
      'open',
      'open',
      'open',
      'locked',
    ]);
    expect(canOpenDoor(5, {}, now)).toBe(true);
    expect(canOpenDoor(4, {}, now)).toBe(false);
    expect(canOpenDoor(9, {}, now)).toBe(false);
  });

  it('never reopens an opened door', () => {
    expect(doorState(8, { 8: 123 }, onDay(8))).toBe('opened');
    expect(canOpenDoor(8, { 8: 123 }, onDay(8))).toBe(false);
  });

  it('opens nothing before the start or after the end', () => {
    expect(canOpenDoor(1, {}, HOLIDAY_START - 1)).toBe(false);
    expect(doorState(1, {}, HOLIDAY_START - 1)).toBe('locked');
    expect(canOpenDoor(12, {}, HOLIDAY_END)).toBe(false);
    expect(doorState(12, {}, HOLIDAY_END)).toBe('missed');
  });

  it('rejects junk door numbers', () => {
    expect(canOpenDoor(0, {}, onDay(1))).toBe(false);
    expect(canOpenDoor(1.5, {}, onDay(2))).toBe(false);
    expect(canOpenDoor(13, {}, onDay(12))).toBe(false);
  });

  it('pays one base ticket plus any ticket reward', () => {
    expect(doorTickets(HOLIDAY_DOORS[0]!)).toBe(1);
    expect(doorTickets(HOLIDAY_DOORS[4]!)).toBe(4); // day 5: +3
    expect(doorTickets(HOLIDAY_DOORS[11]!)).toBe(6); // day 12: +5
  });

  it('takes 35% off only on Shop Sale Day, and never off never-discounted items', () => {
    // Only for a player who opened door 8, for 24 hours from opening it.
    const openedAt = onDay(9, 15);
    const opened = { 7: onDay(7), 8: openedAt };
    expect(holidaySaleActive({ 7: onDay(7) }, onDay(8))).toBe(false);
    expect(holidaySaleActive(undefined, onDay(8))).toBe(false);
    expect(holidaySaleActive(opened, openedAt)).toBe(true);
    expect(holidaySaleActive(opened, openedAt + HOLIDAY_SALE_MS - 1)).toBe(true);
    expect(holidaySaleActive(opened, openedAt + HOLIDAY_SALE_MS)).toBe(false);
    expect(holidaySalePrice(10_000, opened, openedAt + 1000)).toBe(6_500);
    expect(holidaySalePrice(10_000, {}, openedAt + 1000)).toBe(10_000);
    expect(holidaySalePrice(10_000, opened, openedAt + 1000, true)).toBe(10_000);
    expect(holidaySalePrice(10_000, { 8: 'junk' }, openedAt + 1000)).toBe(10_000);
  });
});
