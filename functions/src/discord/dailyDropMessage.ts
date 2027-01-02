// What a daily drop claim says back in Discord. Internal module — required by
// discordInteractions and deliberately NOT listed in services.ts.
import { pxe } from '../shared/discordApi';
import type { DropPick } from './dailyDropRoll';

type PriceFor = (p: DropPick) => number;

// Headings for each drop table, in the order they read best.
const DROP_SECTIONS = [
  { group: 'main', label: 'Main pull' },
  { group: 'legendary', label: `${pxe('star')} Legendary bonus` },
  { group: 'bonus', label: 'Bonus shares' },
];

const rolledPrice: PriceFor = (p) => p.currentPrice || 0;
const valueOf = (picks: DropPick[], priceFor: PriceFor) => picks.reduce((sum, p) => sum + p.shares * priceFor(p), 0);

/**
 * A claim's picks split by drop table, then the pulls that paid cash, then the
 * total. `priceFor` differs by caller: the claim shows post-impact prices,
 * "view last claim" the stored ones. Cash is always at the price it was paid.
 */
export function describeDrop(picks: DropPick[], cashPicks: DropPick[], priceFor: PriceFor = rolledPrice) {
  const line = (price: PriceFor) => (p: DropPick) =>
    `**${p.name}** ($${p.ticker}) x${p.shares} ($${(p.shares * price(p)).toFixed(2)})`;
  const sections: string[] = [];
  // Claims made before the tables split have no group tag — show a flat list
  // rather than dropping them out of every section.
  if (picks.some((p) => !p.group)) {
    sections.push(picks.map(line(priceFor)).join('\n'));
  } else {
    for (const { group, label } of DROP_SECTIONS) {
      const rows = picks.filter((p) => p.group === group);
      if (rows.length) sections.push(`**${label}**\n${rows.map(line(priceFor)).join('\n')}`);
    }
  }
  if (cashPicks.length) {
    sections.push(`**Paid in cash** (you're short on these)\n${cashPicks.map(line(rolledPrice)).join('\n')}`);
  }

  const shares = picks.reduce((sum, p) => sum + p.shares, 0);
  const cash = valueOf(cashPicks, rolledPrice);
  const parts: string[] = [];
  if (shares > 0) parts.push(`${shares} share${shares === 1 ? '' : 's'} worth $${valueOf(picks, priceFor).toFixed(2)}`);
  if (cash > 0) parts.push(`$${cash.toFixed(2)} in cash`);
  return { list: sections.join('\n\n'), total: parts.join(' and ') };
}
