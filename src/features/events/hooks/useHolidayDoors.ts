// 12 Days of Stockism: each door's state for this player, and opening one.
// The rules (dates, catch-up, rewards) are rules/holidayEvent, the same file
// the server pays from.
import { useEffect, useState } from 'react';
import { useSession } from '../../../context/AppContext';
import { openHolidayDoorFunction } from '../../../api/callables';
import { errorMessage } from '../../../utils/errors';
import {
  doorState,
  doorUnlocksAt,
  holidayDay,
  HOLIDAY_DAYS,
  HOLIDAY_DOORS,
  HOLIDAY_END,
  HOLIDAY_START,
  type DoorState,
} from '../../../rules/holidayEvent';
import type { HolidayDoorResult } from '../../../api/types';

const DAY_MS = 24 * 60 * 60 * 1000;
/** The card shows from here (a teaser before door 1) until a few days after the raffle. */
const SHOW_FROM = HOLIDAY_START - 7 * DAY_MS;
const SHOW_UNTIL = HOLIDAY_END + 5 * DAY_MS;
const TICK_MS = 60 * 1000;

export interface DoorView {
  day: number;
  title: string;
  state: DoorState;
  isToday: boolean;
  /** What the player got, once they open it this session. */
  result: HolidayDoorResult | null;
}

export function useHolidayDoors() {
  const { user, userData, showNotification } = useSession();
  const [now, setNow] = useState(() => Date.now());
  const [opening, setOpening] = useState<number | null>(null);
  const [results, setResults] = useState<Record<number, HolidayDoorResult>>({});

  // Re-check once a minute so a door unlocks at 00:00 UTC without a reload.
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(id);
  }, []);

  const opened = userData?.holiday2026?.opened || {};
  const today = holidayDay(now);
  const doors: DoorView[] = HOLIDAY_DOORS.map((d) => ({
    day: d.day,
    title: d.title,
    state: doorState(d.day, opened, now),
    isToday: d.day === today,
    result: results[d.day] || null,
  }));

  const open = async (day: number): Promise<HolidayDoorResult | null> => {
    if (opening !== null) return null;
    setOpening(day);
    try {
      const res = (await openHolidayDoorFunction({ day })).data;
      setResults((r) => ({ ...r, [day]: res }));
      if (res.pirate) showNotification('success', 'You found a Pirate Token: 1 share of every stock!');
      return res;
    } catch (err) {
      showNotification('error', errorMessage(err));
      return null;
    } finally {
      setOpening(null);
    }
  };

  const nextDay = today < 1 ? 1 : today + 1;
  return {
    visible: !!user && now >= SHOW_FROM && now < SHOW_UNTIL,
    started: today >= 1,
    ended: now >= HOLIDAY_END,
    doors,
    tickets: userData?.holiday2026?.tickets || 0,
    nextUnlock: nextDay <= HOLIDAY_DAYS ? doorUnlocksAt(nextDay) : null,
    now,
    opening,
    open,
  };
}
