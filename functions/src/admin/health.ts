import { cf } from '../shared/fnConfig';
import { sendDiscordDM, discordApi, pxe } from '../shared/discordApi';
import { reportError } from '../shared/sentry';
import { HEARTBEAT_DOC } from '../shared/activity';
import { ADMIN_DISCORD_USER_ID, DISCORD_DAILY_DROP_CHANNEL, WATCHED_SCHEDULED_JOBS } from '../shared/constants';
import * as logger from 'firebase-functions/logger';

/**
 * Scheduled self-check for the Discord Updates bot. Verifies the bot token is valid and
 * that the bot can actually reach the channels it posts to. If anything is wrong it reports
 * to Sentry (reliable) AND tries to DM the admin. Never the public channel: players
 * should not see the game's plumbing.
 *
 * This is the guard that would have caught the wrong-bot-token outage on its own: a token
 * that belongs to the wrong bot passes the /users/@me check but 403s on every channel.
 */
export const discordHealthCheck = cf()
  // Fixed clock time on purpose: 'every 24 hours' restarts its countdown on every deploy.
  .pubsub.schedule('0 2 * * *')
  .timeZone('UTC')
  .onRun(async () => {
    const token = process.env.DISCORD_BOT_TOKEN;
    const problems: string[] = [];

    if (!token) {
      reportError(new Error('DISCORD_BOT_TOKEN is not set'), { where: 'discordHealthCheck' });
      return null;
    }

    // 1. Is the token valid at all?
    try {
      const me = await discordApi('get', '/users/@me');
      if (me.status !== 200) {
        problems.push(`Bot token rejected by Discord (status ${me.status})`);
      }
    } catch (e) {
      problems.push(`Could not reach Discord to validate token: ${(e as Error).message}`);
    }

    // 2. Can the bot reach each channel it needs to post to?
    const channelIds = [
      ...new Set(
        [DISCORD_DAILY_DROP_CHANNEL, process.env.DISCORD_CHANNEL_ID, process.env.DISCORD_SIGNUP_CHANNEL_ID].filter(
          (id): id is string => Boolean(id),
        ),
      ),
    ];

    const reachable: string[] = [];
    for (const id of channelIds) {
      try {
        const r = await discordApi('get', `/channels/${id}`);
        if (r.status === 200) {
          reachable.push(id);
        } else {
          const msg = r.data && r.data.message ? r.data.message : '';
          problems.push(`Channel ${id} unreachable (status ${r.status} ${msg})`);
        }
      } catch (e) {
        problems.push(`Channel ${id} check failed: ${(e as Error).message}`);
      }
    }

    if (problems.length === 0) {
      logger.info('discordHealthCheck: OK', { channels: reachable });
      return null;
    }

    // Surface to Sentry no matter what (this is the reliable signal).
    reportError(new Error('Discord health check failed: ' + problems.join('; ')), {
      where: 'discordHealthCheck',
      problems,
      reachable,
    });

    // Best effort: if the bot is fully broken (e.g. wrong token) the DM fails too
    // and Sentry is the only signal, by design.
    await sendDiscordDM(ADMIN_DISCORD_USER_ID, null, [
      {
        title: `${pxe('warning')} Discord config health check failed`,
        description: problems.map((p) => `• ${p}`).join('\n'),
        color: 0xe74c3c,
        footer: { text: 'Automated self-check • fix functions/.env and redeploy' },
        timestamp: new Date().toISOString(),
      },
    ]);

    return null;
  });

/**
 * Daily check that the scheduled jobs which move money actually ran.
 *
 * Each watched job calls recordHeartbeat() at the end of its success path, so a
 * job that threw, timed out, or was never triggered leaves a stale timestamp.
 * Without this, a failed Thursday auction or a skipped dividend run is entirely
 * silent: no error reaches a player, and nothing in the app looks wrong.
 *
 * Reports to Sentry (the reliable channel) and DMs the admin. Not the public
 * channel: a stale job is admin business, and players saw these until 2026-12-19.
 *
 * A job with NO heartbeat is only reported once its whole budget window has
 * passed since this watchdog was installed. Otherwise every weekly Thursday job
 * alarms every day from the moment this ships until the following Thursday,
 * purely because it has not come round yet — which is exactly what happened on
 * 2026-08-18. "Never ran" and "not due yet" look identical in the data; the
 * install timestamp is what separates them.
 */
export const scheduledJobWatchdog = cf()
  // 02:00 UTC, after the 01:20 nightly jobs, so their heartbeats are fresh when checked.
  // Fixed clock time on purpose: 'every 24 hours' restarts its countdown on every deploy,
  // so back-to-back deploys could stop the watchdog itself from ever running.
  .pubsub.schedule('0 2 * * *')
  .timeZone('UTC')
  .onRun(async () => {
    const snap = await HEARTBEAT_DOC().get();
    const beats = snap.exists ? snap.data() || {} : {};
    const now = Date.now();

    // First run after deploy: remember when we started watching, and report
    // nothing this cycle. Every job legitimately has no heartbeat yet.
    let installedAt = beats.watchdogInstalledAt;
    if (typeof installedAt !== 'number') {
      installedAt = now;
      await HEARTBEAT_DOC().set({ watchdogInstalledAt: installedAt }, { merge: true });
    }

    const stale: string[] = [];
    const never: string[] = [];

    for (const { job, maxAgeHours, label, watchedSince } of WATCHED_SCHEDULED_JOBS) {
      // A beat from before the job was watched doesn't count: delayedOpenTick
      // stamped some Thursday steps on a late open long before their own jobs
      // did, and that old stamp read as weeks stale on day one.
      const raw = beats[job];
      const last = typeof raw === 'number' && raw >= (watchedSince || 0) ? raw : undefined;
      if (typeof last !== 'number') {
        // Give it one full cycle from install before calling it missing. A job
        // added to the list later counts from when it was added.
        const since = Math.max(installedAt, watchedSince || 0);
        const watchedHours = (now - since) / (60 * 60 * 1000);
        if (watchedHours > maxAgeHours) {
          never.push(`${label} (${job}) — no heartbeat in ${Math.floor(watchedHours)}h of watching`);
        }
        continue;
      }
      const ageHours = (now - last) / (60 * 60 * 1000);
      if (ageHours > maxAgeHours) {
        stale.push(`${label} (${job}) — last ran ${Math.floor(ageHours)}h ago, budget ${maxAgeHours}h`);
      }
    }

    if (stale.length === 0 && never.length === 0) {
      logger.info('scheduledJobWatchdog: OK', { checked: WATCHED_SCHEDULED_JOBS.length });
      return null;
    }

    const problems = [...stale, ...never];
    reportError(new Error(`Scheduled job watchdog: ${problems.length} problem(s)`), {
      where: 'scheduledJobWatchdog',
      stale,
      never,
    });

    await sendDiscordDM(ADMIN_DISCORD_USER_ID, null, [
      {
        title: `${pxe('warning')} Scheduled job watchdog`,
        description: problems.map((p) => `• ${p}`).join('\n'),
        color: 0xe74c3c,
        footer: { text: 'A stale job means it failed or never ran' },
        timestamp: new Date().toISOString(),
      },
    ]);

    return null;
  });
