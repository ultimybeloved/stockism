// The Thursday routine in one strip: prices, last week's bet, next week's bet,
// and sharing the changes. These are nearly everything the panel is used for.
import { useEffect } from 'react';
import { useAdminNav } from '../../utils/adminNav';
import { reviewEdits } from '../../utils/priceTool';
import { Light, Panel } from '../shell/ui';
import { t } from '../shell/terminal';
import type { PredictionDoc } from '../../../../types';
import type { ReviewChanges } from '../../../../utils/marketHours';

interface Props {
  predictions: PredictionDoc[];
  reviewSoFar: ReviewChanges;
  refreshReview: () => Promise<void>;
}

const ChapterDayPanel = ({ predictions, reviewSoFar, refreshReview }: Props) => {
  const nav = useAdminNav();
  useEffect(() => {
    void refreshReview();
    // Once when the screen opens; the price tool refreshes it after each change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const now = Date.now();
  const weekly = predictions.filter((p) => !p.resolved && !p.cancelled && p.type !== 'event');
  const ended = weekly.filter((p) => (p.endsAt || 0) <= now);
  const open = weekly.filter((p) => (p.endsAt || 0) > now);
  const edits = reviewEdits(reviewSoFar).length;

  const steps = [
    {
      title: 'Prices',
      state: edits ? `${edits} set this review` : 'None set this review',
      tone: edits ? 'green' : 'dim',
      action: 'Change prices',
      go: nav.adjustPrices,
    },
    {
      title: 'Ended bets',
      state: ended.length ? `${ended.length} to resolve` : 'None waiting',
      tone: ended.length ? 'amber' : 'green',
      action: 'Pick winners',
      go: () => nav.goTo('predictions'),
    },
    {
      title: 'Next bet',
      state: open.length ? `${open.length} open now` : 'None open',
      tone: open.length ? 'green' : 'amber',
      action: 'Make a bet',
      go: () => nav.goTo('predictions'),
    },
    {
      title: 'Share',
      state: 'Image or Reddit table',
      tone: 'dim',
      action: 'Get the changes card',
      go: () => nav.goTo('weekly'),
    },
    {
      title: 'Tell everyone',
      state: "Every player's bell",
      tone: 'dim',
      action: 'Write a notice',
      go: () => nav.goTo('announce'),
    },
  ] as const;

  return (
    <Panel title="Chapter day" pad={false}>
      <div className="grid grid-cols-5 divide-x divide-[var(--t-line)]">
        {steps.map((s) => (
          <div key={s.title} className="p-3 flex flex-col gap-2">
            <div>
              <div className={t.label}>{s.title}</div>
              <div className="flex items-center gap-2 text-sm mt-1">
                <Light tone={s.tone} /> {s.state}
              </div>
            </div>
            <button type="button" className={`${t.btn} mt-auto`} onClick={s.go}>
              {s.action}
            </button>
          </div>
        ))}
      </div>
    </Panel>
  );
};

export default ChapterDayPanel;
