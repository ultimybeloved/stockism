# Game rules

How Stockism plays, for players and for anyone changing the economy. The
numbers here describe the live game; the code is the authority if they ever
disagree (`src/rules/`, `src/constants/economy.ts`,
`functions/src/shared/constants/`). Update this file in the same commit as any
rule change.

## The Basics

You sign up with $1,000. Linking a Discord account is a one-time verification step that raises your starting cash to $3,000. Most accounts can trade without it; an account flagged at signup (for example, one sharing a connection with another account) or by an admin must link Discord before it can trade or claim rewards (`requiresDiscordLink`, `checkDiscordWall`). Buying pushes a price up, selling pushes it down, and the market never resets. There are 158 characters and 11 ETFs to trade, most of them crew index funds.

The goal is the highest portfolio value: cash plus holdings, minus anything you borrowed.

---

## How Prices Move

Prices are driven by seven things:

1. **Player trades.** Every trade moves the price using a square root impact model, so a big order costs more per share than a small one. A single trade can move a price at most 5%.
2. **ETF trailing.** The 11 ETFs track their member characters. Trading a member nudges its ETFs, and trading an ETF nudges its members.
3. **Bots.** Every 15 minutes the bot engine moves a handful of stocks a little (at most 2.5% a move, 8 moves a stock a day), more when players are trading and right after the Thursday reopen. Since 2026-10-15 each stock follows a hidden storyline: calm stretches, slow climbs, slow slides, choppy patches and the odd bigger day, each lasting days to weeks. Climbs and slides lean against whatever the bots have already done to that stock and are capped at 35% either way, so over time bots add shape to the charts but never a trend. The storylines are server-only, and bot moves never count as trades.
ETFs follow every automated move on the stocks they hold (bots and the stabilizer), the same way they follow player trades. Linked characters do not: an automated move never drags its linked stocks.

4. **Market maker (the stabilizer).** Runs hourly. If a price has drifted more than 12% from its 7-day average, it nudges it back with a 6-share trade using the same impact math as a real trade. It will not lift a stock that confirmed manipulators bought the bottom of, or push down one they shorted the top of.
5. **Admin adjustments.** Manual price corrections after chapter events. Once an admin sets a price, the market maker and neglect leave that ticker alone for 7 days so they cannot claw the change back. Bots keep it busy with up to 3 small wiggles a day, but their combined effect always stays within 1.5% of the admin's price.
6. **Neglect.** A stock no player has traded for 14 days (only trades of $100 or more count, since 2026-10-31) slides toward a hidden floor through the bot storylines: slides of about 1 to 1.5% a day, flat patches and small bounces, about 0.8% a day on average. Open short interest (25+ shares) freezes the slide, so a short seller cannot farm a guaranteed decline. Before 2026-10-15 this was a flat 1% every day.
7. **The market guard.** Players the admin has confirmed as manipulators are watched by the bot. When their trades move a stock 3% or more within 3 hours, the bot pushes it back toward where they started (at most 3% a run), but only when that costs them: a pump they still hold, or a dump they are short on. If other players opened positions that would profit from the reversal, it stands aside.

Stocks can also be **split** (for example 3-for-1): the price divides, every holder's shares multiply, and nobody's money changes. Earlier chart prices are divided by the same ratio so the line stays comparable, and the chart marks the split day ("3-for-1 split", from `market/splitHistory`).

---

## Features

### Trading

- **Buy and sell** with per-share cost basis tracking and per-lot purchase ages.
- **Short selling.** Fully collateralized: you post the position value dollar for dollar. Shorts on any one ticker are capped at 50% of your portfolio equity, and your total short value cannot exceed your net worth. Both caps use net worth, so margin debt is subtracted first. Positions are force-covered when equity falls under 25%.
- **Margin.** Unlocks after 10 daily check-ins, 35 trades, a $7,500 peak portfolio, and $2,000 in cash. Your borrow limit is a share of your collateral, scaled by your peak portfolio value (25% under $7,500, up to 75% over $30,000). Peak value is net of margin debt, so borrowing never raises it. Holdings count as collateral at the lower of cost basis or market price, so pumping a stock you own does not raise your limit. Interest is 0.5% per day. A margin call fires at 30% equity and forced liquidation at 25%, selling 5% below market.
- **Exit loyalty.** Holding a lot longer makes it cheaper to sell. Sell-side price impact is discounted 10% at 10 days, 25% at 4 weeks, and 40% at 8 weeks. The market still takes the full impact, only your cost is reduced.

### Order Types

- **Market orders** execute instantly at the bid or ask.
- **Limit orders** (buy or sell) sit on the book and fill when the price hits your target. Swept every 15 minutes, 90-day expiry, optional partial fills. A partial-fill buy short on cash fills as many shares as the cash covers at the ask. Pending and partly filled orders can be cancelled.
- **Stop-loss orders** sell automatically if a price drops to your trigger. One that triggers at the Thursday open is priced like every other sale (own impact, exit-loyalty discount).
- **Pre-market orders** queue during the Thursday halt and fill in the reopening auction.
  Queued orders are private. Other players only see each stock's total queued buys and sells (the indicative opening price), never who queued them.

### Crews

There are 10 crews: Allied, Big Deal, Fist Gang, God Dog, Secret Friends, Hostel, White Tiger Job Center, Workers, Kitae Kim's Union, and Yamazaki Syndicate.

- Joining is free. Switching costs 5% of your portfolio and locks you out of the crew you left for 30 days.
- **Free switch event** (`CREW_SWITCH_EVENT` in `src/crews.ts`). While one runs, each player gets one free switch into any of its crews: no penalty, no lockout on the crew left, and a lockout on the destination doesn't block it. The 24h cooldown still applies, and joining from no crew doesn't use it up. Current: the underdog call, until 2026-12-17 21:00 UTC, into Workers or Hostel (Darth YG, 2026-11-14: Workers had no active players and no crew head). The crew picker marks any crew with no head as "Crown open". Before it: the flair crews launch, until 2026-11-03.
- **Underdog bonus.** Crews with fewer active players earn a reward multiplier of up to 2x on all mission and rivalry payouts, recalculated every Thursday reopen from last week's activity.
- **Crew head.** Every Thursday reopen (Monday until 2026-10-22) the biggest net worth (portfolio minus margin debt, since 2026-10-14) among a crew's active members is crowned. Crew totals and weekly gains in the weekly report are net of margin debt too. Four straight weeks earns a dynasty, and taking the crown off a long-reigning head is tracked separately. The crown is cosmetic and pays nothing.
- **Flair crews** (since 2026-10-27). A smaller crew inside your main crew that you can rep, picked in My Look. Its crest takes the place of your crew pin. Free to pick or change any time. From 2026-10-29 the flair missions (Flair Support, Flair Tour) ask for the flair crew's characters, including ones outside the main crew (Allied + Cheonliang gets Sujin Kim). Rankings, the underdog bonus, crew head, the ETF, and the other missions stay with the main crew. The crew-switch screen lists each crew's flair crews. Switching main crew drops the flair, and the pin goes back to the new crew's regular crest. Allied: Burn Knuckles, Ansan Public, Cheonliang, and J High. Big Deal: Back Door. Secret Friends: Gangseo Union and Cheonliang. Hostel: Hostel A and Runaway Fam. Fist Gang: Liberation Training Corps and The Beggars. Workers: Black Workers. Kitae Kim's Union: The Cartel. God Dog, White Tiger Job Center, and Yamazaki Syndicate have none. The list and which characters belong to each live in `src/rules/flairCrews.ts`.
- **Crew Rivalries** (replaced crew missions 2026-10-22). Every Thursday reopen crews are paired 1 vs 1 by last week's active players (a 3-way when the count is odd), never the same opponent two weeks running. A crew's score is the share of its members who finished at least one mission in the crew that week and went on to finish 5. A member who only checked in does not count against the crew. At the next reopen, members who finished 5 get $1,500 if their crew won and $500 if it lost, times the underdog bonus. A tie is a win for both; a 0% crew never wins. The winners' crest glows gold on the leaderboard for the following week (only there since 2026-11-12). Players without a crew are not in Rivalries.

### Missions

Missions 2.0 since 2026-10-22, simplified 2026-10-27 after players found the rules too fiddly. Missions are a way to start earning money to invest. Each one is a trade you made or a percentage of your portfolio you keep, never just owning something:

- **What counts as a trade.** At least 1 whole share, or $50 worth for part of a share (`missionTradeCounts`). Shares can be bought down to 0.01, so without a floor a 5-cent buy would finish a mission. Nothing has to be kept, and sells count on any shares. Until 2026-10-27 a trade had to be 1% of net worth ($50 to $500), buys had to be kept until the claim, and sells counted only on shares held a day; records from before then still count under those rules.
- **The week** runs from the Thursday reopen (21:00 UTC) to the next one. The halt hours belong to the week that is ending. Daily missions still reset at 00:00 UTC. The first week is 2026-10-22: between the deploy and that reopen no weekly mission can be claimed or rerolled (`FIRST_MISSION_WEEK_ID`), since that week's claims were recorded on the old Monday week.
- **Daily:** 3 a day, picked by date and crew, $75 to $125 each: Crew Support, Rival Trader, Underdog Investor (under $20), Spread Out (3 different stocks), Profit Taker (sold above your average cost), Cut Your Losses (sold below cost), Short Seller (open a short), Covered (close a short), Basket Buyer (an ETF), Buy the Dip (paid under the last 21:00 UTC daily close, `market/current.dayClosePrices`), Ride the Wave (paid over that close), Blue Chip (a Legendary or Epic stock at current prices), and from 2026-10-29 Flair Support (a stock from your flair crew, $100) and Crew Fund (your crew's ETF, $100). Bargain Hunter left on 2026-10-29 (merged into Buy the Dip). Until then Covered went only to players holding a short opened before that UTC day. Crew Majority was retired on 2026-10-24 and Order Filled (a limit order fill) on 2026-10-25.
- **Weekly:** Opening Bell plus one of Trading Streak (trades on 5 days, $600), Daily Grinder (5 check-ins, $500; 7 until 2026-10-27), Crew Maximalist (80%+ in your crew, $600), Portfolio Builder (15%+ growth, $750), Beat the Market (growth above zero and above the index's move this week, $600), Shopping Spree (5 stocks bought this week, $500), Mission Machine (10 daily missions claimed this week, $600), Fortune Teller (any prediction bet or Futures buy, $500), Dip Collector (3 stocks bought 10%+ under the week-open price, $600), and from the 2026-10-29 week Steady Climber (5%+ growth, $400), Crew Tour (stocks from 3 different crews, $500), and Flair Tour (3 different stocks from your flair crew, or all of a smaller one, $600). Buy and Hold and Diversified left with the 2026-10-29 week.
- **"This week" price moves** (Dip Collector, and the daily down 5%+ / up 5%+ buys) count from the prices when the chapter halt began (`market/callBaseline`, 13:00 UTC), not the reopen, so the chapter review's changes count toward the week they open (`weekMovePrices`, 2026-10-22). A lock older than a day falls back to the reopen prices.
- **Opening Bell** ($500) is every week's first mission: an order that filled in the opening auction that started the week, or any buy or sell in the first 24 hours after the reopen (`inOpeningDay`, added 2026-10-22, Darth YG: a 25-minute window was too easy to miss). Either way, any buy or sell of 1 share or $50 counts. The auction fills at 20:56 UTC, minutes before the week starts, so its fills are credited to the new week (`auctionWeekId`) and the mission is always on the board before anyone queues an order. Miss both and that week's Opening Bell can't be finished.
- **The weekly Call was removed before launch** (2026-10-20, Darth YG). Its 13:00 halt price lock and 20:55 job still run, for the chapter markers (`weeklyCallsLock`, `weeklyCallsResolve` in `functions/src/market/chapterMarkers.ts`; the names can't change once deployed).
- **Crew missions** (Crew Support, Rival Trader, Crew Fund, Crew Maximalist) are only offered to players in a crew. Everyone else gets missions from the rest. **Flair missions** go to everyone in a crew that has flair crews, whatever flair they picked, so changing flair never reshuffles the list; the mission checks the flair picked at claim time. No flair picked, or Runaway Fam (no characters yet), means it can't be finished until you pick one. From 2026-10-31 Crew Fund is only offered to crews that have an ETF, so God Dog (no ETF) never gets it.
- **Shop credit milestone** (since 2026-10-28): every 25th mission claimed (lifetime) also pays $25,000 of shop credit, and every 100th pays $100,000 instead, on top of the mission's cash (`MISSION_CREDIT_TIERS`). See Shop credit under Progression and Social.
- Rerollable once per week for $50 (today's dailies and the week's second mission) before you claim anything. A reroll always gives a different weekly mission and a different set of dailies. The underdog bonus applies to every payout.

Growth missions measure net worth: free money received that week and margin debt are both taken out. The week's starting point is recorded at the nightly sync (01:20 UTC), or at your first visit that week if that comes sooner. Crew Maximalist counts your stock by value, not by number of shares.

### Dividends

Every stock pays a weekly dividend on Thursday at 12:58 UTC, calculated against the frozen pre-halt price snapshot so payout prices cannot be gamed. Each player is paid at most once per week (a re-run skips anyone already paid). Bots and banned accounts are not paid. Dividends also pause for an account that has not been opened in 30 days (since 2026-11-13), and resume at the first payout after the player comes back; shares keep climbing the loyalty ladder while paused.

The base rate is the stock's rarity tier, which is ranked by live price and updates itself as the market moves:

| Tier | Weekly yield |
|---|---|
| Legendary | 1.00% |
| Epic | 0.80% |
| Rare | 0.60% |
| Uncommon | 0.45% |
| Common | 0.30% |
| ETF | 0.70% (flat) |

On top of that, each purchase lot climbs a loyalty ladder: nothing under 10 days, 1x at 10 days, 1.25x at 4 weeks, 1.5x at 8 weeks. Maximum possible yield stays well under margin interest, so borrowing to farm dividends always loses money.

### IPOs

New characters arrive in three stages:

1. **Hype** (24h): announced, not tradeable.
2. **IPO window** (24h): fixed price, 150 shares total, 10 per player.
3. **Launch**: the price jumps 15% and open trading begins.

IPO shares are locked from selling for 24 hours after the window closes, so the guaranteed launch pop cannot be flipped risk-free.

### Prediction Markets

Two formats run side by side:

- **Weekly bets.** Cash pool betting on chapter outcomes. Winners split the pot in proportion to their stake. One bet per question, unless the admin reopens it for top-ups. Betting closes when the Thursday halt begins (13:00 UTC). Until 2026-12-30 the page showed 13:55, but bets were already refused from 13:00.
- **Event markets.** Long-term markets where each outcome is a share that pays $1 if it happens and $0 if it does not. Prices come from a house-run LMSR market maker, so you can buy or sell at any time instead of waiting for resolution. Admin sets the opening odds. The house takes the other side and can lose. The card shows what you put in, what your shares are worth now, and what they pay if the outcome wins. Open positions count toward your net worth (leaderboard, profile, crew head) at what selling them back would pay right now (since 2026-10-14), but stay out of percent-gain boards and season scoring, so a lucky long-shot can't win a season.

**One shared limit** (src/rules/equity.ts `sideGameRoom`, since 2026-10-11): open weekly bets, long-term market positions (at what you paid) and your own money in the ladder (not the free check-in chips) together can't exceed what your stocks would sell for right now (`sideGameLimit`, since 2026-11-18): every holding sold and short covered at the price that order pushes the stock to, less any margin loan. Cash doesn't count, and you still need to own some stock to play at all. Until 2026-11-18 the limit was what you paid for your stocks, which held back players whose stocks had grown and could be raised anyway by selling and buying straight back. Before 2026-10-11, each game had its own limit, so the same stock let you put the full amount into all three. The bet slip shows the limit and how much of it is in use.

Ladder accounts from before free chips were tracked (448 of them, no `nonWithdrawable`) have no chips: the $500 welcome stake and old refills in them count as the player's own money, withdrawable and inside the limit above. Darth YG's call (2026-11-18): not worth taking back.

### Ladder Game

A double-or-nothing side game. You pick a side and a bet, a random ladder resolves, and you either double your stake or lose it. Deposits from your main account are capped, and withdrawals are taxed: a lifetime-progressive 15/30/45% on profit, plus 5% extra on the whole withdrawal if you withdraw within 12 hours of depositing. Your own deposits coming back are free. Until 2026-12-10 deposits back paid a 5% fee and the 12-hour extra was 15% (Darth YG: deposits felt too harsh). A required tutorial spells out that the outcome is random and there is no strategy.

It can also be played in the Stockism Discord with `/ladder bet:<dollars>` (official server only, posted in the channel for everyone to see). It is the same game: same odds, the same ladder balance, cooldown and records. The player needs a linked Discord account, and only they can press their game's buttons. The board is drawn in emojis and the path lights up step by step; blue lands on ODD, red on EVEN.

The ladder leaderboard has three boards: Net Winnings (the default, total won minus total lost, so depositing a lot doesn't put you on top), Best Streak and Games played. It used to rank by balance (changed 2026-10-20).

### Seasons

A season runs alongside a story arc and scores how much each player grows their account from the day it starts. Scoring uses live net worth at frozen prices, with free stock, bonuses, and other granted money taken out. A weekly checkpoint runs every Thursday during the halt.

Tiers are a ladder, and each one needs the one before it:

| Tier | How to earn it |
|---|---|
| Bronze | Be active in 2 weeks of the season |
| Silver | Bronze, and finish the season up |
| Gold | Silver, and finish ahead of the market index |
| Platinum | Gold, and finish in the top 15% of your size division against the market |
| Diamond | The best Platinum finishers, up to the top 5% of your division, who beat the market in 75% of weeks and never had more than 60% of their invested money in one character |

Platinum and Diamond are ranked within four size divisions (Rookie under $10k, Trader $10k to $50k, Whale $50k to $200k, Titan $200k and up), so small accounts that can swing further do not crowd out big ones. Platinum and Diamond earn a title (Gold did until 2026-10-11). Every tier also earns the season's reward cosmetic, plus those of the tiers below it (`SEASON_REWARDS` in src/rules/seasons.ts); the kind of reward rotates by season. Preseason 1 pays five row frames: Bronze, Silver, Gold (Laurel Band), Platinum (Holographic Foil) and Diamond (Brilliant Cut, with an engraved PRESEASON banner). They are booked in the ledger as `season_reward` and each winner gets a bell notification and a Discord DM (if linked) naming their frames and title. A season can only be ended, and a checkpoint only run by hand, while the market is halted.

### 12 Days of Stockism

A Christmas advent calendar on the home page (src/rules/holidayEvent.ts, functions/src/events/). It shows a week early as a teaser and runs Monday 2026-12-14 00:00 UTC to Saturday 2026-12-26 00:00 UTC. One cardboard door unlocks each day at 00:00 UTC; a player presses it and it peels open to pay that day's reward on the spot (ledger type `holiday_door`; cash, ladder chips, and shares are granted value). A player can open today's door and up to 3 missed ones; older doors stay shut for good. Anyone can open doors, except accounts behind the Discord wall, which must link first. Banned accounts can't.

| Day | Reward |
|---|---|
| 1 | $5,000 cash |
| 2 | A bonus daily drop roll |
| 3 | $25,000 shop credit |
| 4 | $2,500 ladder chips |
| 5 | 3 extra raffle tickets |
| 6 | A Christmas pin |
| 7 | $10,000 cash |
| 8 | Shop Sale Day (35% off for 24 hours, for the opener) and $10,000 shop credit |
| 9 | A jackpot daily drop roll |
| 10 | 5 extra raffle tickets |
| 11 | A Christmas cosmetic |
| 12 | $25,000 cash and 5 extra raffle tickets |

Drop rolls use the daily drop tables (with its GAP, SHNG, and KTAE cap) and never move prices. Day 11's cosmetic is the Christmas Eve row backdrop (snow on the pines under a string of lights; earned only, booked at $30,000). The raffle's one-of-one is the North Star row frame (a red, gold, and green ribbon under a gold star; earned only, booked at $250,000). Art: src/styles/holidayCosmetics.css. A pin or cosmetic missing from the catalog would pay $10,000 shop credit instead.

- **Raffle tickets.** Every door is 1 ticket, plus any extra tickets it pays. The raffle draws by itself at 2026-12-26 00:00 UTC (`holidayRaffleDraw`), in the app, with no Discord entry needed: one ticket is one chance. Draw 1: a Pirate Token, a one-of-one cosmetic (never sold), 2 x $150,000, 3 x $100,000, and 5 x $50,000 shop credit. Draw 2: 2 x $75,000 cash (skips the top 10) and 3 x $25,000 cash. Nobody wins twice in one draw. Banned accounts, bots, and accounts behind the Discord wall are left out. Paid once even if the job reruns (ledger type `holiday_raffle`); winners get a bell notification and a DM if linked, and the winners post in Discord.
- **Pirate Token.** Every door has a 1% chance to add one: 1 share of every launched stock and ETF at no cost, as free shares (dividend loyalty starts that day). The bot posts the find in Discord.
- **Shop Sale Day.** Opening door 8 gives that player 35% off everything in the shop (cosmetics, pins, bundles, perks, and gifts they buy) for 24 hours from the moment they open it, so a door opened on catch-up still gets its full day (`holidaySaleEndsAt`, from `holiday2026.opened.8`). Players who haven't opened it pay full price. Kept out of the announcement as a surprise (Darth YG). The discount stacks after any featured discount; Gold and Comet frames keep their price. The server charges the sale price (`chargeShop`).

### Discord

- **Daily drop.** A claim button posts to Discord every day at 14:00 UTC and stays claimable for 72 hours. Each claim rolls three tables: a guaranteed core pull, a guaranteed bonus of cheap shares, and a 10% shot at one legendary share. 3% of claims are jackpots. One claim pays at most 4 shares each of GAP, SHNG, and KTAE (since 2026-12-06, after a jackpot paid 9 GAP worth about $14k; `DAILY_DROP_MAX_SHARES`).
- **Slash commands.** A public bot installable in any server: `/leaderboard`, `/profile`, `/price`, `/portfolio`, `/missions`, `/buy` (deep-links to the site), and `/welcome`.
- **Welcome week** (`/welcome`, src/rules/welcome.ts). Run once a day in the official server for 7 days: $1,000, $700, $800, $900, $1,000, $1,100, $1,500 ($7,000 total). With the $3,000 Discord-linked start that makes $10,000. A missed day pauses the week, never resets it. Needs a linked account and a Discord account at least 30 days old; once per Discord account and once per Stockism account, ever. Booked as free money (ledger `welcome_streak`, grantedValue). Finishing posts a shout-out in the channel.
- **Giveaways** (since 2026-10-28; admin panel, Discord tab; functions/src/admin/adminGiveaways.ts, giveawayCore.ts, src/rules/giveaways.ts). The bot posts the giveaway with an Enter button. Entering needs a Discord linked to a Stockism account that isn't banned (one entry per Discord, and one Discord links one account forever); anyone else is shown a link button. Prizes are tiers of shop credit, cash, a cosmetic, a random pin from a pin collection, or a Pirate Token (1 share of every launched stock and ETF, since 2026-12-10), drawn in order (the top prize first). Each tier sits in a draw (1 to 3, default 1): nobody wins twice in the same draw, but separate draws pick independently, so one person can win in each (since 2026-11-20, for the Thanksgiving giveaway: credit in draw 1, cash in draw 2). A tier can skip the leaderboard's top N (ranked from the saved net-worth board at draw time, or the biggest accounts directly if that board is over 6 hours old). An everyone tier pays every eligible entrant with no draw. A random pin is one the winner doesn't own yet; someone who owns the whole set gets that pin's price in credit. A winner of several prizes gets one bell notification and one DM listing them all; the winners post lists everyone-tier prizes as a count and does not ping those players. A job every 5 minutes keeps the entry count on the post current and, once it ends, draws from entries still linked to an account in good standing, pays every winner (ledger type `giveaway_prize`; cash is granted value; a cosmetic the winner already owns comes as its shop price in credit), sends a bell notification and a DM, edits the post, and posts the winners. Admins can end one early or cancel it.
- **Call-outs** (since 2026-11-17, functions/src/shared/calloutRules.ts). The bot posts game moments in the main channel, naming the player with their crew crest. A **big win**: a sale (or cover) that closes the position out completely at $25,000+ profit, or at +200% with at least $2,500, posted within about 15 minutes; only for public profiles, since a private profile hides its trades, and at most one per player every 6 hours and 3 per run. A **leaderboard shake-up**: someone breaks into the top 10 by net worth (not if they were in it within the last week; at most 3 per run), or takes #1 and holds it for 25 minutes (a player is posted as the new #1 at most once a day). A **check-in streak** of 30, 60, 100, and every 100 days after. Bots, banned players, and confirmed manipulators are never posted. Margin wipeouts stay unnamed.
- **Alerts.** Market open and close, chapter recaps, whale trades, crew milestones, IPO announcements, weekly summaries.
- **Crew head roles.** Optional Discord roles that color the weekly crew head's name. Dormant until the role IDs are filled in.

### Progression and Social

- **Leaderboards** by net worth (portfolio value minus margin debt plus long-term market positions at sell-back value, since 2026-10-14, so borrowing never lifts your rank), by weekly gain in dollars or percent (also net of margin debt at both ends; the percent board has a minimum baseline so a $50 account doubling up cannot top it), by crew, and the season board. Banned players are left off.
- **Profiles** at `/u/username`. Every profile opens (since 2026-10-21): the player's cosmetics as a banner, crew, net worth, global and crew rank, join date, trophy case and every achievement (unearned ones faded). Holdings, shorts, the 30-day chart and trading stats only show when the profile is public. Value, chart and rank are net worth, matching the leaderboard. Banned players' profiles are hidden.
- **Trophy case.** Up to 6 things the player picks to show off, in their order: any earned achievement, any season title they own, any owned shop item (names, effects, frames and backdrops play their animation; pins show big), and their crew head record. The crew head record is their longest reign in weeks (`crewHeadBest`, written by the weekly crew rankings from 2026-10-22) and stays after the crown is lost; a player who only has the Crowned achievement shows 1 week. The server only saves and only shows items the player still owns (`src/rules/trophies.ts`, `setTrophyCase`).
- **53 achievements** with pinnable badges. Extra pin slots are purchasable. One slot of each kind to start, one more of each from the shop, and one more achievement slot for earning them all (src/rules/pinSlots.ts; the leaderboard and public profile cut the list to the slots owned, since 2026-11-13).
- **88 shop cosmetics**: names, effects (row glows), backdrops and frames, $5,000 to $250,000, plus 5 season reward frames that are earned only (never sold, gifted, bundled or featured). The shop shows one category at a time on three shelves: Showcase ($100k and up), Premium ($30k to $99k) and Classics (under $30k), with a search box that lists everything most expensive first. Since 2026-10-16: the plain glows are $5,000 (pulsing $10,000), the plain color backdrops $5,000 (each comes with both a Fade and a Solid look), Steel, Jade and Ruby $5,000, Bull / Bear $50,000, Shimmer $100,000 and Rainbow $75,000. The 2026-10 drop added 13 animated names (Cash and Split Flap $100k, Chrome $85k, Holographic, Galaxy, Neon Sign and Glitch (was Corrupted) $75k, Wildfire, Glacier, Toxic, Sunset, Ocean and Sakura $50k), 12 effects (Overcome Mastery $250k; Make It Rain and Gold Rush $150k; Strength, Speed, Endurance and Technique Mastery $100k; Path to Mastery and Spotlight $50k; Paparazzi, Premiere and Static Shock $35k) and 12 animated backdrops (Vault and Banknote $100k, Terminal $85k, Night Skyline $75k, Trading Floor $50k, Thunderstorm, Neon Alley, Chalkboard, Graffiti Wall, Shooting Stars, Rooftop Sunset and Fight Night $30k). Three items come with a style the owner picks anytime (`cosmeticStyle`, src/rules/cosmetics.ts): Split Flap (Random, Scramble or Arrivals), Bull / Bear (Daily, or Split to always show both halves) and the color backdrops (Fade or Solid). Frame animations are offset per player so identical frames never move in step; the Ticker Tape, Terminal and Banknote serial are unique per player. Cosmetics given out without payment (admin grants) are booked in the ledger at their shop price. Players who paid more than the new price for a cheaper item got the difference back (scripts/refund-price-drops.cjs, ledger type `shop_price_refund`).
- **Shop pins** (src/crews.ts, original pixel art): Black Card $100k, Ultra-Instinct $75k, Gold Mongkol and Gapryong's Cap $50k, Polycoria $35k, Shiba $10k, Red Mongkol $5k.
- **Limited pin collections.** A collection with an end date (`expiresAt`) shows at the top of the Pins shelf under its name with the moment it leaves the shop, and the server refuses to sell it after that (`isCollectionOnSale`). Owners keep theirs. Thanksgiving 2026 (art: scripts/pixel-shop-seasonal.cjs): Turkey $10k, Pumpkin Pie $7.5k, Drumstick, Pilgrim Hat, Pumpkin, and Corn $5k each, on sale until Sunday 2026-11-29 23:59 UTC. Christmas 2026 (same script): Gingerbread Trader $10k, Ornament and Present $7.5k each, Candy Cane, Stocking, and Snowman $5k each, on sale from 2026-12-14 00:00 UTC until Christmas Day 23:59 UTC (`startsAt`); door 6 of 12 Days of Stockism pays a random one the player doesn't own yet.
- **Shop deals** (src/rules/shop.ts): 10 bundles (name colour + glow + backdrop + frame) at 20% off the pieces you don't own yet; one featured item each week at 25% off, rotating at the Thursday reopen (Monday 00:00 UTC until 2026-10-22) through every item worth $25,000+, announced in the weekly Discord report. Gilded Frame and Comet are never discounted.
- **Holding marks** (since 2026-10-25, `holdingMark` slot, src/constants/cosmeticsProfile.ts): how the stocks a player owns or shorts look in the market cards (and the label in list rows). Only the wearer sees one: the server never publishes the slot or its color. Standard (the old ring; orange on a short), Rail and Underglow are free in any color; Ember is $25,000 in any color (the color is `cosmeticStyle.markColor`); Stamp $10,000, Profit Aura $10,000 (green while the position makes money, red while it loses), Receipt $35,000 (shares, average cost or short entry, gain), Diamond Hands $75,000 (facets lit at 1, 7 and 30 days held) and Bullion $100,000. Marks use the bottom edge and the position label, because rarity frames own the top edge and corners.
- **Profile backgrounds** (since 2026-10-25, `profileBg` slot): the page behind a public profile on a desktop, in the space either side of the profile; phones don't show them. Color Wash $5,000 per color pair (Dusk, Lagoon, Rose, Gold, Mint), Ticker Wall $15,000 (the three biggest holdings by shares, in the owner's two-color gradient, `cosmeticStyle.tickerColors`), Night Skyline $25,000, Fight Night $30,000, Your Chart $50,000 (the last 30 days' shape, scaled 0 to 1, never dollar amounts) and Banknote $100,000. Ticker Wall and Your Chart show even on a private profile, and the shop says so. Neither marks nor backgrounds go in the trophy case.
- **Shop credit** (since 2026-10-28, `shopCredit` on the user doc, src/rules/shop.ts): money that only the shop takes. It pays for anything in the shop (cosmetics, bundles, gifts, pins, pin slots and the streak saver), credit first and cash for the rest, through one helper (functions/src/shared/shopPayment.ts). It never expires and never turns into cash, so it is not granted value. Players earn it from mission milestones: $25,000 every 25 missions claimed (lifetime total), $100,000 on every 100th instead. At launch, everyone got $1,000 of credit per mission claimed from 2026-10-14 on (scripts/grant-mission-credit-backpay.cjs, ledger type `mission_credit_backpay`), and admins give it out as prizes from the player file (Admin, Shop credit; memo required and private; the player gets a bell notification and a Discord DM). Every change is booked in the ledger on the `credit` account (`mission_credit`, `admin_shop_credit`, and the purchase type for the part credit paid). The Customize window shows the balance and how each purchase is split; the Missions page shows progress to the next payout.
- **Gifting** (functions/src/users/cosmeticGifts.ts): buy any shop cosmetic or bundle for another player by name, at the price you would pay yourself (a gifted bundle always costs the whole set at the bundle discount; the recipient gets the pieces they don't own). No message box (harassment channel); the recipient gets a bell notification and a Discord DM naming the sender. Max 10 gifts a day; no gifts to yourself, bots, banned players or someone who already owns the item. Both sides are booked in the ledger, and every gift goes in the admin-only giftLog with the giver's connection; Admin, Watchlist, Gift Log flags pairs that look like one person (shared connection, alt-scan pair, watchlist link, receiver under a week old).
- **Weekly Slip.** At each Thursday reopen, everyone who did anything that week gets a slip summing it up: net worth (borrowed margin subtracted), split into what trading made and what came in as rewards (long-term market positions count in the net worth but not in the trading figure, since the week's starting value never included them), the days they traded and checked in, the biggest mover they hold, missions finished and their crew's rivalry result (`src/rules/weeklyRecap.ts`). It shows on the home page until closed and on the Missions page all week, comes with a bell, and Save image turns it into a picture to share. Its look is picked at random per player and week from four dark and four light styles.
- **Recruiting** (since 2026-11-14, src/rules/recruiting.ts): every player has an invite link on their profile (`stockism.app/?ref=TheirName`). Someone who signs up through it is their recruit, and the Discord sign-up post names the recruiter. Nothing is paid at sign-up. Once the recruit has linked a Discord account that is itself at least 30 days old (since 2026-11-17, read from the Discord ID; it makes throwaway Discords useless for farming, and a recruit new to Discord is paid once it reaches that age), the account is at least 14 days old, and the recruit has kept playing (any one of 7 check-ins, 10 missions finished by hand, or 20 trades plus 2 check-ins; Darth YG, 2026-11-14: check-ins alone were too easy to miss, and trades alone were too easy to spam in one sitting), the recruiter gets $10,000 and the recruit $2,500 (paid at the recruit's next check-in or mission claim, booked as granted value, ledger types `recruit_reward` and `recruit_bonus`). At most 5 rewards per recruiter per week; extra recruits roll over: they are queued, never expire, and are paid when the recruiter checks in in a later week. A recruit has 60 days to qualify. It does not count when the recruit signs up on the recruiter's connection or one that could not be identified, or when either account is banned. The browser remembers a clicked link for 30 days, and the first link followed wins. The leaderboard page has a Recruiters board (since 2026-11-14): the top 50 players by recruits paid for, ties to whoever reached the count first, one board for all crews. Recruits still earning it do not count, and banned players are left off. Recruiter achievements (megaphone pins) come at 1, 3 (bronze), 5 (silver), and 10 (gold) recruits paid for, announced in Discord like other notable achievements. An invite link works on any page of the site, so the Share button on a stock page hands out a link to that stock with the player's name on it, and share pictures (stocks and the Weekly Slip) print the player's invite address.
- **Daily check-in** with a streak: $300 on day one, rising to $500 by day seven.
- **Streak saver** (shop perk, src/rules/economy.ts): while active, every check-in pays $500 even after missed days. $10,000 for 30 days (buying again adds 30 more) or $100,000 permanent. Buying needs a live 7-day check-in streak, unless a saver is already running. The streak number itself still resets on a missed day, so streak achievements and the margin unlock still need real check-ins.
- **Mission Autopilot** (shop perk since 2026-11-14, src/rules/economy.ts, Darth YG: a long-term goal that keeps an owner from dragging their crew down): $1,000,000 once, shop credit accepted. From then on every mission the owner is given is claimed for them without being finished: the day's three at 00:05 UTC (`missionAutopilot`), the week's two at the first run after the Thursday reopen, and everything open at the moment of purchase. Each pays its full reward with the underdog bonus and counts toward the crew's Rivalry, so an owner in a crew always reaches the 5 missions. Auto-claimed missions do not raise the lifetime mission count, so they earn no shop credit milestones and no mission achievements; a mission the owner finishes and claims by hand before the run still counts as normal. It rests while the owner has not opened the game for 30 days (same test as dividends), and never pays a banned account or one behind the Discord wall. It does not check in for the owner. The owner can switch it off and back on under Perks (`missionAutopilotOff`, written by purchasePin `setAutopilot`) to do missions by hand and earn shop credit; a switch either way starts with the next daily run, never on the spot. The purchase box warns in red that auto-claimed missions earn no shop credit. While it runs the owner counts as an active crew member for the week, since a mission was claimed.
- **Major price movement posts.** Every 6 hours (skipped while the market is halted) the bot posts in Discord any stock that moved 7% or more in the last 24 hours, at most once per direction per stock every 12 hours. 10% until 2026-12-10.
- **Price alerts** you set per ticker (up to 10), checked every 5 minutes against every price since the last check, so a quick spike that comes back down still fires. You get a bell notification, and a Discord DM if your Discord is linked.
- **Dust cleanup.** Positions worth under $5 can be cleared in one click from the portfolio: tiny longs are sold at the bid, tiny shorts are bought back at the ask with their collateral returned. No price impact, and it does not count as a trade.
- **Bankruptcy and bailout.** If your portfolio falls to $100 or below you are marked bankrupt and can take a $1,500 bailout once per 24 hours. The bailout wipes every position you hold, turns off margin, and removes you from your crew, so it is a last resort. Bankruptcy clears itself once you are back above $500. Your own money in the ladder, long-term markets at sell-back value, and open weekly bets count here too (since 2026-10-31): with more than $100 in them you are not bankrupt, and the bailout is refused until you bring it back. A bailout also cancels your open limit and market-open orders.
- **Guest mode** lets people browse the market without an account.
- Dark mode, color-blind mode, mobile layout, and installable as a PWA.

---

## The Weekly Halt

The market halts every **Thursday 13:00 to 21:00 UTC** for chapter review, so nobody who reads the new chapter early can trade on it first. Trading, weekly bets, event shares, and IPO buys are all frozen.

The Thursday timeline:

| Time (UTC) | What happens |
|---|---|
| 12:55 | Pre-halt prices frozen and saved |
| 12:58 | Dividends paid on the frozen snapshot |
| 13:00 | Market halts |
| 20:30 | Pre-market order window opens, chapter recap posts |
| 20:55 | Order book locks, no new orders or cancellations |
| 20:56 | Opening auction runs, IPO price jumps apply, stop-losses sweep |
| 21:00 | Market reopens |

Every stock chart can flag each chapter review with a marker (since 2026-10-22, with past reviews filled in from price history). The flags are off by default since 2026-10-28; the "Chapter flags" button in a chart's controls (beside Area and Bar) turns them on for every chart, remembered in that browser. Hovering or tapping it shows that stock's move from the halt to the 20:55 lock and the admin's chapter name and note (Admin, Weekly). Recorded at 20:55 by `market/chapterMarkers`, shape in `src/rules/chapterMarkers.ts`.

Admins can also halt the market manually at any time with a custom reason.

**Late open** (since 2026-10-22). When the chapter is late, the admin can push a Thursday's reopen back by up to 160 minutes, so 23:40 UTC at the latest (Admin, Market, Late Open), any time before 20:30. The whole tail of the timeline moves with it: the recap and pre-market queue start 30 minutes before the new open, the lock is 5 minutes before, the auction 4 minutes before, and the weekly posts follow the open. The market stays halted until then. Code: `functions/src/market/delayedOpen.ts`; the site reads `market/current.delayedOpen` (`setDelayedOpenAt` in `src/utils/marketHours.ts`).

---

## Economy Reference

| Parameter | Value |
|---|---|
| Starting cash (unverified) | $1,000 |
| Starting cash (Discord linked) | $3,000 |
| Daily check-in | $300 to $500 by streak |
| Bailout | $1,500 |
| Name change | $10,000, once every 14 days. A free change (given with an admin-assigned name, `freeNameChanges`) skips both |
| Base price impact | 1.2% per sqrt share, liquidity base 100 |
| Max price change per trade | 5% |
| Bid/ask spread | 0.2% stocks, 0.1% ETFs |
| Short collateral | 100% of position value |
| Short force-cover | below 25% equity |
| Short concentration cap | 50% of portfolio equity per ticker |
| Total short exposure cap | 100% of net worth |
| Margin unlock | 10 check-ins, 35 trades, $7,500 peak, $2,000 cash |
| Margin borrow limit | 25% to 75% of collateral by peak portfolio |
| Margin interest | 0.5% per day |
| Margin call / liquidation | 30% / 25% equity |
| Margin-bought share lockup | 36 hours |
| Crew switch penalty | 5% of portfolio |
| Crew rejoin lockout | 30 days |
| Crew underdog bonus | up to 2x |
| Daily missions | 3 per day, $75 to $125 |
| Weekly missions | Opening Bell ($500) + 1 more, $500 to $750 |
| Crew rivalry | $1,500 win / $500 loss, for finishing 5 missions |
| Mission Autopilot | $1,000,000 once; rests after 30 days away |
| Dividend hold requirement | 10 days |
| Dividend pause for inactive accounts | 30 days without opening the app |
| Dividend loyalty ladder | 1x / 1.25x at 4 weeks / 1.5x at 8 weeks |
| Exit impact discount | 10% / 25% / 40% on the same ladder |
| Recruit reward | $10,000 to the recruiter, $2,500 to the recruit |
| Recruit requirement | Discord linked and 30 days old, account 14 days old, and 7 check-ins, or 10 missions, or 20 trades plus 2 check-ins, within 60 days |
| Recruit rewards per week | 5 per recruiter, extra roll over |
| IPO supply | 150 shares, 10 per player |
| IPO launch jump | 15% |
| IPO share lockup | 24 hours after the window closes |
| Limit order expiry | 90 days |
| Wash rule | 4% down-impact in 24h blocks buying back for 48h |
| Circuit breaker | 10% move in 5 min pauses the stock 3 min, max 2 a day |
| Neglect | about 0.8% a day on average after 14 days untraded, to a hidden floor |
| Bot moves | at most 2.5% each, 8 a stock a day (3 on an admin-set price), 6% total a stock a day |
| Event market liquidity (b) | 20,000 default for new markets (admin can set per market; existing markets keep theirs) |
| Ladder starting balance | $500 |
| Weekly halt | Thursday 13:00 to 21:00 UTC |

---

## Anti-Abuse

The economy is fake money, but the leaderboard is not, so a fair amount of the backend exists to stop manipulation and alt farming.

**Price manipulation**
- Max 5% price move per trade, and max 10% cumulative move per player per ticker per day in each direction (down and up are counted separately).
- New accounts have their price impact scaled down for their first 3 days, ramping from 10% to full.
- Players the admin confirms as manipulators move the market a random 50% to 75% of what their order would (picked fresh for each order), but still pay the full-impact price and use up their daily impact allowance in full. So pushing a stock costs them the same and gets them half to three quarters of the move. Applies to market, limit and stop-loss orders, not the pooled opening auction. Takes effect within 5 minutes of confirming. Nothing tells the player.
- 3 second cooldown between trades, 45 second minimum hold before a position can be closed. Select mode on the portfolio sells several whole positions at once (15 per batch): the batch waits out the cooldown before its first sale and skips it between its own sales; every other rule applies to each sale. The hold restarts when you add to a position, and it covers dust cleanup and limit sells too (a limit sell waits and fills after it).
- You can't be long and short the same stock (since 2026-10-31): cover before buying, sell before shorting. Shares matched by a short in the same stock earn no dividend.
- Per ticker: 10 trades per rolling 24 hours, 15 per hour, 3 per 5-minute burst, and a 10 second gap between buys or shorts.
- After 3 shorts on one ticker, further shorts wait for the oldest to age out of an 8-hour window.
- Forced short covers are capped at 3 per ticker per scan so a crowded short cannot cascade into a squeeze.
- Margin-bought shares lock for 36 hours, so borrowed money cannot spike a stock and bail.
- **Wash rule.** Pushing a stock down 4% or more in 24 hours with sells or shorts blocks buying it back for 48 hours. A heavy sell also blocks shorting that stock for 48 hours. A market-open buy is refused up front if the block will still be on at the open, and dropped at the auction if one starts after it was queued. Sells through limit orders, stop losses and the opening auction count too (an auction fill books its share of the opening move, since 2026-11-12). Exits are never blocked.
- **Circuit breaker.** A stock that moves 10% in 5 minutes pauses for 3 minutes, at most twice a day. This binds bots and the market maker too, and catches groups that each stay inside their own limits.
- **Coordination scan.** An hourly scan flags groups trading one stock together. Tight downward clusters get the 48-hour buy-back and short block. Admins can review what a flagged push made each player, remove it, and keep repeat offenders out of Platinum and Diamond for the season.

**Alt accounts**
- Hard cap of 2 accounts per IP, enforced at signup and at trade time inside the same transaction. An IPv6 connection counts as one (its /64 network), since each device on it gets its own changing address. Since 2026-10-13.
- A deleted account holds its IP slot for 30 days, which kills the pump, delete, remake loop.
- One Discord account maps to one Stockism account permanently. Relinking is admin-only, and a Discord ID tied to a deleted account is blocked for 30 days.
- Three layers of disposable-email blocking at signup: a hand list, an npm package, and a live daily list, all fail-soft.
- Suspected alts can be walled behind Discord verification, which gates every order path including limit and pre-market orders.
- IP watchlist and signup reporting tools in the admin panel.

**Cost and blast radius**
- Every Cloud Function is capped at 10 concurrent instances.
- A billing killswitch function can disable the project if spend spikes.
- App Check is enforced on every callable, so only the real app can call the backend.

---

## Scheduled Jobs

| Job | Schedule (UTC) |
|---|---|
| Bot engine (storylines, neglect, market guard) | every 15 min |
| Market maker | hourly |
| Limit order sweep | every 15 min |
| Short margin calls | every 30 min |
| Margin lending scan | every 30 min |
| Price alerts | every 5 min |
| Event market settlement | every 30 min |
| IPO price jumps | every 30 min |
| Daily drop post | 14:00 daily |
| All-time high/low sweep | hourly at :20 |
| Coordination scan | hourly at :35 |
| Alt account scan | 04:00 daily |
| Daily market summary | 21:00 daily (the closes are recorded every day; the Discord post skips Thursday, when the Week in Review covers it) |
| Market backup | every 24h |
| Archiving and portfolio sync | every 24h |
| Dividends | Thursday 12:58 |
| Pre-halt price save | Thursday 12:55 |
| Chapter recap | Thursday 20:30 |
| Opening auction | Thursday 20:56 |
| Season checkpoint | Thursday 14:00 |
| Call price lock | Thursday 13:00 |
| Calls scored and paid | Thursday 20:55 |
| Weekly crew rankings, rivalries, week-open prices | Thursday 21:05 |
| Week in Review post (movers, top climbers by percent, top portfolios, rivalry winners, recruiters, featured shop item) | Thursday 21:10 |
| Monthly permanent backup | 1st of month 00:00 |

---

## Admin Tools

Admin accounts get a panel in the header with tabs for:

- Market: manual price adjustments, halts, base price repair, backups and restores, starting and ending seasons
- Users: search, ban and reinstate, cash adjustments, shop credit, giveaways, cosmetic grants, account deletion
- Holders: who owns what, per-ticker
- Trades: recent trade log and backfill tools
- IPO: announce, open, and close IPO windows
- Predictions: create, extend, resolve, and cancel both bet formats
- Badges: grant and revoke achievements
- Dividends: run payouts manually, override tiers
- Watchlist: IP tracking, signup reports, alt linking
- Market guard: confirm or remove manipulators, see what the guard did, and the accounts flagged most for teaming up
- Recovery: spike repair, portfolio history reconstruction, ticker rollback, rename ticker, split stock
- Diagnostics: scheduled job status, orphan cleanup, health checks
