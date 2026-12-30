// Market data backup, restore and retention. Split out of admin.js when it
// passed the 600-line limit.
//
// restoreBackup overwrites live market data from a snapshot — it is the most
// destructive call in the codebase after the liquidation scanners. Everything
// here is admin-triggered; monthlyPermanentBackup is the one scheduled job.

import * as functions from 'firebase-functions/v1';
import { cf, requireAdmin } from '../shared/fnConfig';
import * as admin from 'firebase-admin';
import * as logger from 'firebase-functions/logger';
const db = admin.firestore();

import { BACKUP_TOP_USERS } from '../shared/constants';
import { priceHistoryRef } from '../shared/marketData';
import { remapAliasedKeys } from '../shared/roster';
import { recordHeartbeat } from '../shared/activity';
import { reportError } from '../shared/sentry';
import { logAdminAction, withAdminLog } from '../shared/adminLog';

/**
 * The top players' portfolios, for the leaderboard backups.
 *
 * This used to query `where('isBot', '==', false)`. Firestore equality filters
 * only match documents that HAVE the field, and createUser has never written
 * isBot — only the bot accounts carry it, set to true. So the filter matched
 * nothing and every leaderboard backup, daily and monthly, was saved with an
 * empty user list. Bots are filtered in code instead, and the query pulls extra
 * rows so bots sitting in the top ranks can be dropped without leaving a short
 * list.
 */
const topUserBackups = async () => {
  const usersSnap = await db
    .collection('users')
    .orderBy('portfolioValue', 'desc')
    .limit(BACKUP_TOP_USERS * 2)
    .get();

  const backups = [];
  for (const doc of usersSnap.docs) {
    if (backups.length >= BACKUP_TOP_USERS) break;
    const data = doc.data();
    if (data.isBot) continue;
    backups.push({
      uid: doc.id,
      displayName: data.displayName,
      portfolioValue: data.portfolioValue || 0,
      cash: data.cash || 0,
      holdings: data.holdings || {},
      shorts: data.shorts || {},
      costBasis: data.costBasis || {},
      totalTrades: data.totalTrades || 0,
      crew: data.crew || null,
    });
  }
  return backups;
};

/**
 * Automated Backup System
 * Runs daily at 01:20 UTC to back up critical market data
 */
export const backupMarketData = cf()
  // Fixed clock time, not 'every 24 hours': an interval schedule restarts its
  // countdown on every deploy, so a few deploys in a row skipped whole days.
  .pubsub.schedule('20 1 * * *')
  .timeZone('UTC')
  .onRun(async (_context) => {
    try {
      const bucket = admin.storage().bucket();
      const timestamp = new Date().toISOString();
      const dateStr = timestamp.split('T')[0]; // YYYY-MM-DD
      const timeStr = timestamp.split('T')[1]!.split('.')[0]!.replace(/:/g, '-'); // HH-MM-SS

      logger.info(`Starting backup at ${timestamp}`);

      // 1. Backup market data
      const marketRef = db.collection('market').doc('current');
      const marketSnap = await marketRef.get();

      if (marketSnap.exists) {
        const marketData = marketSnap.data()!;
        const histSnap = await priceHistoryRef().get();
        const marketBackup = {
          timestamp,
          prices: marketData.prices || {},
          priceHistory: histSnap.exists ? histSnap.data() || {} : {},
          liquidity: marketData.liquidity || {},
          metadata: {
            backupDate: timestamp,
            totalTickers: Object.keys(marketData.prices || {}).length,
          },
        };

        const marketFile = bucket.file(`backups/market/${dateStr}_${timeStr}_market.json`);
        await marketFile.save(JSON.stringify(marketBackup, null, 2), {
          contentType: 'application/json',
          metadata: {
            backupType: 'market',
            timestamp,
          },
        });
        logger.info('Market data backed up successfully');
      }

      // 2. Backup top 100 user portfolios (leaderboard)
      const userBackups = await topUserBackups();

      const leaderboardBackup = {
        timestamp,
        topUsers: userBackups,
        metadata: {
          backupDate: timestamp,
          userCount: userBackups.length,
        },
      };

      const leaderboardFile = bucket.file(`backups/users/${dateStr}_${timeStr}_leaderboard.json`);
      await leaderboardFile.save(JSON.stringify(leaderboardBackup, null, 2), {
        contentType: 'application/json',
        metadata: {
          backupType: 'leaderboard',
          timestamp,
        },
      });
      logger.info('Leaderboard backed up successfully');

      // 3. Cleanup old backups (keep last 7 days)
      const sevenDaysAgo = new Date();
      sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);

      const [marketFiles] = await bucket.getFiles({ prefix: 'backups/market/' });
      const [userFiles] = await bucket.getFiles({ prefix: 'backups/users/' });

      let deletedCount = 0;
      for (const file of [...marketFiles, ...userFiles]) {
        const [metadata] = await file.getMetadata();
        const fileDate = new Date(metadata.timeCreated as string);

        if (fileDate < sevenDaysAgo) {
          await file.delete();
          deletedCount++;
          logger.info(`Deleted old backup: ${file.name}`);
        }
      }

      logger.info(`Backup complete. Deleted ${deletedCount} old backups.`);
      await recordHeartbeat('backupMarketData');
      return null;
    } catch (error) {
      reportError(error, { where: 'backupMarketData' });
      return null;
    }
  });

/**
 * Manual Backup - Admin can trigger this from Admin Panel
 */
export const triggerManualBackup = cf().https.onCall(
  withAdminLog('trigger_manual_backup', async (data, context) => {
    requireAdmin(context, 'Only admin can trigger manual backups.');

    try {
      const bucket = admin.storage().bucket();
      const timestamp = new Date().toISOString();
      const dateStr = timestamp.split('T')[0];
      const timeStr = timestamp.split('T')[1]!.split('.')[0]!.replace(/:/g, '-');

      // Backup market data
      const marketRef = db.collection('market').doc('current');
      const marketSnap = await marketRef.get();

      if (!marketSnap.exists) {
        throw new Error('Market data not found');
      }

      const marketData = marketSnap.data()!;
      const histSnap = await priceHistoryRef().get();
      const marketBackup = {
        timestamp,
        manual: true,
        prices: marketData.prices || {},
        priceHistory: histSnap.exists ? histSnap.data() || {} : {},
        liquidity: marketData.liquidity || {},
        metadata: {
          backupDate: timestamp,
          totalTickers: Object.keys(marketData.prices || {}).length,
          triggeredBy: context.auth!.uid,
        },
      };

      const marketFile = bucket.file(`backups/manual/${dateStr}_${timeStr}_manual_market.json`);
      await marketFile.save(JSON.stringify(marketBackup, null, 2), {
        contentType: 'application/json',
        metadata: {
          backupType: 'manual_market',
          timestamp,
          triggeredBy: context.auth!.uid,
        },
      });

      return {
        success: true,
        message: 'Manual backup created successfully',
        timestamp,
        filename: `${dateStr}_${timeStr}_manual_market.json`,
      };
    } catch (error) {
      logger.error('Error in manual backup:', error);
      throw new functions.https.HttpsError('internal', 'Failed to create manual backup: ' + (error as Error).message);
    }
  }),
);

/**
 * List Available Backups - the ones that can be restored. The leaderboard
 * backups (backups/users/) hold no price history, so they stay out of the list.
 */
export const listBackups = cf().https.onCall(async (data, context) => {
  requireAdmin(context, 'Only admin can list backups.');

  try {
    const bucket = admin.storage().bucket();
    const [marketFiles] = await bucket.getFiles({ prefix: 'backups/market/' });
    const [manualFiles] = await bucket.getFiles({ prefix: 'backups/manual/' });

    const backups = [];

    for (const file of [...marketFiles, ...manualFiles]) {
      const [metadata] = await file.getMetadata();
      backups.push({
        name: file.name,
        size: metadata.size,
        created: metadata.timeCreated,
        type: metadata.metadata?.backupType || 'unknown',
      });
    }

    // Sort by date (newest first)
    backups.sort((a, b) => new Date(b.created as string).getTime() - new Date(a.created as string).getTime());

    return {
      success: true,
      backups,
      total: backups.length,
    };
  } catch (error) {
    logger.error('Error listing backups:', error);
    throw new functions.https.HttpsError('internal', 'Failed to list backups: ' + (error as Error).message);
  }
});

export const restoreBackup = cf().https.onCall(async (data, context) => {
  requireAdmin(context, 'Only admin can restore backups.');

  const backupName = data?.backupName;

  if (!backupName || typeof backupName !== 'string') {
    throw new functions.https.HttpsError('invalid-argument', 'Backup name is required');
  }

  try {
    const bucket = admin.storage().bucket();
    const file = bucket.file(backupName);

    logger.info(`Restoring backup: ${backupName}`);

    // Download backup
    const [content] = await file.download();
    const backupData = JSON.parse(content.toString());

    // The leaderboard backups sit in the same list and hold no price history.
    // Restoring one would have blanked every chart.
    if (!Object.keys(backupData.priceHistory || {}).length) {
      throw new functions.https.HttpsError('failed-precondition', 'That backup has no price history in it.');
    }

    logger.info(`Backup loaded. Contains ${Object.keys(backupData.priceHistory || {}).length} tickers`);

    // Restore price history to Firestore (keep current prices).
    // History lives in its own doc now.
    //
    // Keys go through the alias map first. This write is a full overwrite, so
    // restoring a backup taken before a ticker rename would otherwise put the
    // retired name back and drop the current one, leaving a stock priced under
    // a name no player can see. That is how the DOTS orphan happened.
    const aliasSnap = await db.collection('market').doc('current').get();
    const aliases = aliasSnap.exists ? aliasSnap.data()!.tickerAliases || {} : {};
    const restored = remapAliasedKeys(backupData.priceHistory, aliases);
    const remapped = Object.keys(aliases).filter((t) => backupData.priceHistory?.[t] !== undefined);
    if (remapped.length) {
      logger.info(`Backup predates ${remapped.length} rename(s), remapped: ${remapped.join(', ')}`);
    }
    // The points being replaced are kept too, so a restore can itself be undone.
    const [current, stamp] = [await priceHistoryRef().get(), new Date().toISOString()];
    await bucket
      .file(`backups/manual/${stamp.slice(0, 19).replace('T', '_').replace(/:/g, '-')}_before_restore_market.json`)
      .save(
        JSON.stringify({
          timestamp: stamp,
          prices: aliasSnap.data()?.prices || {},
          priceHistory: current.data() || {},
        }),
        { contentType: 'application/json', metadata: { metadata: { backupType: 'before_restore', timestamp: stamp } } },
      );
    await priceHistoryRef().set(restored!);

    logger.info('✅ Price history restored successfully!');
    await logAdminAction(context, { action: 'restore_backup', detail: { backupName } });

    return {
      success: true,
      message: 'Price history restored successfully',
      tickersRestored: Object.keys(backupData.priceHistory || {}).length,
      backupFile: backupName,
    };
  } catch (error) {
    if (error instanceof functions.https.HttpsError) throw error;
    logger.error('Error restoring backup:', error);
    throw new functions.https.HttpsError('internal', 'Failed to restore backup: ' + (error as Error).message);
  }
});

/**
 * Monthly Permanent Backup
 * Runs at midnight UTC on the 1st of every month
 * Keeps one permanent snapshot per month for historical records
 */
export const monthlyPermanentBackup = cf()
  .pubsub.schedule('0 0 1 * *')
  .timeZone('UTC')
  .onRun(async (_context) => {
    try {
      const bucket = admin.storage().bucket();
      const now = new Date();
      const timestamp = now.toISOString();

      // Format: YYYY-MM (e.g., 2026-01)
      const yearMonth = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

      logger.info(`Starting monthly permanent backup for ${yearMonth}`);

      // Backup market data
      const marketRef = db.collection('market').doc('current');
      const marketSnap = await marketRef.get();

      if (marketSnap.exists) {
        const marketData = marketSnap.data()!;
        const histSnap = await priceHistoryRef().get();
        const marketBackup = {
          timestamp,
          yearMonth,
          permanent: true,
          prices: marketData.prices || {},
          priceHistory: histSnap.exists ? histSnap.data() || {} : {},
          liquidity: marketData.liquidity || {},
          metadata: {
            backupDate: timestamp,
            backupType: 'monthly_permanent',
            totalTickers: Object.keys(marketData.prices || {}).length,
            totalTrades: marketData.totalTrades || 0,
          },
        };

        const marketFile = bucket.file(`backups/monthly/${yearMonth}_market.json`);
        await marketFile.save(JSON.stringify(marketBackup, null, 2), {
          contentType: 'application/json',
          metadata: {
            backupType: 'monthly_permanent',
            yearMonth,
            timestamp,
          },
        });
        logger.info(`Monthly market backup saved: ${yearMonth}_market.json`);
      }

      // Backup leaderboard (top 100 users)
      const userBackups = await topUserBackups();

      const leaderboardBackup = {
        timestamp,
        yearMonth,
        permanent: true,
        topUsers: userBackups,
        metadata: {
          backupDate: timestamp,
          backupType: 'monthly_permanent',
          userCount: userBackups.length,
        },
      };

      const leaderboardFile = bucket.file(`backups/monthly/${yearMonth}_leaderboard.json`);
      await leaderboardFile.save(JSON.stringify(leaderboardBackup, null, 2), {
        contentType: 'application/json',
        metadata: {
          backupType: 'monthly_permanent',
          yearMonth,
          timestamp,
        },
      });
      logger.info(`Monthly leaderboard backup saved: ${yearMonth}_leaderboard.json`);

      logger.info(`Monthly permanent backup complete for ${yearMonth}`);
      await recordHeartbeat('monthlyPermanentBackup');
      return null;
    } catch (error) {
      logger.error('Error in monthly permanent backup:', error);
      reportError(error, { where: 'monthlyPermanentBackup' });
      return null;
    }
  });

// ============================================
