import { DISCORD_INVITE_URL } from '../../../constants/links';
import { themeClasses } from '../../../utils/theme';
import { formatTimeRemaining, formatUTCDateTime } from '../../../utils/formatters';
import { HOLIDAY_CATCH_UP_DAYS, HOLIDAY_RAFFLE_AT } from '../../../rules/holidayEvent';
import { useHolidayDoors } from '../hooks/useHolidayDoors';
import HolidayDoor from './HolidayDoor';

// 12 Days of Stockism on the home page: a cardboard advent calendar. Shows a
// week early as a teaser, runs 2026-12-14 to 12-25, and stays a few days
// after so players can see their doors once the raffle has drawn.
export default function HolidayCalendar() {
  const h = useHolidayDoors();
  if (!h.visible) return null;
  const { cardClass, textClass, mutedClass } = themeClasses;

  const status = !h.started
    ? `Door 1 opens ${formatUTCDateTime(h.nextUnlock!)}, in ${formatTimeRemaining(h.nextUnlock! - h.now)}.`
    : h.ended
      ? 'The calendar is closed and the raffle has been drawn.'
      : h.nextUnlock
        ? `Next door in ${formatTimeRemaining(h.nextUnlock - h.now)}.`
        : 'Last door. The raffle draws when today ends (00:00 UTC).';

  return (
    <section aria-labelledby="holiday-title" className={`${cardClass} border rounded-sm p-3 sm:p-4 mb-4`}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-3">
        <h2 id="holiday-title" className={`text-base font-bold ${textClass}`}>
          12 Days of Stockism
        </h2>
        <p className="text-sm">
          <span className={`font-semibold ${textClass}`}>{h.tickets}</span>{' '}
          <span className={mutedClass}>raffle {h.tickets === 1 ? 'ticket' : 'tickets'}</span>
        </p>
      </div>
      <div className="grid grid-cols-4 md:grid-cols-6 lg:grid-cols-12 gap-2 sm:gap-3 lg:gap-2">
        {h.doors.map((d) => (
          <HolidayDoor key={d.day} door={d} busy={h.opening !== null} onOpen={h.open} />
        ))}
      </div>
      <p className={`text-xs mt-3 ${mutedClass}`}>
        {status}{' '}
        {!h.ended &&
          `Open today's door and up to ${HOLIDAY_CATCH_UP_DAYS} you missed. Every door is a raffle ticket, drawn ${formatUTCDateTime(HOLIDAY_RAFFLE_AT)}. `}
        {h.ended ? 'The winners are listed in our' : 'Winners are revealed in our'}{' '}
        <a
          href={DISCORD_INVITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-semibold text-orange-500 hover:underline"
        >
          Discord
        </a>
        .
      </p>
    </section>
  );
}
