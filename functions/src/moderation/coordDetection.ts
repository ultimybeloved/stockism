// Coordinated-pressure detection.
//
// Why this file exists: altDetection.js asks "is this one person running many
// accounts" and answers it from shared networks. That misses the opposite
// shape entirely — several DIFFERENT people, on different connections, pushing
// the same stock the same way at the same time. Nothing looked for that, so the
// only incidents that ever reached the admin were the ones a player complained
// loudly enough about. On 2026-09-17 six accounts took $SHNG down 23% in 21
// minutes and the first anyone here knew of it was a Discord argument two days
// later.
//
// This scanner goes looking on its own. It groups every trade by ticker and UTC
// day, sums each account's price impact in each direction, and reports the days
// where several accounts leaned the same way hard enough to move the stock
// further than any one of them could alone.
//
// It reports on IMPACT, never on share count or dollars, so a threshold means
// the same thing on a $9 stock as on a $2,000 one.
//
// Planning trades together to move a price has been against the rules since
// 2026-09-23. A finding here is still a lead for a human to read: the names are
// players who traded the same way on the same day, which also happens
// innocently (crews hold the same stocks, and good news moves everyone at
// once). So the only automatic action is mild — the group block in
// coordEnforcement.js, tight downward clusters only — and anything heavier is
// the admin's decision.
//
// Cost: one hourly pass reads COORD_SCAN_WINDOW_DAYS of trades (~1k docs) and
// writes one state doc. It adds nothing to the trade path itself.

import { cf, requireAdmin } from '../shared/fnConfig';
import * as admin from 'firebase-admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
const db = admin.firestore();

import {
  ADMIN_DISCORD_USER_ID,
  ALT_SCAN_MAX_TRADES,
  COORD_SCAN_WINDOW_DAYS,
  discordTime,
  TWENTY_FOUR_HOURS_MS,
} from '../shared/constants';
import { sendDiscordDM, pxe } from '../shared/discordApi';
import { reportError } from '../shared/sentry';
import { splitForDiscord } from './suspicionReportText';
import { recordHeartbeat } from '../shared/activity';
import type { CoordRow } from './coordClustering';
// Pure clustering lives apart so its thresholds can be tested without a
// database. Internal module — not in servicePaths.js.
import { clusterTrades, dayIdOf } from './coordClustering';
import { applyGroupBlocks, markAllIn } from './coordEnforcement';

const STATE_REF = () => db.collection('coordDetection').doc('state');

const DAY_MS = TWENTY_FOUR_HOURS_MS;
// Also reads `_seconds`, the shape a Timestamp takes after a JSON round trip.
const toMs = (ts: Timestamp | number | { _seconds?: number; seconds?: number } | null | undefined) => {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  const stamp = ts as { toMillis?: () => number; _seconds?: number; seconds?: number };
  if (typeof stamp.toMillis === 'function') return stamp.toMillis();
  if (stamp._seconds) return stamp._seconds * 1000;
  if (stamp.seconds) return stamp.seconds * 1000;
  return 0;
};
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/**
 * One pass. Returns the findings without writing when `dryRun` is set, so the
 * admin panel can look without filling the alert queue.
 */
async function runCoordScan({ dryRun = false } = {}) {
  const now = Date.now();
  const cutoff = new Date(now - COORD_SCAN_WINDOW_DAYS * DAY_MS);

  // orderBy desc is load-bearing, not cosmetic. Firestore orders an inequality
  // query by that field ASCENDING when nothing says otherwise, so the limit was
  // taking the OLDEST trades in the window — the moment volume passed the cap
  // this scan would have stopped seeing recent activity entirely, which is the
  // only activity it exists to find. Newest-first means the cap costs us the
  // far end of the window instead of the near one.
  const snap = await db
    .collection('trades')
    .where('timestamp', '>', cutoff)
    .orderBy('timestamp', 'desc')
    .select('uid', 'ticker', 'action', 'priceImpact', 'source', 'timestamp')
    .limit(ALT_SCAN_MAX_TRADES)
    .get();

  const rows: (CoordRow & { ts: number })[] = [];
  snap.forEach((doc) => {
    const t = doc.data();
    rows.push({
      uid: t.uid,
      ticker: t.ticker,
      action: t.action,
      priceImpact: t.priceImpact,
      source: t.source,
      ts: toMs(t.timestamp),
    });
  });

  const candidates = clusterTrades(rows);

  // Resolve names only for what survived, so a quiet scan costs no user reads.
  const uids = [...new Set(candidates.flatMap((c) => c.uids))];
  const names: Record<string, string> = {};
  await Promise.all(
    uids.map(async (uid) => {
      try {
        const d = await db.collection('users').doc(uid).get();
        names[uid] = d.exists ? d.data()!.displayName || uid.slice(0, 6) : uid.slice(0, 6);
      } catch {
        names[uid] = uid.slice(0, 6);
      }
    }),
  );
  candidates.forEach((c) => {
    c.names = c.uids.map((u) => names[u]!);
  });

  // Don't re-alert a cluster already reported. Keyed by ticker+day+direction,
  // which is stable: a later trade on the same day raises the combined number
  // but it is the same event, and a second alert would just be noise.
  const stateSnap = await STATE_REF().get();
  const seen: Record<string, number> = (stateSnap.exists && stateSnap.data()!.seen) || {};
  const fresh = candidates.filter((c) => !seen[`${c.ticker}|${c.day}|${c.direction}`]);

  if (dryRun) {
    return { scanned: snap.size, candidates: candidates.length, reported: 0, findings: candidates, dryRun: true };
  }

  // Every scan, not just fresh clusters: someone who joins a raid after it was
  // first reported still gets blocked.
  const blocked = await applyGroupBlocks(candidates, now);
  const pricesSnap = await db.collection('market').doc('current').get();
  await markAllIn(fresh, pricesSnap.exists ? pricesSnap.data()!.prices : {});
  const nameOf = (uid: string) => names[uid] || uid.slice(0, 6);
  const allInText = (c: (typeof fresh)[number]) =>
    c.allIn?.length
      ? ` · all in on borrowed money: ${c.allIn.map((a) => `${nameOf(a.uid)} (${Math.round(a.share * 100)}% of holdings, ${Math.round(a.borrowed * 100)}% borrowed)`).join(', ')}`
      : '';

  // Keep only keys still inside the window, so this doc cannot grow forever.
  const keepAfter = dayIdOf(now - (COORD_SCAN_WINDOW_DAYS + 2) * DAY_MS);
  const nextSeen: Record<string, number> = {};
  for (const [k, v] of Object.entries(seen)) {
    if ((k.split('|')[1] || '') >= keepAfter) nextSeen[k] = v;
  }
  for (const c of fresh) nextSeen[`${c.ticker}|${c.day}|${c.direction}`] = now;

  await STATE_REF().set(
    {
      seen: nextSeen,
      lastScanAt: now,
      lastScanTrades: snap.size,
      lastScanCandidates: candidates.length,
    },
    { merge: true },
  );

  // One alert per cluster, into the same queue the alt alerts use, so the admin
  // Watchlist tab and its badge pick these up with no new UI.
  const batch = db.batch();
  for (const c of fresh) {
    const arrow = c.direction === 'down' ? 'down' : 'up';
    batch.set(db.collection('watchlist_alerts').doc(), {
      type: 'coordinated_pressure',
      severity: c.severity,
      watchedUID: c.uids[0],
      relatedUID: c.uids[1] || null,
      action: 'flagged',
      reviewed: false,
      details:
        `${c.uids.length} accounts pushed $${c.ticker} ${arrow} ${pct(c.combined)} combined on ${c.day}` +
        `${c.tight ? `, all starting within ${Math.round(c.spreadMs / 60000)} min of each other` : ''}` +
        ` — ${c.names!.map((n, i) => `${n} ${pct(c.impacts[i]!)}`).join(', ')}` +
        allInText(c),
      ticker: c.ticker,
      day: c.day,
      direction: c.direction,
      combinedImpact: Math.round(c.combined * 10000) / 100,
      participants: c.names,
      participantUIDs: c.uids,
      tightCluster: c.tight,
      spreadMinutes: Math.round(c.spreadMs / 60000),
      tradeCount: c.trades,
      allIn: c.allIn || [],
      // When the first account started, so coordReview can measure what the
      // push made each of them from that moment.
      startedAt: c.startedAt,
      groupBlocked: c.direction === 'down' && c.tight,
      timestamp: FieldValue.serverTimestamp(),
    });
  }
  if (fresh.length) await batch.commit();

  // Private DM only. A cluster is a lead, not a finding, so the names must never
  // reach a public channel.
  const high = fresh.filter((f) => f.severity === 'high');
  if (high.length && !ADMIN_DISCORD_USER_ID) {
    logger.warn(`ADMIN_DISCORD_USER_ID not set — ${high.length} coordinated-pressure alert(s) written but not DMed.`);
  }
  if (high.length && ADMIN_DISCORD_USER_ID) {
    try {
      const text =
        `${pxe('chart')} **Coordinated pressure** (private — nobody else can see this)\n` +
        high
          .slice(0, 5)
          .map(
            (c) =>
              `• **$${c.ticker}** ${c.direction} ${pct(c.combined)}, starting ${discordTime(c.startedAt, 'f')} — ` +
              c.names!.map((n, i) => `${n} ${pct(c.impacts[i]!)}`).join(', ') +
              `${c.tight ? ` _(all within ${Math.round(c.spreadMs / 60000)} min)_` : ''}` +
              allInText(c) +
              `${c.direction === 'down' && c.tight ? ' — **buy-back and shorting blocked 48h for all of them**' : ''}`,
          )
          .join('\n') +
        (high.length > 5 ? `\n...and ${high.length - 5} more` : '') +
        `\nAdmin panel → Market → Season to review. A cluster is a lead: check the trades before acting.`;
      // Five big clusters can name dozens of players, past Discord's length limit.
      for (const part of splitForDiscord(text.split('\n'))) await sendDiscordDM(ADMIN_DISCORD_USER_ID, part);
    } catch (err) {
      reportError(err, { where: 'runCoordScan.discordDM' });
    }
  }

  return {
    scanned: snap.size,
    candidates: candidates.length,
    reported: fresh.length,
    findings: fresh,
    blocked: blocked.length,
  };
}

/**
 * Hourly, at :35. It was nightly until 2026-09-23, which meant a raid was
 * reported the morning after it was over. Kept off the top of the hour, away
 * from the 04:00 alt scan and the hourly jobs that run on :00.
 */
export const scanForCoordination = cf({ timeoutSeconds: 540, memory: '1GB' })
  .pubsub.schedule('35 * * * *')
  .timeZone('UTC')
  .onRun(async () => {
    try {
      const result = await runCoordScan();
      logger.info(
        `Coord scan: ${result.scanned} trades, ${result.candidates} clusters, ${result.reported} new, ${result.blocked} newly blocked`,
      );
      await recordHeartbeat('scanForCoordination');
      return result;
    } catch (err) {
      reportError(err, { where: 'scanForCoordination' });
      throw err;
    }
  });

/**
 * Admin "run now". Pass dryRun to look without writing alerts or pinging.
 */
export const triggerCoordScan = cf({ timeoutSeconds: 540, memory: '1GB' }).https.onCall(
  async (data: { dryRun?: unknown } | null, context) => {
    requireAdmin(context, 'Admin only.');
    return runCoordScan({ dryRun: !!(data && data.dryRun) });
  },
);
