// Paying one prize to one player, once. Used by Discord giveaways
// (admin/giveawayCore) and the holiday raffle (events/holidayRaffle). The
// caller names the payout mark: if it exists the prize was paid already and
// nothing happens, otherwise the prize and the mark are written in one
// transaction, so a draw that runs twice never pays twice.
import { randomInt } from 'crypto';
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { COSMETIC_CATALOG } from './constants';
import { CHARACTERS } from './characters';
import { PIN_COLLECTIONS, SHOP_PINS } from './crews';
import { grantedValueUpdate } from './equity';
import { recordLedger } from './ledger';
import { ownEntry } from './lookup';
import { prizeLabel, type GiveawayPrize } from './rules/giveaways';
import { shareGrantUpdates, type ShareGrant } from './shareGrants';

const db = admin.firestore();

const nameOf = (id: string) => ownEntry(COSMETIC_CATALOG, id)?.name ?? ownEntry(PIN_COLLECTIONS, id)?.name;
export const prizeWords = (p: GiveawayPrize) => prizeLabel(p, nameOf);

const pick = <T>(xs: T[]) => xs[randomInt(0, xs.length)]!;

/**
 * A Pirate Token's shares: one of every stock and ETF that trades right now
 * (launched, with a live price). Dead characters still trade, so they count.
 */
export function pirateTokenGrants(prices: Record<string, number>, launchedTickers: string[]): ShareGrant[] {
  return CHARACTERS.filter((c) => !c.ipoRequired || launchedTickers.includes(c.ticker))
    .filter((c) => (prices[c.ticker] ?? 0) > 0)
    .map((c) => ({ ticker: c.ticker, shares: 1, price: prices[c.ticker] }));
}

/** Reads the market inside `tx` and returns a Pirate Token's grants. */
export async function readPirateTokenGrants(tx: admin.firestore.Transaction) {
  const market = (await tx.get(db.collection('market').doc('current'))).data() || {};
  return pirateTokenGrants(market.prices || {}, market.launchedTickers || []);
}

export interface PrizeEntry {
  /** Ledger type, e.g. giveaway_prize or holiday_raffle. */
  type: string;
  ref: string;
  detail: Record<string, unknown>;
}

/**
 * Applies one prize inside the caller's transaction. Books the ledger entries
 * through `tx` and RETURNS the user-doc update instead of writing it, so a
 * caller paying several things at once (a holiday door) makes one update and
 * no write overwrites another. `user` is a working copy: its cash and
 * shopCredit are moved forward so the next prize starts from the new balance.
 * `pirate` must be the market read (readPirateTokenGrants) for a Pirate Token.
 */
export function applyPrize(
  tx: admin.firestore.Transaction,
  uid: string,
  user: Record<string, any>, // eslint-disable-line @typescript-eslint/no-explicit-any
  prize: GiveawayPrize,
  entry: PrizeEntry,
  pirate: ShareGrant[] | null = null,
): { updates: Record<string, unknown>; said: string; paid: Record<string, unknown> } {
  const { type, ref, detail } = entry;
  const updates: Record<string, unknown> = {};
  let credit = 0;
  let said: string;
  let paid: Record<string, unknown> = { ...prize };
  if (prize.kind === 'cash') {
    const after = (user.cash || 0) + prize.amount;
    user.cash = after;
    user.grantedValue = (user.grantedValue || 0) + prize.amount;
    // Free money: booked so percent-return boards can net it out.
    Object.assign(updates, { cash: after }, grantedValueUpdate(prize.amount));
    recordLedger(tx, { uid, type, amount: prize.amount, cashAfter: after, ref, detail });
    said = prizeWords(prize);
  } else if (prize.kind === 'credit') {
    credit = prize.amount;
    said = prizeWords(prize);
  } else if (prize.kind === 'pirate') {
    if (!pirate) throw new Error('applyPrize: a Pirate Token needs the market read');
    const grant = shareGrantUpdates(user, pirate);
    Object.assign(updates, grant.updates);
    for (const g of pirate)
      user.holdings = { ...(user.holdings || {}), [g.ticker]: (user.holdings?.[g.ticker] || 0) + g.shares };
    recordLedger(tx, {
      uid,
      type,
      account: 'shares',
      amount: grant.grantedMarketValue,
      ref,
      detail: { ...detail, pirateToken: true, stocks: pirate.length },
    });
    paid = { ...prize, stocks: pirate.length, value: grant.grantedMarketValue };
    said = prizeWords(prize);
  } else if (prize.kind === 'cosmetic') {
    const price = COSMETIC_CATALOG[prize.cosmeticId]?.price || 0;
    if ((user.ownedCosmetics || []).includes(prize.cosmeticId)) {
      // Already owned: the item's shop price as credit instead, so the win still counts.
      credit = price;
      said = `${prizeWords({ kind: 'credit', amount: price })} (you already had ${prizeWords(prize)})`;
    } else {
      updates.ownedCosmetics = FieldValue.arrayUnion(prize.cosmeticId);
      recordLedger(tx, { uid, type, account: 'cosmetics', amount: price, ref: prize.cosmeticId, detail });
      said = prizeWords(prize);
    }
  } else {
    // A random pin from the collection, one they don't own if there is one.
    const pins = (ownEntry(PIN_COLLECTIONS, prize.collection)?.pins || []).filter((p) => ownEntry(SHOP_PINS, p));
    if (!pins.length) throw new Error(`prize ${ref}: pin collection ${prize.collection} is empty`);
    const owned: string[] = user.ownedShopPins || [];
    const fresh = pins.filter((p) => !owned.includes(p));
    const pin = SHOP_PINS[pick(fresh.length ? fresh : pins)]!;
    paid = { ...prize, pinId: pin.id };
    if (fresh.length) {
      updates.ownedShopPins = FieldValue.arrayUnion(pin.id);
      recordLedger(tx, { uid, type, account: 'cosmetics', amount: pin.price, ref: pin.id, detail });
      said = `the ${pin.name} pin`;
    } else {
      // They own the whole set: that pin's price as credit instead.
      credit = pin.price;
      said = `${prizeWords({ kind: 'credit', amount: pin.price })} (you already had every pin in the set)`;
    }
  }
  if (credit > 0) {
    const after = (user.shopCredit || 0) + credit;
    user.shopCredit = after;
    updates.shopCredit = after;
    recordLedger(tx, { uid, type, account: 'credit', amount: credit, cashAfter: after, ref, detail });
  }
  return { updates, said, paid };
}

/**
 * Pays `prize` to `uid` unless `markRef` exists, and writes the mark. Returns
 * the prize in words for the winner's message, or false if already paid.
 */
export async function payPrize(
  uid: string,
  prize: GiveawayPrize,
  markRef: admin.firestore.DocumentReference,
  entry: PrizeEntry,
): Promise<string | false> {
  const userRef = db.collection('users').doc(uid);
  return db.runTransaction(async (tx) => {
    const [userSnap, mark] = await Promise.all([tx.get(userRef), tx.get(markRef)]);
    if (mark.exists || !userSnap.exists) return false;
    // Reads before writes: the Pirate Token needs the market.
    const pirate = prize.kind === 'pirate' ? await readPirateTokenGrants(tx) : null;
    const { updates, said, paid } = applyPrize(tx, uid, { ...userSnap.data() }, prize, entry, pirate);
    if (Object.keys(updates).length) tx.update(userRef, updates);
    tx.set(markRef, { prize: paid, at: FieldValue.serverTimestamp() });
    return said;
  });
}
