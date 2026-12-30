// Shared domain types for the frontend. These describe the Firestore documents
// the app reads (market/current, users/{uid}, ...) and the shapes passed between
// hooks and components. Fields are added here as files are converted; anything
// not listed yet is reachable through the index signatures on the doc types.
import type { HoldingCohort } from '../characters';
import type { DailyProgress, WeeklyProgress } from '../utils/missionProgress';
import type { SeasonBaseline, SeasonWeekRecord } from '../utils/seasonWeeks';
import type { WelcomeStreakState } from '../rules/welcome';
import type { WeeklyRecap } from '../rules/weeklyRecap';

/** users/{uid}.seasonBaseline: the player's numbers when the season pinned them. */
export interface SeasonBaselineDoc extends SeasonBaseline {
  seasonId?: string;
  index?: number;
  granted?: number;
  ladderFlow?: number;
  grantedDays?: number;
  predictionFlow?: number;
}

/** market/season. */
export interface SeasonDoc {
  id: string;
  status: string;
  startedAt: number;
  indexAtStart?: number;
  number?: number;
  preseason?: boolean;
  preseasons?: number;
  rules?: Partial<import('../constants/seasons').SeasonRules>;
  name?: string;
  playersPinned?: number;
  checkpointWeeks?: unknown[];
  lastCheckpointAt?: number;
  endedAt?: number;
  [key: string]: unknown;
}

export type Ticker = string;

/** Anything we store as a time: Firestore Timestamp, epoch ms, or ISO string. */
export type TimestampLike =
  | number
  | string
  | Date
  | { toMillis: () => number; toDate?: () => Date; seconds?: number }
  | { toDate: () => Date; seconds?: number }
  | { seconds: number; nanoseconds?: number }
  | null
  | undefined;

export type PriceMap = Record<Ticker, number>;

export interface PricePoint {
  timestamp: number;
  price: number;
  [key: string]: unknown;
}

export type PriceHistory = Record<Ticker, PricePoint[]>;

/** ticker -> share count. Used for holdings and shorts. */
export type ShareMap = Record<Ticker, number>;

/** One of a player's named watchlists (features/market/utils/watchlists.ts). */
export interface Watchlist {
  id: string;
  name: string;
  tickers: Ticker[];
}

export type TradeAction = 'buy' | 'sell' | 'short' | 'cover';

/** users/{uid}.shorts[ticker]. Legacy (pre-v2) shorts have no `system`. */
export interface ShortPosition {
  shares: number;
  costBasis?: number;
  entryPrice?: number;
  margin?: number;
  system?: string;
  [key: string]: unknown;
}

export type ShortMap = Record<Ticker, ShortPosition>;

/** One fill in the rolling 24h per-ticker trade log. */
export interface TradeLogEntry {
  ts: number;
  shares?: number;
  impact?: number;
}

/** A share lockup (IPO or margin) that blocks selling until `until`. */
export interface ShareLock {
  shares?: number;
  until?: number;
}

export interface ActiveCosmetics {
  nameColor?: string | null;
  rowGlow?: string | null;
  rowBackdrop?: string | null;
  rowFrame?: string | null;
  /** Only the wearer ever sees it (null or missing = Standard). */
  holdingMark?: string | null;
  profileBg?: string | null;
}

export interface SeasonTitle {
  id: string;
  text: string;
}

/** One entry in a user's legacy transactionLog (kept for admin analytics). */
export interface LoggedTransaction {
  type: string;
  ticker?: string;
  timestamp: number;
  shares?: number;
  amount?: number;
  pricePerShare?: number;
  price?: number;
  entryPrice?: number;
  totalCost?: number;
  totalRevenue?: number;
  marginRequired?: number;
  cashBack?: number;
  cashBefore?: number;
  cashAfter?: number;
  profitPercent?: number;
  totalProfit?: number;
  bonus?: number;
  option?: string;
  priceImpact?: number;
  newPrice?: number;
  profit?: number;
}

/** users/{uid}.bets[predictionId]. */
export interface UserBet {
  option?: string;
  outcome?: string;
  amount: number;
  placedAt?: number;
  question?: string;
  paid?: boolean;
  payout?: number;
  /** The question was canceled and the stake went back. */
  refunded?: boolean;
  [key: string]: unknown;
}

/** users/{uid}.dailyMissions[date] / weeklyMissions[weekId]. */
export interface MissionDayState {
  claimed?: Record<string, boolean>;
  [key: string]: unknown;
}

/** users/{uid}. Only the fields typed code reads so far are listed. */
export interface UserData {
  displayName?: string;
  /** Pre-2026 accounts only; displayName replaced it. */
  username?: string;
  cash?: number;
  /** Spendable only in the shop (rules/shop). Server-written only. */
  shopCredit?: number;
  holdings?: ShareMap;
  costBasis?: Record<Ticker, number>;
  shorts?: ShortMap;
  marginEnabled?: boolean;
  marginUsed?: number;
  marginCallAt?: TimestampLike;
  peakPortfolioValue?: number;
  totalCheckins?: number;
  /** Recruiting rewards (rules/recruiting): recruits still earning it, and paid for. Server-written. */
  recruiting?: { pending?: number; paid?: number };
  totalTrades?: number;
  totalMissionsCompleted?: number;
  /** Lifetime profit from non-crew characters (NPC Lover). */
  npcProfit?: number;
  createdAt?: TimestampLike;
  achievements?: string[];
  bets?: Record<string, UserBet>;
  transactionLog?: LoggedTransaction[];
  isBot?: boolean;
  botPersonality?: string;
  botCrew?: string;
  activeLoan?: { principal?: number; [key: string]: unknown } | null;
  discordId?: string | null;
  discordUsername?: string | null;
  /** The /welcome week's progress (server-written). */
  welcomeStreak?: WelcomeStreakState;
  /** 12 Days of Stockism (rules/holidayEvent). Server-written. */
  holiday2026?: { opened?: Record<string, number>; tickets?: number; pirateTokens?: number };
  /** Sell-back value of open long-term market positions (server-written). */
  eventPositionsValue?: number;
  lastSyncedAt?: TimestampLike;
  lastMarginInterestCharge?: number;
  ipoPurchases?: Record<Ticker, number>;
  watchlist?: Ticker[];
  watchlists?: Watchlist[];
  drip?: Record<Ticker, boolean>;
  crewSwitchCooldown?: number;
  ladderTutorial2Completed?: boolean;
  eventPositions?: Record<string, EventPosition>;
  isPublic?: boolean;
  nameChangedAt?: TimestampLike;
  /** Name changes with no cost or cooldown, handed out with an assigned name. */
  freeNameChanges?: number;
  displayedAchievementPins?: unknown;
  displayedShopPins?: unknown;
  displayCrewPin?: boolean;
  /** Flair crew id (rules/flairCrews); only counts while it belongs to `crew`. */
  flairCrew?: string | null;
  predictionWins?: number;
  portfolioValue?: number;
  /** Reference points for the 24h / 7d / 30d change. */
  portfolioSnapshot24h?: PortfolioSnapshot;
  portfolioSnapshot7d?: PortfolioSnapshot;
  portfolioSnapshot30d?: PortfolioSnapshot;
  grantedValue?: number;
  grantedDays?: number;
  ladderFlowValue?: number;
  predictionFlowValue?: number;
  seasonBaseline?: SeasonBaselineDoc;
  seasonMargin?: { seasonId?: string; dd?: number; amount?: number; at?: number };
  seasonTier?: { seasonId?: string; tier?: string };
  seasonActiveWeeks?: { seasonId?: string; weeks?: number };
  seasonWeeks?: SeasonWeekRecord[];
  seasonTopTierExclusion?: { seasonId?: string };
  ownedShopPins?: string[];
  isCrewHead?: boolean;
  holdingCohorts?: Record<Ticker, HoldingCohort>;
  dailyMissions?: Record<string, MissionDayState & DailyProgress>;
  weeklyMissions?: Record<string, MissionDayState & WeeklyProgress & { rerolled?: boolean; rerollSeed?: number }>;
  /** Last week's Weekly Slip summary, written at the Thursday reopen. */
  weeklyRecap?: WeeklyRecap;
  checkinStreak?: number;
  /** Best check-in streak ever reached. */
  maxCheckinStreak?: number;
  crewLockouts?: Record<string, number>;
  /** Id of the free-switch event this player already used their free switch in. */
  freeCrewSwitchUsed?: string;
  darkMode?: boolean;
  isBankrupt?: boolean;
  colorBlindMode?: boolean;
  tickerTradeHistory?: Record<Ticker, Partial<Record<TradeAction, TradeLogEntry[]>>>;
  ipoLockup?: Record<Ticker, ShareLock>;
  marginLockup?: Record<Ticker, ShareLock>;
  extraAchievementSlot?: boolean;
  extraShopSlot?: boolean;
  /** Streak saver shop perk (rules/economy): server-written only. */
  streakSaverPermanent?: boolean;
  streakSaverUntil?: number;
  /** Mission Autopilot (shop perk): missions are claimed for this player. Server-written. */
  missionAutopilot?: boolean;
  /** The owner switched Mission Autopilot off. Server-written. */
  missionAutopilotOff?: boolean;
  crew?: string | null;
  isAdmin?: boolean;
  activeCosmetics?: ActiveCosmetics;
  /** How the player wears cosmetics that come with a choice (rules/cosmetics). */
  cosmeticStyle?: import('../rules/cosmetics').CosmeticStyle;
  ownedCosmetics?: string[];
  activeTitle?: string | null;
  ownedTitles?: string[];
  titleMeta?: Record<string, string>;
  title?: SeasonTitle;
  lastSynced?: TimestampLike;
  lastActive?: TimestampLike;
  lastTradeTime?: TimestampLike;
  lastCheckin?: TimestampLike;
  [key: string]: unknown;
}

/** One entry in predictions/current.list: a weekly bet pool, or an event market (type 'event'). */
export interface PredictionDoc {
  id: string;
  type?: string;
  question?: string;
  options: string[];
  outcome?: string | null;
  /** Every winning answer, when more than one won. */
  outcomes?: string[];
  resolved?: boolean;
  endsAt?: number;
  /** answer -> cash bet on it. Old predictions used yesPool/noPool instead. */
  pools?: Record<string, number>;
  yesPool?: number;
  noPool?: number;
  reopened?: boolean;
  mayExtend?: boolean;
  allowAdditionalBets?: boolean;
  /** House money seeded into the pools at creation. */
  seedTotal?: number;
  /** Weekly predictions: the chapter they're about (set by the admin who made them). */
  chapter?: number;
  [key: string]: unknown;
}

/** One line in the announcement bar (config/siteMessages.messages). */
export interface SiteMessage {
  id: string;
  text: string;
  link: string;
  tone: string;
  active: boolean;
}

/** A long-term event market: a PredictionDoc priced by the LMSR market maker. */
export interface EventMarketDoc extends PredictionDoc {
  b?: number;
  q?: number[];
  seedQ?: number[];
  opensAt?: number;
  settled?: boolean;
  cancelled?: boolean;
  volume?: number;
}

/** users/{uid}.eventPositions[marketId]: outcome shares held in one event market. */
export interface EventPosition {
  shares: Record<string, number>;
  payout?: number;
  costBasis?: number;
  settled?: boolean;
  [key: string]: unknown;
}

/** users/{uid}.portfolioSnapshot24h etc: the portfolio value at a past moment. */
export interface PortfolioSnapshot {
  timestamp: number;
  value: number;
}

/** One entry in market/ipos.list. */
export interface IPO {
  ticker: string;
  ipoStartsAt: number;
  ipoEndsAt: number;
  sharesRemaining?: number;
  totalShares?: number;
  maxPerUser?: number;
  basePrice: number;
  priceJumped?: boolean;
  [key: string]: unknown;
}

/** One row of a leaderboard. */
export interface LeaderRow {
  userId: string;
  displayName?: string;
  previousDisplayName?: string | null;
  /** null if never renamed; a serialized Firestore Timestamp or ms otherwise. */
  nameChangedAt?: { _seconds: number } | number | null;
  portfolioValue?: number;
  marginUsed?: number;
  weeklyGain?: number;
  weeklyGainPercent?: number;
  holdingsCount?: number;
  crew?: string | null;
  isCrewHead?: boolean;
  crewHeadColor?: string;
  isPublic?: boolean;
  activeCosmetics?: ActiveCosmetics;
  cosmeticStyle?: import('../rules/cosmetics').CosmeticStyle;
  title?: SeasonTitle;
  /** Bull / Bear frame direction, set by the server only when that frame is worn. */
  frameTrend?: 'up' | 'down' | null;
  /** Flair crew id, checked against `crew` by the server. */
  flairCrew?: string | null;
  /** Net-worth boards: places moved up since about a day ago (negative = down),
   * null if new to the board, absent until the server has a day of history. */
  rankChange?: number | null;
  /** Recruiters board only: recruits who stuck and were paid for. */
  recruits?: number;
  [key: string]: unknown;
}

/** users/{uid}/priceAlerts/{id}. */
export interface PriceAlert {
  id: string;
  ticker?: string;
  targetPrice?: number;
  direction?: string;
  triggered?: boolean;
  [key: string]: unknown;
}

/** An error thrown by a Firebase callable (or anything else caught). */
export interface CallableErrorLike {
  code?: string;
  message?: string;
}
