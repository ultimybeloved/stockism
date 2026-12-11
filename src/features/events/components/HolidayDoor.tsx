import { useState } from 'react';
import type { DoorView } from '../hooks/useHolidayDoors';
import type { HolidayDoorResult } from '../../../api/types';

// How long the door stays pressed in before it peels: long enough to read as
// a deliberate push, short enough not to feel like lag.
const PRESS_HOLD_MS = 260;

const wait = (ms: number) => new Promise((r) => window.setTimeout(r, ms));

/** The reward in a few words for the inside of the door. */
const insideText = (door: DoorView) => {
  const paid = door.result?.paid.filter((p) => p.kind !== 'sale') || [];
  if (!paid.length) return door.title;
  return paid
    .map((p) => (p.picks ? `${p.label}: ${p.picks.map((x) => `${x.shares} ${x.ticker}`).join(', ')}` : p.label))
    .join(' + ');
};

interface Props {
  door: DoorView;
  busy: boolean;
  onOpen: (day: number) => Promise<HolidayDoorResult | null>;
}

export default function HolidayDoor({ door, busy, onOpen }: Props) {
  const [phase, setPhase] = useState<'idle' | 'pressing' | 'peeled'>('idle');
  const peeled = door.state === 'opened' || phase === 'peeled';
  const canOpen = door.state === 'open' && phase === 'idle' && !busy;

  const press = async () => {
    if (!canOpen) return;
    setPhase('pressing');
    // The press holds at least PRESS_HOLD_MS, and until the server says yes.
    const [res] = await Promise.all([onOpen(door.day), wait(PRESS_HOLD_MS)]);
    setPhase(res ? 'peeled' : 'idle');
  };

  const label =
    door.state === 'opened'
      ? `Day ${door.day}, opened: ${insideText(door)}`
      : door.state === 'open'
        ? `Open day ${door.day}`
        : door.state === 'missed'
          ? `Day ${door.day}, missed`
          : `Day ${door.day}, not open yet`;

  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={!canOpen}
      data-state={peeled ? 'opened' : door.state}
      onClick={press}
      className={`hd-door w-full ${phase === 'pressing' ? 'is-pressing' : ''} ${peeled ? 'is-peeled' : ''} ${
        door.result?.pirate ? 'is-pirate' : ''
      }`}
    >
      <span className="hd-inside" aria-hidden={!peeled}>
        {peeled && (
          <>
            <small>Day {door.day}</small>
            <span>{insideText(door)}</span>
            {door.result && (
              <small>
                +{door.result.tickets} raffle {door.result.tickets === 1 ? 'ticket' : 'tickets'}
              </small>
            )}
          </>
        )}
      </span>
      <span className="hd-flap hd-flap-l" aria-hidden="true">
        <span className="hd-num">{door.day}</span>
      </span>
      <span className="hd-flap hd-flap-r" aria-hidden="true">
        <span className="hd-num">{door.day}</span>
        {door.isToday && !peeled && <span className="hd-ribbon">Today</span>}
      </span>
    </button>
  );
}
