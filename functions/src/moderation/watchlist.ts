import * as functions from 'firebase-functions/v1';
import { withAdminLog } from '../shared/adminLog';
import { cf, requireAdmin } from '../shared/fnConfig';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';
const db = admin.firestore();

import { THIRTY_DAYS_MS } from '../shared/constants';
import { ipTrackingKey } from '../shared/accountGuards';
import { normalizeEmail, clusterBy } from '../users/signupCluster';

// signupIp is stored with every . and : turned into _. Four parts was IPv4.
const readableIp = (stored: string) => {
  const parts = stored.split('_');
  return parts.join(parts.length === 4 ? '.' : ':');
};

export const addWatchedUser = cf().https.onCall(
  withAdminLog('add_watched_user', async (data, context) => {
    requireAdmin(context, 'Admin only.');

    const { userId, reason, maxAccountsPerIP } = data || {};

    if (!userId || typeof userId !== 'string') {
      throw new functions.https.HttpsError('invalid-argument', 'User ID required.');
    }

    const maxAccounts = Number(maxAccountsPerIP) || 1;

    // Fetch user info
    const userDoc = await db.collection('users').doc(userId).get();
    const displayName = userDoc.exists ? userDoc.data()!.displayName : 'Unknown';

    // Collect known IPs from ipTracking
    const knownIPs: Record<string, unknown> = {};
    const ipTrackingSnap = await db.collection('ipTracking').get();
    for (const ipDoc of ipTrackingSnap.docs) {
      const accounts = ipDoc.data()!.accounts || {};
      if (accounts[userId]) {
        const rawIp = ipDoc.id;
        knownIPs[rawIp] = {
          firstSeen: Date.now(),
          lastSeen: Date.now(),
          accounts: [userId],
        };

        // Create reverse lookup
        await db.collection('watchedIPs').doc(rawIp).set({
          watchedUserId: userId,
          maxAccountsPerIP: maxAccounts,
          addedAt: FieldValue.serverTimestamp(),
        });
      }
    }

    await db
      .collection('watchedUsers')
      .doc(userId)
      .set({
        displayName,
        reason: reason || '',
        maxAccountsPerIP: maxAccounts,
        linkedAccounts: [],
        knownIPs,
        addedAt: FieldValue.serverTimestamp(),
        addedBy: context.auth!.uid,
        isActive: true,
      });

    await db.collection('watchlist_alerts').add({
      type: 'user_added',
      watchedUID: userId,
      relatedUID: null,
      ip: null,
      action: 'flagged',
      details: `Added "${displayName}" to watchlist. Reason: ${reason || 'None'}. Found ${Object.keys(knownIPs).length} known IPs.`,
      timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, displayName, knownIPCount: Object.keys(knownIPs).length };
  }),
);

/**
 * Remove (deactivate) a user from the watchlist
 */
export const removeWatchedUser = cf().https.onCall(
  withAdminLog('remove_watched_user', async (data, context) => {
    requireAdmin(context, 'Admin only.');

    const { userId } = data || {};
    if (!userId) throw new functions.https.HttpsError('invalid-argument', 'User ID required.');

    const watchedDoc = await db.collection('watchedUsers').doc(userId).get();
    if (!watchedDoc.exists) {
      throw new functions.https.HttpsError('not-found', 'User not on watchlist.');
    }

    await db.collection('watchedUsers').doc(userId).update({ isActive: false });

    // Remove reverse IP lookups
    const knownIPs = watchedDoc.data()!.knownIPs || {};
    for (const ipId of Object.keys(knownIPs)) {
      const watchedIpDoc = await db.collection('watchedIPs').doc(ipId).get();
      if (watchedIpDoc.exists && watchedIpDoc.data()!.watchedUserId === userId) {
        await db.collection('watchedIPs').doc(ipId).delete();
      }
    }

    await db.collection('watchlist_alerts').add({
      type: 'user_removed',
      watchedUID: userId,
      relatedUID: null,
      ip: null,
      action: 'flagged',
      details: `Removed "${watchedDoc.data()!.displayName}" from watchlist`,
      timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true };
  }),
);

/**
 * Manually link an alt account to a watched user
 */
export const linkAltAccount = cf().https.onCall(
  withAdminLog('link_alt_account', async (data, context) => {
    requireAdmin(context, 'Admin only.');

    const { watchedUserId, altAccountId } = data || {};
    if (!watchedUserId || !altAccountId) {
      throw new functions.https.HttpsError('invalid-argument', 'Both user IDs required.');
    }

    const watchedDoc = await db.collection('watchedUsers').doc(watchedUserId).get();
    if (!watchedDoc.exists) {
      throw new functions.https.HttpsError('not-found', 'Watched user not found.');
    }

    const altDoc = await db.collection('users').doc(altAccountId).get();
    const altName = altDoc.exists ? altDoc.data()!.displayName : 'Unknown';

    // Check if already linked
    const alreadyLinked = (watchedDoc.data()!.linkedAccounts || []).some(
      (a: { uid: string }) => a.uid === altAccountId,
    );
    if (alreadyLinked) {
      throw new functions.https.HttpsError('already-exists', 'This account is already linked.');
    }

    const newLinked = {
      uid: altAccountId,
      displayName: altName,
      linkedVia: 'manual',
      ip: null,
      linkedAt: Date.now(),
    };

    await db
      .collection('watchedUsers')
      .doc(watchedUserId)
      .update({
        linkedAccounts: FieldValue.arrayUnion(newLinked),
      });

    await db.collection('watchlist_alerts').add({
      type: 'account_linked',
      watchedUID: watchedUserId,
      relatedUID: altAccountId,
      ip: null,
      action: 'linked',
      details: `Manually linked "${altName}" as alt of "${watchedDoc.data()!.displayName}"`,
      timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true, altName };
  }),
);

/**
 * Add an IP address to a watched user
 */
export const addWatchedIP = cf().https.onCall(
  withAdminLog('add_watched_i_p', async (data, context) => {
    requireAdmin(context, 'Admin only.');

    const { userId, ip } = data || {};
    if (!userId || !ip) {
      throw new functions.https.HttpsError('invalid-argument', 'User ID and IP required.');
    }

    const watchedDoc = await db.collection('watchedUsers').doc(userId).get();
    if (!watchedDoc.exists) {
      throw new functions.https.HttpsError('not-found', 'Watched user not found.');
    }

    const sanitizedIp = ipTrackingKey(ip);
    if (!sanitizedIp) throw new functions.https.HttpsError('invalid-argument', 'That is not an IP address.');
    const watchedData = watchedDoc.data()!;

    // Add to watched user's knownIPs
    await db
      .collection('watchedUsers')
      .doc(userId)
      .update({
        [`knownIPs.${sanitizedIp}`]: {
          firstSeen: Date.now(),
          lastSeen: Date.now(),
          accounts: [userId],
        },
      });

    // Create reverse lookup
    await db
      .collection('watchedIPs')
      .doc(sanitizedIp)
      .set({
        watchedUserId: userId,
        maxAccountsPerIP: watchedData.maxAccountsPerIP || 1,
        addedAt: FieldValue.serverTimestamp(),
      });

    await db.collection('watchlist_alerts').add({
      type: 'ip_added',
      watchedUID: userId,
      relatedUID: null,
      ip,
      action: 'flagged',
      details: `Manually added IP ${ip} to "${watchedData.displayName}"`,
      timestamp: FieldValue.serverTimestamp(),
    });

    return { success: true };
  }),
);

/**
 * Get all active watched users (admin panel)
 */
export const getWatchlist = cf().https.onCall(async (data, context) => {
  requireAdmin(context, 'Admin only.');

  const watchedSnap = await db.collection('watchedUsers').where('isActive', '==', true).get();
  const watchedUsers = [];

  for (const doc of watchedSnap.docs) {
    const d = doc.data()!;
    watchedUsers.push({
      id: doc.id,
      displayName: d.displayName,
      reason: d.reason,
      maxAccountsPerIP: d.maxAccountsPerIP,
      linkedAccounts: d.linkedAccounts || [],
      knownIPs: d.knownIPs || {},
      addedAt: d.addedAt,
      isActive: d.isActive,
    });
  }

  // Fetch recent alerts
  const alertsSnap = await db.collection('watchlist_alerts').orderBy('timestamp', 'desc').limit(50).get();

  const alerts = alertsSnap.docs.map((doc) => ({
    id: doc.id,
    ...doc.data(),
    timestamp: doc.data()!.timestamp?.toMillis?.() || doc.data()!.timestamp,
  }));

  return { watchedUsers, alerts };
});

/**
 * Recent-signup alt-ring report (admin, read-only).
 *
 * Pulls accounts created in the last `hoursBack` hours, joins each to its
 * Firebase Auth email (emails are not stored in Firestore) and the signupIp on
 * its user doc, and clusters them by shared signup IP, email domain, and
 * normalized gmail identity. This is how a VPN + temp-mail ring gets surfaced:
 * rotated exit IPs and disposable domains repeat across a burst, and gmail
 * dot/plus aliases collapse to one underlying account. Writes nothing.
 */
export const getRecentSignupReport = cf().https.onCall(async (data, context) => {
  requireAdmin(context, 'Admin only.');

  const hoursBack = Math.min(168, Math.max(1, Number(data && data.hoursBack) || 48));
  const cutoff = Date.now() - hoursBack * 60 * 60 * 1000;

  // Newest signups first; the window is applied in code. createdAt is a
  // serverTimestamp set at creation, so the single-field index is automatic.
  const snap = await db.collection('users').orderBy('createdAt', 'desc').limit(500).get();

  const recent = [];
  for (const doc of snap.docs) {
    const d = doc.data()!;
    const createdMs = d.createdAt && d.createdAt.toMillis ? d.createdAt.toMillis() : null;
    if (createdMs === null) continue;
    if (createdMs < cutoff) break; // ordered desc — the rest are older
    recent.push({ uid: doc.id, data: d, createdMs });
  }

  // Batch-fetch auth records (email, provider) in chunks of 100 (getUsers cap).
  // Deleted auth users come back in notFound and are simply left without email.
  const authByUid = new Map();
  for (let i = 0; i < recent.length; i += 100) {
    const chunk = recent.slice(i, i + 100).map((r) => ({ uid: r.uid }));
    try {
      const res = await admin.auth().getUsers(chunk);
      for (const u of res.users) authByUid.set(u.uid, u);
    } catch (err) {
      logger.error('getRecentSignupReport getUsers chunk failed:', (err as Error).message);
    }
  }

  const accounts = recent.map(({ uid, data: d, createdMs }) => {
    const authRec = authByUid.get(uid);
    const email = (authRec && authRec.email) || null;
    const emailDomain = email && email.includes('@') ? email.slice(email.lastIndexOf('@') + 1).toLowerCase() : null;
    const provider =
      (authRec && authRec.providerData && authRec.providerData[0] && authRec.providerData[0].providerId) || 'unknown';
    return {
      uid,
      displayName: d.displayName || '(no name)',
      // signupIp is stored sanitized (./:/ → _); un-sanitize for display. The
      // value is consistent per network, so clustering on it stays correct.
      signupIp: d.signupIp ? readableIp(d.signupIp) : null,
      email,
      emailDomain,
      normalizedEmail: normalizeEmail(email),
      provider,
      createdAt: createdMs,
      requiresDiscordLink: !!d.requiresDiscordLink,
      hasDiscord: !!d.discordId,
      isBanned: !!d.isBanned,
    };
  });

  return {
    windowHours: hoursBack,
    generatedAt: Date.now(),
    totalSignups: accounts.length,
    accounts,
    clustersByIp: clusterBy(accounts, (a) => a.signupIp),
    clustersByDomain: clusterBy(accounts, (a) => a.emailDomain),
    clustersByGmail: clusterBy(accounts, (a) => a.normalizedEmail),
  };
});

/**
 * IP-tracking health report (admin, read-only). Answers "are the anti-alt
 * defenses actually firing in production?" in one call:
 *   - accounts-per-IP distribution from ipTracking (live + tombstoned deleted)
 *   - watchlist_alerts counts by type over the last 30 days
 *   - how many users have no usable signupIp (tells us whether the real
 *     client IP reaches createUser at all)
 *   - Discord-wall status: flagged accounts vs. how many have linked
 * Writes nothing.
 */
export const getIpTrackingHealth = cf().https.onCall(async (data, context) => {
  requireAdmin(context, 'Admin only.');

  // 1. ipTracking distribution
  const ipSnap = await db.collection('ipTracking').get();
  const histogram: Record<string, number> = { 1: 0, 2: 0, 3: 0, '4+': 0 };
  const multiAccountIPs = [];
  let totalLiveAccounts = 0;
  let totalTombstones = 0;
  for (const doc of ipSnap.docs) {
    const d = doc.data()!;
    const live = Object.keys(d.accounts || {}).length;
    const dead = Object.keys(d.deletedAccounts || {}).length;
    totalLiveAccounts += live;
    totalTombstones += dead;
    if (live === 0) continue;
    const bucket = live >= 4 ? '4+' : String(live);
    histogram[bucket] = (histogram[bucket] || 0) + 1;
    if (live >= 2) {
      multiAccountIPs.push({ ip: doc.id.replace(/_/g, '.'), liveAccounts: live, deletedAccounts: dead });
    }
  }
  multiAccountIPs.sort((a, b) => b.liveAccounts - a.liveAccounts);

  // 2. Blocked/flagged alert counts, last 30 days
  const cutoff = new Date(Date.now() - THIRTY_DAYS_MS);
  const alertsSnap = await db.collection('watchlist_alerts').where('timestamp', '>=', cutoff).get();
  const alertsByType: Record<string, number> = {};
  for (const doc of alertsSnap.docs) {
    const t = doc.data()!.type || 'other';
    alertsByType[t] = (alertsByType[t] || 0) + 1;
  }

  // 3. signupIp coverage + Discord-wall status (light projection scan)
  const usersSnap = await db.collection('users').select('signupIp', 'requiresDiscordLink', 'discordId', 'isBot').get();
  let realUsers = 0;
  let missingIp = 0;
  let walledPending = 0;
  let walledLifted = 0;
  for (const doc of usersSnap.docs) {
    const d = doc.data()!;
    if (d.isBot) continue;
    realUsers++;
    if (!d.signupIp || d.signupIp === 'unknown') missingIp++;
    if (d.requiresDiscordLink) {
      if (d.discordId) walledLifted++;
      else walledPending++;
    }
  }

  return {
    generatedAt: Date.now(),
    ipTracking: {
      trackedIPs: ipSnap.size,
      totalLiveAccounts,
      totalTombstones,
      accountsPerIpHistogram: histogram,
      multiAccountIPs: multiAccountIPs.slice(0, 20),
    },
    alertsLast30d: { total: alertsSnap.size, byType: alertsByType },
    signupIpCoverage: {
      realUsers,
      missingIp,
      coveragePercent: realUsers > 0 ? Math.round((1 - missingIp / realUsers) * 100) : 0,
    },
    discordWall: { pending: walledPending, lifted: walledLifted },
  };
});

// ============================================
// PRICE ALERTS
// ============================================

// ============================================
// Auto circuit breakers removed — organic price surges are expected behavior.
// Use the manual market halt in the admin panel for genuine emergencies.

// ============================================
// ============================================
// TRADE-TIME WATCHED-IP TRACKING
// ============================================
// Called fire-and-forget from executeTrade after a successful buy/short.
// If the trade came from a watched IP, auto-link unknown accounts to the
// watched user and keep knownIPs fresh. (This used to live in the unused
// validateTrade callable, where it never actually ran.)
export const trackWatchedIpTrade = async (uid: string, displayName: string | undefined, ip: string) => {
  if (!ip || ip === 'unknown') return;
  try {
    // The same key every other connection record uses, or an IPv6 player (whose
    // address changes through the day) never matches.
    const sanitizedIp = ipTrackingKey(ip);
    if (!sanitizedIp) return;
    const watchedIpDoc = await db.collection('watchedIPs').doc(sanitizedIp).get();
    if (!watchedIpDoc.exists) return;

    const { watchedUserId } = watchedIpDoc.data()!;
    const watchedUserDoc = await db.collection('watchedUsers').doc(watchedUserId).get();
    if (!watchedUserDoc.exists || !watchedUserDoc.data()!.isActive) return;

    const watchedData = watchedUserDoc.data()!;
    const knownUIDs = (watchedData.linkedAccounts || []).map((a: { uid: string }) => a.uid);
    knownUIDs.push(watchedUserId);

    if (!knownUIDs.includes(uid)) {
      // Unknown account trading from a watched IP — auto-link it
      await db
        .collection('watchedUsers')
        .doc(watchedUserId)
        .update({
          linkedAccounts: FieldValue.arrayUnion({
            uid,
            displayName: displayName || uid,
            linkedVia: 'ip',
            ip,
            linkedAt: Date.now(),
          }),
          [`knownIPs.${sanitizedIp}.lastSeen`]: Date.now(),
          [`knownIPs.${sanitizedIp}.accounts`]: FieldValue.arrayUnion(uid),
        });
      await db.collection('watchlist_alerts').add({
        type: 'account_linked',
        watchedUID: watchedUserId,
        relatedUID: uid,
        ip,
        action: 'linked',
        details: `Auto-linked "${displayName || uid}" — traded from watched IP`,
        timestamp: FieldValue.serverTimestamp(),
      });
      return;
    }

    // Known watched account — track IP freshness, flag genuinely new IPs
    const knownIPs = watchedData.knownIPs || {};
    if (!knownIPs[sanitizedIp]) {
      await db
        .collection('watchedUsers')
        .doc(watchedUserId)
        .update({
          [`knownIPs.${sanitizedIp}`]: { firstSeen: Date.now(), lastSeen: Date.now(), accounts: [uid] },
        });
      await db.collection('watchlist_alerts').add({
        type: 'new_ip_detected',
        watchedUID: watchedUserId,
        relatedUID: uid,
        ip,
        action: 'flagged',
        details: `Known watched account "${displayName || uid}" seen on new IP`,
        timestamp: FieldValue.serverTimestamp(),
      });
    } else {
      await db
        .collection('watchedUsers')
        .doc(watchedUserId)
        .update({
          [`knownIPs.${sanitizedIp}.lastSeen`]: Date.now(),
          [`knownIPs.${sanitizedIp}.accounts`]: FieldValue.arrayUnion(uid),
        });
    }
  } catch (err) {
    logger.error('trackWatchedIpTrade error:', (err as Error).message);
  }
};
