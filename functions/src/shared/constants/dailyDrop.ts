// The Discord daily free-stock drop.

// ============================================
// DISCORD DAILY DROP (loot roll in dailyDropRoll.js)
// ============================================
// A normal claim draws from THREE tables. The roster has grown a long cheap
// tail (over a third of it trades under $25), and when one flat pool fed the
// whole roll most days paid out a single share of a $10 character. So the
// cheap end now rides on top of the real pull instead of replacing it:
//
//   CORE table       the actual pull, drawn from the mid tiers. Always pays.
//   BONUS table      cheapest tiers, several shares. Always pays.
//   LEGENDARY table  a slim chance at ONE legendary share. Usually pays nothing.
//   JACKPOT          3% of claims, replaces the core pull with a legendary haul
//
// Tiers come from computeRarityTiers (src/characters.ts), which ranks by LIVE
// price rather than basePrice and re-sorts itself as the market moves. New
// cheap characters therefore route themselves into the bonus table with no
// maintenance here.
//
// Legendary is deliberately absent from the CORE table — a single legendary
// share outvalues a whole good roll, so making it a routine core outcome would
// wreck the predictable everyday payout. The legendary table is how it stays
// reachable anyway: rare, one share, and capped to the cheaper half of the
// tier so the priciest legendaries remain jackpot-exclusive.
//
// Calibrated against live prices 2026-07-31: mean $425/claim, typical $296,
// worst 10% of claims still clear $181. Re-run scripts/sim-daily-drop.cjs
// after changing any weight below.
export const DAILY_DROP_JACKPOT_CHANCE = 0.03; // 3% of claims are jackpots

// How long a posted drop stays claimable. Also bounds the per-user
// claimedDailyStockMessages ledger: a message older than this is refused by the
// expiry check regardless, so entries past the window are pruned rather than
// kept forever.
export const DROP_CLAIM_WINDOW_MS = 72 * 60 * 60 * 1000;
// Discord snowflake epoch (2015-01-01). Message IDs carry their own creation
// time in the high bits, which is how a drop's age is known without storing it.
export const DISCORD_EPOCH_MS = 1420070400000;

// Bonus table — the cheap end of the roster, added to every single claim.
export const DAILY_DROP_BONUS_TIERS = ['common', 'uncommon'];
export const DAILY_DROP_BONUS_SHARE_VALUES = [3, 4, 5, 6, 7];
export const DAILY_DROP_BONUS_SHARE_WEIGHTS = [20, 30, 25, 17, 8];
export const DAILY_DROP_BONUS_VARIETY_VALUES = [1, 2, 3]; // how many different stocks
export const DAILY_DROP_BONUS_VARIETY_WEIGHTS = [30, 45, 25];

// Core table — the main pull. Share counts are per-tier so an epic pull can't
// hand out as many shares as a rare one.
export const DAILY_DROP_CORE_TIER_VALUES = ['rare', 'epic'];
export const DAILY_DROP_CORE_TIER_WEIGHTS = [55, 45];
export const DAILY_DROP_CORE_SHARE_VALUES = { rare: [2, 3, 4], epic: [1, 2, 3] };
export const DAILY_DROP_CORE_SHARE_WEIGHTS = { rare: [35, 40, 25], epic: [35, 45, 20] };
export const DAILY_DROP_CORE_VARIETY_VALUES = [1, 2];
export const DAILY_DROP_CORE_VARIETY_WEIGHTS = [70, 30];

// Legendary table — the third roll on a normal claim, and usually a miss.
// Pays ONE share, drawn from the cheapest slice of the legendary tier, so it
// reads as a lucky bonus rather than a stealth jackpot. On live prices that
// slice is the four legendaries around $350-$400; the $970+ megacaps sit above
// the cut and stay jackpot-only.
export const DAILY_DROP_LEGENDARY_CHANCE = 0.1; // ~1 in 10 normal rolls
export const DAILY_DROP_LEGENDARY_SHARES = 1;
export const DAILY_DROP_LEGENDARY_POOL_FRACTION = 0.5; // cheapest half of the tier

// Most shares of one stock a single claim can pay, after split scaling. The
// split megacaps pay splitFactor shares per pre-split share, so a jackpot's
// 3 pre-split GAP came out as 9 shares (~$14k claim, 2026-12-06). Capped at 4
// on Darth YG's call. Applies to every table, jackpot included.
export const DAILY_DROP_MAX_SHARES: Record<string, number> = { GAP: 4, SHNG: 4, KTAE: 4 };

// A pull the player is short on is swapped for the closest-priced stock they
// aren't, at most this many times its price, or this many dollars above it if
// that is more (the cheapest stocks have no neighbor within the ratio). Without
// the limit, tiny shorts on every cheap stock would turn a handful of bonus
// shares into expensive ones. With no stock in range, the pull pays its value in
// cash instead.
export const DAILY_DROP_SWAP_MAX_PRICE_RATIO = 1.25;
export const DAILY_DROP_SWAP_PRICE_SLACK = 5;

// Jackpot — draws the whole legendary tier, megacaps included.
export const DAILY_DROP_JACKPOT_TIERS = ['legendary', 'epic'];
export const DAILY_DROP_JACKPOT_SHARES_MIN = 6;
export const DAILY_DROP_JACKPOT_SHARES_MAX = 10;
export const DAILY_DROP_JACKPOT_VARIETY_MIN = 3;
export const DAILY_DROP_JACKPOT_VARIETY_MAX = 5;
