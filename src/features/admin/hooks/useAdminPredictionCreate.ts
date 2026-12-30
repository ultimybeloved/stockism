import { useState } from 'react';
import { logPanelAction } from '../utils/panelLog';
import { doc, updateDoc, arrayUnion } from 'firebase/firestore';
import { db } from '../../../firebase';
import { broadcastNotificationFunction } from '../../../api/callables';
import { EVENT_AMM_LIQUIDITY, MS_PER_HOUR, WEEKLY_PREDICTION_SEED_MAX } from '../../../constants/economy';
import { lmsrSeedQ } from '../../../utils/calculations';
import { HALT_START_MINUTE } from '../../../utils/marketHours';
import type { AdminHookDeps } from '../utils/adminShared';
import type { PredictionDoc } from '../../../types';
import { resolveOpeningOdds } from '../utils/openingOdds';

// Predictions tab: the create-new-prediction form (weekly cash + event AMM).
export function useAdminPredictionCreate({
  showMessage,
  setLoading,
  predictions,
}: Pick<AdminHookDeps, 'showMessage' | 'setLoading'> & { predictions: PredictionDoc[] }) {
  // Create prediction form state
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState(['Yes', 'No', '', '', '', '']);
  const [daysUntilEnd, setDaysUntilEnd] = useState(7);
  const [mayExtend, setMayExtend] = useState(false);
  const [weeklySeed, setWeeklySeed] = useState(''); // house seed total, split evenly; blank = none
  // The chapter a weekly prediction is about; the predictions page shows it big.
  // Suggested from the last one made: the same chapter while its betting is
  // open, the next one after.
  const [chapterInput, setChapter] = useState<number | '' | null>(null);
  const latest = predictions
    .filter((p) => p.type !== 'event' && Number(p.chapter) > 0)
    .sort((a, b) => Number(b.chapter) - Number(a.chapter))[0];
  const suggestedChapter = latest
    ? Number(latest.chapter) + ((latest.endsAt ?? 0) < Date.now() ? 1 : 0)
    : ('' as const);
  const chapter = chapterInput ?? suggestedChapter;

  // Betting ends on the target day at the time the Thursday halt begins (13:00
  // UTC, an hour before the chapter); the server refuses bets from then on.
  const getEndTime = (days: number) => {
    const now = new Date();
    const target = new Date(now);
    target.setDate(target.getDate() + days);
    target.setUTCHours(0, HALT_START_MINUTE, 0, 0);
    return target.getTime();
  };

  const endDate = new Date(getEndTime(daysUntilEnd));

  const [predictionType, setPredictionType] = useState('weekly'); // 'weekly' (cash) | 'event' (long-term AMM)
  // '' while the admin has cleared the box mid-edit.
  const [seedLiquidity, setSeedLiquidity] = useState<number | ''>(EVENT_AMM_LIQUIDITY);
  const [openDelayHours, setOpenDelayHours] = useState(0); // announce-before-open delay; 0 = open immediately
  const [openingOdds, setOpeningOdds] = useState(['', '', '', '', '', '']); // % per option slot; all blank = even odds

  // Announce a new prediction/market through every user's notification bell.
  // Fail-soft: the prediction is already created, a failed announcement only warns.
  const announcePrediction = async (title: string, message: string, predictionId: string) => {
    try {
      await broadcastNotificationFunction({ title, message, predictionId });
    } catch (err) {
      console.error('Prediction announcement failed:', err);
      showMessage('error', 'Prediction created, but the notification broadcast failed.');
    }
  };

  // Create new prediction
  const handleCreatePrediction = async () => {
    if (!question.trim()) {
      showMessage('error', 'Please enter a question');
      return;
    }

    const validOptions = options.filter((o) => o.trim());
    if (validOptions.length < 2) {
      showMessage('error', 'Please enter at least 2 options');
      return;
    }
    if (new Set(validOptions.map((o) => o.trim().toLowerCase())).size < validOptions.length) {
      showMessage('error', 'Two of the options are the same');
      return;
    }

    const seedTotal = predictionType === 'weekly' ? Number(weeklySeed) || 0 : 0;
    if (seedTotal < 0 || seedTotal > WEEKLY_PREDICTION_SEED_MAX) {
      showMessage('error', `Seed must be between $0 and $${WEEKLY_PREDICTION_SEED_MAX.toLocaleString()}.`);
      return;
    }

    // Event markets: turn admin-entered opening odds into AMM seed quantities.
    let seedQ: number[] | null = null;
    if (predictionType === 'event') {
      const pairs = options
        .map((o, i) => ({ name: o.trim(), pct: String(openingOdds[i] ?? '').trim() }))
        .filter((p) => p.name);
      const { pcts, error } = resolveOpeningOdds(pairs);
      if (error) {
        showMessage('error', error);
        return;
      }
      if (pcts) seedQ = lmsrSeedQ(pcts, Number(seedLiquidity) || EVENT_AMM_LIQUIDITY);
    }

    setLoading(true);
    try {
      const predictionsRef = doc(db, 'predictions', 'current');
      // New entries are appended with arrayUnion rather than by rewriting the
      // list read a moment ago, which erased any bet or trade landing in between.

      if (predictionType === 'event') {
        const cleanOptions = validOptions.map((o) => o.trim());
        const b = Number(seedLiquidity) || EVENT_AMM_LIQUIDITY;
        const delay = Number(openDelayHours) || 0;
        const opensAt = delay > 0 ? Date.now() + Math.round(delay * MS_PER_HOUR) : null;
        const q0 = seedQ || cleanOptions.map(() => 0);
        const eventMarket = {
          id: `evt_${Date.now()}`,
          type: 'event',
          question: question.trim(),
          outcomes: cleanOptions,
          options: cleanOptions, // mirror so the admin list/resolve UI works unchanged
          q: q0,
          seedQ: q0, // starting point; settlement measures the AMM's net take from here
          b,
          seededLiquidity: b,
          volume: 0,
          createdAt: Date.now(),
          resolved: false,
          outcome: null,
          settled: false,
          ...(opensAt && { opensAt }), // announced-but-locked until this time
        };
        await updateDoc(predictionsRef, { list: arrayUnion(eventMarket) });
        await logPanelAction({ action: 'create_event_market', after: eventMarket });
        showMessage(
          'success',
          opensAt
            ? `Created long-term market: "${question.trim()}" — opens ${new Date(opensAt).toLocaleString()}`
            : `Created long-term market: "${question.trim()}"`,
        );
        await announcePrediction(
          'New long-term market!',
          opensAt
            ? `"${question.trim()}" opens ${new Date(opensAt).toLocaleString()}. Buy outcome shares on the Predictions page.`
            : `"${question.trim()}" is live now. Buy outcome shares on the Predictions page.`,
          eventMarket.id,
        );
        setQuestion('');
        setOptions(['Yes', 'No', '', '', '', '']);
        setOpenDelayHours(0);
        setOpeningOdds(['', '', '', '', '', '']);
        setLoading(false);
        return;
      }

      // Generate unique ID using timestamp
      const newId = `pred_${Date.now()}`;

      // Create pools object. Any house seed goes straight into the pools, so odds,
      // previews and payouts all treat it as one more bettor with no extra code.
      const seedPerOption = seedTotal > 0 ? seedTotal / validOptions.length : 0;
      const pools: Record<string, number> = {};
      validOptions.forEach((opt) => {
        pools[opt.trim()] = seedPerOption;
      });

      const newPrediction = {
        id: newId,
        question: question.trim(),
        options: validOptions.map((o) => o.trim()),
        pools,
        endsAt: getEndTime(daysUntilEnd),
        resolved: false,
        outcome: null,
        payoutsProcessed: false,
        createdAt: Date.now(),
        ...(Number(chapter) > 0 && { chapter: Number(chapter) }),
        ...(mayExtend && { mayExtend: true }),
        ...(seedTotal > 0 && { seedTotal, seedPerOption }),
      };

      await updateDoc(predictionsRef, { list: arrayUnion(newPrediction) });
      await logPanelAction({ action: 'create_prediction', after: newPrediction });

      showMessage('success', `Created prediction: "${question.trim()}"`);
      await announcePrediction(
        'New weekly prediction!',
        `"${question.trim()}" is live. Place your bet on the Predictions page.`,
        newId,
      );
      setQuestion('');
      setOptions(['Yes', 'No', '', '', '', '']);
      setDaysUntilEnd(7);
      setMayExtend(false);
      setWeeklySeed('');
    } catch (err) {
      console.error(err);
      showMessage('error', 'Failed to create prediction');
    }
    setLoading(false);
  };

  return {
    question,
    setQuestion,
    options,
    setOptions,
    daysUntilEnd,
    setDaysUntilEnd,
    mayExtend,
    setMayExtend,
    weeklySeed,
    setWeeklySeed,
    chapter,
    setChapter,
    endDate,
    getEndTime,
    handleCreatePrediction,
    predictionType,
    setPredictionType,
    seedLiquidity,
    setSeedLiquidity,
    openDelayHours,
    setOpenDelayHours,
    openingOdds,
    setOpeningOdds,
  };
}
