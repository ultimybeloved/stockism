import { ACHIEVEMENTS, type Achievement } from '../constants/achievements';

// ============================================
// NOTIFICATION HELPERS (pure — no React, no Firebase)
// Shared by NotificationPanel and NotificationRow.
// ============================================

// Per-type display metadata. `colorKey` maps to a small palette in the row
// component so we never inline duplicate theme strings here.
// Notification types written by the backend (functions/src/shared/helpers.js writeNotification):
// trade, alert, achievement, margin, system, dividend, loyalty.
export interface NotificationMeta {
  icon: string;
  /** Pixel icon (public/pins/ui/) shown instead of the emoji, where one exists. */
  pixel?: string;
  colorKey: string;
  category: string;
}

export interface AppNotification {
  id?: string;
  read?: boolean;
  title?: string;
  type?: string;
  message?: string;
  data?: {
    ticker?: string;
    predictionId?: string;
    marketId?: string;
    breakdown?: object;
    reinvestedBreakdown?: object;
    tiers?: object;
    [key: string]: unknown;
  };
}

/** A notification as stored (users/{uid}/notifications/{id}). */
export interface StoredNotification extends AppNotification {
  id: string;
  createdAt?: import('../types').TimestampLike;
}

export const NOTIFICATION_META: Record<string, NotificationMeta> = {
  trade: { icon: '📈', pixel: 'trade', colorKey: 'green', category: 'Trades' },
  alert: { icon: '🔔', pixel: 'bell', colorKey: 'blue', category: 'Alerts' },
  announcement: { icon: '📢', pixel: 'announce', colorKey: 'blue', category: 'Alerts' },
  margin: { icon: '⚠️', pixel: 'warning', colorKey: 'amber', category: 'Alerts' },
  achievement: { icon: '🏆', pixel: 'medal', colorKey: 'gold', category: 'Rewards' },
  dividend: { icon: '💰', pixel: 'dividend', colorKey: 'emerald', category: 'Rewards' },
  loyalty: { icon: '🎖️', pixel: 'loyalty', colorKey: 'gold', category: 'Rewards' },
  system: { icon: '💵', pixel: 'cash', colorKey: 'violet', category: 'Rewards' },
};

const DEFAULT_META: NotificationMeta = { icon: '📢', pixel: 'announce', colorKey: 'gray', category: 'Rewards' };

export const FILTER_TABS = ['All', 'Trades', 'Alerts', 'Rewards'];

type PixelSet = 'ui' | 'discord' | 'crests';

// Some titles start with an emoji (older ones, and a few writers still add
// one). Those get our pixel version in the icon slot instead.
const TITLE_EMOJI_PIXEL: Record<string, { name: string; set?: PixelSet }> = {
  '🔮': { name: 'crystal' },
  '🎁': { name: 'gift', set: 'discord' },
  '💰': { name: 'cash' },
  '💵': { name: 'cash' },
  '🔱': { name: 'crew_head', set: 'crests' },
  '⚠': { name: 'warning' },
  '🏆': { name: 'trophy' },
  '📈': { name: 'trade' },
  '📢': { name: 'announce' },
  '🔔': { name: 'bell' },
};
const LEADING_EMOJI = /^\s*(\p{Extended_Pictographic})️?\s*/u;

/**
 * The title with any leading emoji taken off, and the pixel icon to show for
 * the row: the emoji's pixel version if we have one, else the type's icon.
 */
export const getNotificationDisplay = (
  notification: AppNotification | null | undefined,
): { title: string; pixel?: string; set?: PixelSet; icon: string } => {
  const meta = getNotificationMeta(notification);
  // Anything about a bet or market gets the crystal ball, whatever its type.
  const data = notification?.data || {};
  const fallback = data.predictionId || data.marketId ? 'crystal' : meta.pixel;
  const raw = notification?.title || '';
  const match = raw.match(LEADING_EMOJI);
  if (!match) return { title: raw, pixel: fallback, icon: meta.icon };
  const swap = TITLE_EMOJI_PIXEL[match[1]!];
  return {
    title: raw.slice(match[0].length),
    pixel: swap?.name || fallback,
    set: swap?.set,
    icon: meta.icon,
  };
};

/**
 * The message to show. An unlock is stored with the achievement's id
 * ("You earned: COLD_BLOODED"), so show its name instead.
 */
export const getNotificationMessage = (notification: AppNotification | null | undefined): string => {
  const id = notification?.data?.achievementId;
  const earned = typeof id === 'string' ? (ACHIEVEMENTS as Record<string, Achievement>)[id] : undefined;
  return earned ? `You earned: ${earned.name}` : notification?.message || '';
};

// Lookup metadata for a notification, falling back to a safe default for any
// unknown/new type so the UI never breaks.
export const getNotificationMeta = (notification: AppNotification | null | undefined): NotificationMeta =>
  NOTIFICATION_META[notification?.type ?? ''] || DEFAULT_META;

// Which filter tab a notification belongs to.
export const getNotificationCategory = (notification: AppNotification | null | undefined): string =>
  getNotificationMeta(notification).category;

// Where clicking a notification should take the user, or null if there's no
// natural destination (e.g. dividends, which expand to show a breakdown instead).
export const getNotificationRoute = (notification: AppNotification | null | undefined): string | null => {
  const data = notification?.data || {};
  if (data.ticker) return `/stock/${data.ticker}`;
  if (data.predictionId || data.marketId) return '/predictions';
  if (data.weeklyRecap) return '/missions';
  if (notification?.type === 'achievement') return '/achievements';
  return null;
};

// True when a notification has extra detail worth expanding inline (used to
// decide whether to show the expand affordance). Dividends carry a per-ticker
// breakdown; long messages are also worth expanding past the 2-line clamp.
export const hasExpandableDetail = (notification: AppNotification | null | undefined): boolean => {
  const data = notification?.data || {};
  if (data.breakdown && Object.keys(data.breakdown).length > 0) return true;
  if (data.reinvestedBreakdown && Object.keys(data.reinvestedBreakdown).length > 0) return true;
  // A loyalty digest only has more to show when several holdings levelled up.
  if (data.tiers && Object.keys(data.tiers).length > 1) return true;
  return (notification?.message || '').length > 90;
};
