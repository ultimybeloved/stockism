// Request and response shapes for the Cloud Function callables in src/firebase.ts.
// Each type lists the fields the frontend sends or reads. The backend is the
// source of truth: when a callable's handler changes, update its shape here.

export interface SyncPortfolioResponse {
  newAchievements?: string[];
}

export interface AchievementAlertRequest {
  achievementId: string;
  achievementName: string;
  achievementDescription: string;
}

export interface ClaimPredictionPayoutRequest {
  predictionId: string;
}

export interface ClaimPredictionPayoutResponse {
  won: boolean;
  payout: number;
}

export interface ChargeMarginInterestResponse {
  charged: number;
}

export interface StartDiscordLinkResponse {
  state?: string;
}

export interface SweepDustResponse {
  swept?: number;
  proceeds?: number;
}

/** One stock's outcome in a sellPositions batch. */
export interface SellPositionResult {
  ticker: string;
  ok: boolean;
  shares?: number;
  proceeds?: number;
  error?: string;
}

export interface BuyIPOSharesRequest {
  ticker: string;
  quantity: number;
}

export interface DailyCheckinResponse {
  reward: number;
  newStreak: number;
  ladderTopUpAmount: number;
  totalCheckins: number;
}

export interface BailoutResponse {
  hadCrew?: boolean;
}

export interface CreatePriceAlertRequest {
  ticker: string;
  targetPrice: number;
  direction: 'above' | 'below' | string;
}

export interface SwitchCrewRequest {
  crewId: string;
  isSwitch: boolean;
}

export interface CrewPenaltyResponse {
  totalTaken: number;
  freeSwitch?: boolean;
}

export interface RepayMarginResponse {
  repaid: number;
  remaining: number;
}

export interface PurchasePinRequest {
  action: 'buyPin' | 'buySlot' | 'buyStreakSaver' | 'buyAutopilot' | 'setAutopilot';
  /** setAutopilot: switch Mission Autopilot on or off. */
  on?: boolean;
  pinId?: string;
  slotType?: string;
  /** buyStreakSaver: a key of STREAK_SAVER_PLANS. */
  plan?: string;
}

export interface ClaimMissionRewardRequest {
  missionId: string;
  type: 'daily' | 'weekly';
  reward: number;
}

export interface ClaimMissionRewardResponse {
  newTotal: number;
  /** Shop credit this claim paid (a mission milestone), else 0. */
  credit?: number;
}

export interface RerollMissionsResponse {
  rerollSeed: number;
}

export interface PlaceBetRequest {
  predictionId: string;
  option: string;
  amount: number;
}

export interface EventSharesRequest {
  marketId: string;
  outcome: string;
  shares: number;
}

export interface EventSharesResponse {
  cost?: number;
  refund?: number;
  [key: string]: unknown;
}

export interface GetLeaderboardRequest {
  sortBy: string;
  crew?: string;
}

export interface GetLeaderboardResponse {
  leaderboard?: import('../types').LeaderRow[];
  callerRank?: number | null;
  /** Off-board callers on a net-worth board: net worth needed to pass the next player up. */
  nextGap?: number | null;
}

export interface ExecuteTradeRequest {
  ticker: string;
  action: string;
  amount: number;
  /** Admin only: place the trade on this player's account. */
  actAsUid?: string;
}

export interface ExecuteTradeResponse {
  executionPrice: number;
  priceImpact: number;
  totalCost?: number;
  remainingDailyImpact: number;
  isLastTrade?: boolean;
  shortWarning?: string;
}

export type LadderSide = 'left' | 'right';
export type LadderOutcome = 'odd' | 'even';

export interface PlayLadderRequest {
  startSide: LadderSide;
  bet: LadderOutcome;
  amount: number;
}

export interface PlayLadderResponse {
  rungs: number[];
  result: LadderOutcome;
  won: boolean;
  payout: number;
  newBalance: number;
  currentStreak: number;
}

export interface LadderWithdrawResponse {
  grossAmount?: number;
  totalTax?: number;
  netReceived?: number;
}

/** Which ladder board: net winnings (default), best streak, games played. */
export type LadderBoard = 'net' | 'streak' | 'games';

export interface LadderLeader {
  userId?: string;
  username?: string;
  balance?: number;
  netWinnings?: number;
  bestStreak?: number;
  gamesPlayed?: number;
  wins?: number;
  winRate?: number;
}

export interface LadderLeaderboardResponse {
  board?: LadderBoard;
  leaderboard?: LadderLeader[];
}

/** One suspicious account pair from the alt scan. */
export interface AltScanFinding {
  key: string;
  names?: string[];
  severity?: 'high' | string;
  sharedNetworks?: number;
  exclusiveNetworks?: number;
  sharedTickers?: string[];
  sameCrew?: boolean;
  alreadyBanned?: boolean;
}

export interface AltScanResponse {
  scanned: number;
  candidates: number;
  reported: number;
  dryRun?: boolean;
  findings?: AltScanFinding[];
}

export interface SeasonCoordPlayer {
  uid: string;
  name: string;
  excluded?: boolean;
  /** How many coordination alerts named them this season. */
  flags: number;
  tickers: string[];
  partners: { name: string; n: number }[];
}

// ---- Admin tools ----
// Admin results are shown field-by-field in the admin tabs; each type lists the
// fields code reads, and the index signature covers the rest until those tabs
// are converted.

export interface CashLogEntry {
  id: string;
  at?: number;
  userId?: string;
  displayName?: string;
  memo?: string;
  delta: number;
  [key: string]: unknown;
}

export interface CashLogResponse {
  entries?: CashLogEntry[];
  totals?: { [key: string]: unknown } | null;
}

export interface DropAuditResponse {
  uid: string;
  displayName?: string;
  cash: number;
  totalClaims: number;
  expectedClaims: number;
  excessClaims: number;
  firstClaimDate?: string;
  totalGiftedValue: number;
  claimsByDay: Record<string, number>;
  suspiciousDays: { day: string; count: number }[];
  giftedSharesByTicker: Record<string, { shares: number; price: number; value: number }>;
}

export interface SignupMember {
  uid: string;
  displayName?: string;
  email?: string;
  createdAt?: number;
  hasDiscord?: boolean;
  isBanned?: boolean;
  requiresDiscordLink?: boolean;
  signupIp?: string;
}

export interface SignupCluster {
  key: string;
  count: number;
  members: SignupMember[];
}

export interface SignupReport {
  windowHours: number;
  totalSignups: number;
  clustersByIp: SignupCluster[];
  clustersByDomain: SignupCluster[];
  clustersByGmail: SignupCluster[];
}

/** One row of the 30-day return distribution: everyone, or one size division. */
export interface ReturnDistributionRow {
  id: string;
  label: string;
  min?: number;
  max?: number | null;
  count: number;
  cuts?: Record<string, number | null>;
  median?: number | null;
  positive: number;
  excessCuts?: Record<string, number | null>;
  excessMedian?: number | null;
  beatMarket: number;
}

export interface ReturnDistributionReport {
  overall: Omit<ReturnDistributionRow, 'id' | 'label'>;
  divisions: ReturnDistributionRow[];
  totalDocs: number;
  minBaseline: number;
  marketLast30?: number;
  skipped: { staleWindow: number; noSnapshot: number; belowBaseline: number; bots: number; banned: number };
  grantCoverage?: { exact: number; lowerBound: number; none: number; grantedTotal: number };
}

/** One player as the season dry run would score them. */
export interface DryRunPlayer {
  uid: string;
  name: string;
  division: string;
  returnPercent: number;
  excess: number;
  beatWeeks: number;
  weeks: number;
  peakConcentration: number;
  tier: string | null;
}

export interface SeasonDryRunReport {
  weeks: number;
  reports: number;
  from?: string;
  to?: string;
  players?: number;
  marketPercent?: number;
  belowFloor?: number;
  divisions?: { id: string; label: string; players: number; platinum: number; diamond: number }[];
  tierCounts: Record<string, number>;
  scored: DryRunPlayer[];
}

/** One player's trading in the ticker under diagnosis. */
export interface DiagnosticUser {
  uid: string;
  displayName: string;
  isBot?: boolean;
  totalTrades: number;
  sharesBought: number;
  sharesSold: number;
  sharesShorted: number;
  sharesCovered: number;
  cashSpent: number;
  cashReceived: number;
  cashFromShorts: number;
  cashToCover: number;
  netCashFlow: number;
  currentCash: number;
  currentHoldings: number;
  giftedShares: number;
}

export interface TickerDiagnosticResponse {
  summary: {
    ticker: string;
    totalTrades: number;
    totalUsers: number;
    priceAtStart: number;
    currentPrice: number;
    priceInflation: number;
    totalCashOut: number;
    cashIntoOtherStocks: number;
  };
  users: DiagnosticUser[];
  rippleByTicker: { ticker: string; amount: number }[];
  userRipples?: Record<string, { spentOnOtherStocks: number; shroProfit: number; breakdown: Record<string, number> }>;
}

export interface TickerRecoveryRequest {
  ticker: string;
  startTimestamp: number;
  rollbackToTimestamp: number;
  dryRun: boolean;
}

export interface TickerRecoveryResponse {
  totalClawedBack: number;
  totalUnrecoverable?: number;
  priceReset: { from: number; to: number };
  historyRewrite?: { keptEntries: number; removedEntries: number };
  clawbacks: {
    uid: string;
    displayName: string;
    previousCash: number;
    newCash: number;
    actualClawback: number;
    wasFloored?: boolean;
  }[];
  holdersAffected: { uid: string; displayName: string; holdings: number; valueDrop: number }[];
}

/** One flagged push a player traded in, and what it made them. */
export interface CoordPush {
  ticker: string;
  days: string[];
  lockedIn: number;
  gainSince: number;
  trades: number;
}

export interface CoordProfitResponse {
  suggested: number;
  pushes: CoordPush[];
  preview?: CoordRemovalPreview | null;
  preferTickers?: string[];
}

/** What removing an amount would take (or took): shares first, then cash, then margin debt. */
export interface CoordRemovalPreview {
  amount?: number;
  shares: { ticker: string; shares: number }[];
  fromCash: number;
  toDebt: number;
  equityRatioAfter: number;
  marginCallLine: number;
}

export interface RemoveCoordProfitRequest {
  uid: string;
  amount: number;
  memo?: string;
  preview?: boolean;
  preferTickers?: string[];
}

export interface SpikeVictim {
  userId: string;
  displayName: string;
  currentCash?: number;
  correctedCash?: number;
  isBankrupt?: boolean;
  tookBailout?: boolean;
  reason?: string;
  totalTrades?: number;
  bankruptAt?: number;
  holdingsCount?: number;
  holdingsToRestore?: Record<string, number>;
  trades?: {
    action?: string;
    ticker?: string;
    shares?: number;
    price?: number;
    cashBefore?: number;
    cashAfter?: number;
    pnl?: number;
    timestamp?: number;
  }[];
}

export interface SpikeRepairRequest {
  mode: 'scan' | 'repair' | 'repairAll' | 'diagnose';
  userId?: string;
  userIds?: string[];
  victims?: SpikeVictim | SpikeVictim[];
}

/** One player's diagnosis from the spike-repair tool. */
export interface SpikeDiagnosis {
  userId: string;
  success?: boolean;
  error?: string;
  displayName?: string;
  cash?: number;
  portfolioValue?: number;
  isBankrupt?: boolean;
  bankruptAt?: number;
  lastBailout?: number;
  holdings?: Record<string, number>;
  shorts?: Record<string, number | { shares?: number }>;
  totalTrades?: number;
  recentTrades?: {
    action?: string;
    ticker?: string;
    amount?: number;
    price?: number;
    cashBefore?: number;
    cashAfter?: number;
    pnl?: number;
    timestamp?: number;
  }[];
}

export interface SpikeRepairResponse {
  victims?: SpikeVictim[];
  results?: SpikeDiagnosis[];
}

export interface PreflightCheck {
  id: string;
  label: string;
  pass: boolean;
  detail?: string;
}

/** What renameTicker returns from a dry run, an execute, or a resume. */
export interface RenameTickerRequest {
  oldTicker: string;
  newTicker: string;
  mode: 'dryRun' | 'execute' | 'resume' | 'abort';
}

export interface RenameTickerResponse {
  success?: boolean;
  paused?: boolean;
  nextPhase?: string;
  alreadyComplete?: boolean;
  dryRun?: boolean;
  blocked?: boolean;
  oldTicker?: string;
  newTicker?: string;
  breakdown?: Record<string, number>;
  notRewritten?: string[];
  checks?: PreflightCheck[];
  [key: string]: unknown;
}

/** market/renameJournal: progress of the rename in flight, if any. */
export interface RenameJournal {
  old?: string;
  new?: string;
  status?: string;
  lastError?: string;
  phases?: Record<string, { status?: string; done?: number }>;
}

export interface AdminSetCashRequest {
  userId: string;
  mode: 'add' | 'subtract' | 'set';
  amount: number;
  memo: string;
}

export interface IpoAnnouncementRequest {
  ticker: string;
  characterName: string;
  ipoPrice: number;
  postIpoPrice: number;
  startsAt: number;
  endsAt: number;
  totalShares: number;
  maxPerUser: number;
}

export interface DividendRunResponse {
  usersPaid: number;
  usersConsidered: number;
  totalPaid?: number;
  [key: string]: unknown;
}

export interface FixCliffsResponse {
  tickersFixed: number;
  tickersSkipped: number;
  fixed?: { ticker: string; percentChange: number }[];
}

export interface SplitStockRequest {
  ticker: string;
  ratio: number;
  mode: 'dryRun' | 'execute' | 'resume' | 'abort';
}

export interface SplitStockResponse {
  ticker?: string;
  ratio?: number;
  priceNow?: number;
  dryRun?: boolean;
  blocked?: boolean;
  success?: boolean;
  paused?: boolean;
  nextPhase?: string;
  alreadyComplete?: boolean;
  breakdown?: { holders: number; shorts: number; limitOrders: number; priceAlerts: number; trades: number };
  checks?: PreflightCheck[];
  [key: string]: unknown;
}

export interface StartSeasonResponse {
  preseason?: boolean;
  number?: number;
  name: string;
  playersPinned: number;
  [key: string]: unknown;
}

export interface EndSeasonResponse {
  tierCounts?: Record<string, number>;
  totalScored: number;
  awarded: number;
}

export interface SeasonCheckpointResponse {
  ran: boolean;
  weeks?: number;
  scored?: number;
  promoted?: number;
  reason?: string;
}

/** Shape-only results the admin tabs render; fields typed as the tabs convert. */
export type AdminReport = { [key: string]: unknown };

/** watchlist/{uid}: a player under watch, with their known alts and addresses. */
export interface WatchedUser {
  id: string;
  displayName: string;
  reason?: string;
  maxAccountsPerIP: number;
  linkedAccounts: { uid: string; displayName?: string; linkedVia: string; ip?: string }[];
  knownIPs: Record<string, { accounts?: string[] }>;
}

/** watchlist_alerts/{id}. */
export interface WatchlistAlert {
  id: string;
  type: string;
  severity?: string;
  details: string;
  timestamp?: number;
  reviewed?: boolean;
}

export interface WatchlistResponse {
  watchedUsers?: WatchedUser[];
  alerts?: WatchlistAlert[];
}

/** getIpTrackingHealth: whether the anti-alt defenses are firing. */
export interface IpHealthReport {
  signupIpCoverage: { coveragePercent: number; missingIp: number; realUsers: number };
  ipTracking: {
    accountsPerIpHistogram: Record<string, number>;
    trackedIPs: number;
    totalTombstones: number;
    multiAccountIPs: { ip: string; liveAccounts: number; deletedAccounts: number }[];
  };
  alertsLast30d: { total: number; byType: Record<string, number> };
  discordWall: { pending: number; lifted: number };
}

/** adminNameUnnamed: the names planned (dry run) or written. */
export interface NameUnnamedResponse {
  dryRun: boolean;
  plan: { uid: string; from: string | null; to: string; source: 'discord' | 'random' }[];
  applied: number;
  skipped: { uid: string; reason: string }[];
}

export interface AuditUsernamesResponse {
  reservationsWritten: number;
  usersUpdated: number;
  conflicts: unknown[];
}

/** One market backup in Cloud Storage. */
export interface BackupFile {
  name: string;
  created: string;
  size: number;
}

export interface ReconstructHistoryResponse {
  usersProcessed?: number;
  usersSkipped?: number;
  totalPointsWritten?: number;
  errors?: number;
  done?: boolean;
  nextCursor?: string | null;
}

/** What the manual-trigger callables for scheduled jobs return. */
export interface JobResult {
  success?: boolean;
  error?: string;
}

export interface CrewRankingsResponse {
  multipliers?: Record<string, number>;
  configured?: boolean;
  problems?: string[];
  configuredCount?: number;
  added?: number;
  removed?: number;
}

export interface DiscordChannel {
  id: string;
  name?: string;
  [key: string]: unknown;
}

export interface DiscordMessagePayload {
  channelId: string;
  channelName: string;
  label: string;
  content: string;
  embed: import('../features/admin/utils/discordDraft').DraftEmbed | null;
  buttons: import('../features/admin/utils/discordDraft').DraftButton[];
  allowMentions: boolean;
}

/** A tracked bot message as the server returns it. */
export type TrackedDiscordMessage = import('../features/admin/utils/discordDraft').StoredDiscordMessage & {
  messageId?: string;
  imported?: boolean;
  channelName?: string;
  updatedAt?: number;
  [key: string]: unknown;
};

/** searchPlayers: one leaderboard search result. */
export interface PlayerSearchResult {
  displayName: string;
  crew: string | null;
  isPublic: boolean;
  /** Shown for everyone, the same number the boards show. */
  netWorth: number;
}

/**
 * getPublicProfile. Every profile opens; when `isPublic` is false the holdings,
 * shorts, chart and trading stats come back empty.
 */
export interface PublicProfile {
  displayName: string;
  crew: string | null;
  isCrewHead: boolean;
  crewHeadColor: string | null;
  displayCrewPin: boolean | null;
  displayedAchievementPins: string[];
  displayedShopPins: string[];
  activeCosmetics: import('../types').ActiveCosmetics | null;
  /** Checked style choices (rules/cosmetics cleanCosmeticStyle). */
  cosmeticStyle?: import('../rules/cosmetics').CosmeticStyle;
  /** Only a title the server granted; never the raw client-written one. */
  title: import('../types').SeasonTitle | null;
  /** Bull / Bear frame direction; null unless that frame is worn. */
  frameTrend?: 'up' | 'down' | null;
  /** Flair crew id, checked against `crew` by the server. */
  flairCrew?: string | null;
  portfolioValue: number;
  holdingsCount: number;
  rank: number | null;
  crewRank: number | null;
  holdingTickers: string[];
  /** What the equipped profile background draws (Your Chart, Ticker Wall). */
  profileBgData?: import('../shared/components/cosmetics/ProfileBackground').ProfileBgData | null;
  topHoldings: string[];
  shortTickers: string[];
  portfolioHistory: { timestamp: number; value: number }[];
  /** Only filled in when an admin is looking. */
  adminData: import('../features/profile/components/ProfileAdminPanel').ProfileAdminData | null;
  achievements: string[];
  /** False: holdings, shorts, chart and stats are hidden (empty or zero). */
  isPublic: boolean;
  /** Trophy ids (rules/trophies), still-owned only, in the player's order. */
  trophyCase: string[];
  /** Labels for the season titles in the case, by title id. */
  trophyTitles: Record<string, string>;
  /** Longest reign as a crew head, or null if never one. */
  headReign: import('../rules/trophies').CrewHeadBest | null;
  stats: {
    totalTrades: number;
    predictionWins: number;
    totalCheckins: number;
    checkinStreak: number;
    peakPortfolioValue: number;
    /** A serialized Firestore Timestamp ({_seconds}) or a millisecond time. */
    createdAt: { _seconds: number } | number | null;
  };
}

/** One player on the season board. */
export interface SeasonStandingEntry {
  userId: string;
  displayName: string;
  division: string;
  returnPercent: number;
  excess: number;
  tier?: string | null;
  projectedTier?: string | null;
}

/** A size division on the board, with its player count and top-tier places. */
export type SeasonBoardDivision = import('../constants/seasons').SeasonDivision & {
  players: number;
  platinum: number;
  diamond: number;
};

export interface SeasonStandingsResponse {
  active: boolean;
  name?: string;
  number?: number;
  preseason?: boolean;
  preseasons?: number;
  rules?: Partial<import('../constants/seasons').SeasonRules>;
  weeks?: number;
  totalScored?: number;
  marketPercent?: number;
  divisions?: SeasonBoardDivision[];
  entries: SeasonStandingEntry[];
}

export interface CreateLimitOrderRequest {
  ticker: string;
  /** 'BUY' | 'SELL' | 'STOP_LOSS'; the backend rejects anything else. */
  type: string;
  shares: number;
  limitPrice: number;
  allowPartialFills: boolean;
}

export interface CreateLimitOrderResponse {
  success: boolean;
  orderId: string;
}

export interface CreatePreMarketOrderRequest {
  ticker: string;
  action: 'buy' | 'sell';
  shares: number;
  allowPartialFills: boolean;
}

export interface GiftLogEntry {
  id: string;
  at: number | null;
  fromUid: string;
  fromName: string | null;
  toUid: string;
  toName: string | null;
  itemName: string;
  price: number;
  value: number;
  /** Reasons the two accounts may be the same person. Empty when nothing ties them. */
  flags: string[];
}

export interface GiftLogResponse {
  entries?: GiftLogEntry[];
}

/** One admin action from adminListLog: what it was before and what it became. */
export interface AdminLogEntry {
  id: string;
  at: number | null;
  action: string;
  by: string | null;
  uid: string | null;
  name: string | null;
  before: unknown;
  after: unknown;
  detail: Record<string, unknown> | null;
}

export interface AdminLogResponse {
  success: boolean;
  entries: AdminLogEntry[];
}

/** openHolidayDoor: what one door paid. */
export interface HolidayDoorResult {
  day: number;
  tickets: number;
  pirate: boolean;
  paid: { kind: string; label: string; amount?: number; picks?: { ticker: string; shares: number }[] }[];
}
