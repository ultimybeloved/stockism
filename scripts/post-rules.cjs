// Posts (and later edits) the server rules in Discord.
//
// Usage:
//   node scripts/post-rules.cjs --channel 123456789012345678   # first run
//   node scripts/post-rules.cjs                                # edit in place
//   node scripts/post-rules.cjs --preview                      # print the embed, send nothing
//
// Sends TWO messages: a bare invite link first, so Discord unfurls it into the
// server card, then the rules embed under it. Both are sent by the bot, so both
// stay editable forever. Re-running EDITS the existing messages rather than
// posting new ones, which keeps the pin and anything linking to them alive.
// That is the whole point: rules change, invites die, vanities appear.
//
// Message IDs are saved to scripts/rules-message.json. COMMIT THAT FILE. If it
// goes missing the next run has nothing to edit and posts duplicates instead.
//
// Uses the "Stockism Updates" bot (DISCORD_BOT_TOKEN), the same app that sends
// market alerts and the daily drop, NOT the login app. The bot needs View
// Channel, Send Messages, and Embed Links in the target channel.

const fs = require('fs');
const path = require('path');

const ENV_PATH = path.join(__dirname, '..', 'functions', '.env');
const STATE_PATH = path.join(__dirname, 'rules-message.json');
const API = 'https://discord.com/api/v10';

// ============================================================
// EDIT BELOW. Everything above is plumbing.
// ============================================================

// Posted bare so Discord renders the server card. Swap in a vanity here and
// re-run to update the existing message.
const INVITE_URL = 'https://discord.gg/X875CEvtx2';

// Custom emoji are uploaded to the bot application itself (Developer Portal ->
// Emojis), so they render anywhere the bot posts and can't vanish with a server.
// STOCKISM is the exception: it lives in the Stockism server, where this posts.
const EMOJI = {
  quest: '<:quest:1552569633255464970>',
  stockism: '<:STOCKISM:1466671436843454555>',
  executive: '<:executivebadge:1577080415196418130>',
  vvip: '<:vvipbadge:1577080419856416778>',
  chairman: '<:chairmanbadge:1577080412973441216>',
  viceChairman: '<:vicechairmanbadge:1577080423773905038>',
  president: '<:presidentbadge:1577080417134190755>',
  affiliate: '<:affiliatebadge:1577080410779816158>',
  slare: '<:slare:1577080408367956111>',
  yapryong: '<:yapryong:1577080421785796638>',
  link: '<:link:1552574982985490502>',
};

const TITLE = `${EMOJI.quest} Welcome!`;

const INTRO = [
  'Stockism is a live stock market for Lookism characters.',
  `Trade at https://stockism.app ${EMOJI.stockism}`,
].join('\n');

// Role mentions render as coloured pills. They never ping from inside an embed,
// and allowed_mentions is empty on send as a second belt.
const EXECUTIVE = '<@&1495943413147893831>';
const VVIP = '<@&1472108261040980230>';
const CUSTOM_ROLES = `Custom role available as a ${EXECUTIVE} ${EMOJI.executive} or ${VVIP} ${EMOJI.vvip}`;

const CHAIRMAN = '<@&1470614423910482081>';
const VICE_CHAIRMAN = '<@&1466559598860435733>';
const PRESIDENT = '<@&1471635846498353317>';
const AFFILIATE = '<@&1552522322773147699>';
const STAFF = [
  `${CHAIRMAN} ${EMOJI.chairman} - <@775219042121809942>`,
  '*Game developer and server owner.*',
  `${VICE_CHAIRMAN} ${EMOJI.viceChairman} - <@1462760577834291262>`,
  '*The server bot. Handles commands and runs as much of the server as it can.*',
  `${PRESIDENT} ${EMOJI.president} - <@740968205950124134> ${EMOJI.slare}, <@675125555787595806> ${EMOJI.yapryong}`,
  '*The mod team. They enforce the rules and handle reports.*',
  `${AFFILIATE} ${EMOJI.affiliate} - <@1215293254808113213>`,
  "*Full authority in their own server's channels. Everywhere else, they can warn and jail for clear rule breaks. Borderline cases go to the mods.*",
].join('\n');

// Link buttons sit in a row under the embed. Add more objects for more buttons.
const BUTTONS = [
  { label: 'Trade on Stockism', emoji: { name: 'STOCKISM', id: '1466671436843454555' }, url: 'https://stockism.app' },
  {
    label: 'Chat Leaderboard',
    emoji: { name: 'document', id: '1552569661592313858' },
    url: 'https://arcane.bot/leaderboard/stockism',
  },
];

// Reactions the bot adds to the rules message. Custom emoji use `name:id`.
// Re-running is harmless: adding a reaction that is already there is a no-op,
// and it restores any that got cleared.
const REACTIONS = ['STOCKISM:1466671436843454555', '💯', '📈', '😭', 'Stare:1469817892110336061'];

// Discord rate limits reaction adds fairly tightly. Same spacing the backend
// uses for role writes.
const REACTION_SPACING_MS = 300;

// Each rule is [bold headline, plain detail]. Numbered at render time, so
// reordering or dropping a rule renumbers itself. Don't put asterisks in here.
const RULES = [
  [
    "Don't trust anyone, they are out to get you.",
    'This is a competitive game. Every other player wants your money. Tips, deals, and "trust me" calls are often traps.',
  ],
  ["Follow Discord's [Terms of Service (TOS)](https://discord.com/terms).", ''],
  [
    'Protect your account.',
    'Keep your login to yourself. Staff will never DM you asking for one. No scam links, phishing, or fake Stockism sites.',
  ],
  ['One Stockism account per person.', "Don't buy, sell, or share them. No ban evasion."],
  [
    'No doxxing.',
    "Don't post anyone's personal info without their okay. Public figures in their public role are fine. If you have to ask, don't post it.",
  ],
  ['No threats of violence.', "Don't threaten anyone or push others to."],
  ['No bigotry.', 'No slurs aimed at people. No hate speech.'],
  [
    'Criticize arguments, not people.',
    'Disagreeing with anyone, staff included, is fine. Insults and dogpiling are not.',
  ],
  [
    'No harassment campaigns.',
    "Don't send people after a member, server, or creator. No brigading, no mass reporting, no bringing drama in from other servers.",
  ],
  [
    'No NSFW.',
    'No porn or adult content. No sexual comments about members. Sexualizing minors is an instant, permanent ban.',
  ],
  ['Keep chat usable.', "No raids, mass pings, or spam floods. Don't spam-ping staff."],
  [
    'Raise concerns in good faith.',
    "Feedback on the rules or the game is welcome. Say what's wrong and why. Doom posting helps nobody.",
  ],
];

const COLOR = 0xf97316; // site orange

// ============================================================

function ruleLines() {
  const lines = RULES.map(([head, detail], i) => `${i + 1}. **${head}**${detail ? ` ${detail}` : ''}`);
  return lines;
}

function buildEmbed() {
  // Rules live in the description, not a field. A field caps at 1024
  // characters, and splitting the rules across two fields leaves a visible gap.
  const description = [INTRO, CUSTOM_ROLES, '', STAFF, '', '**Server Rules:**', ...ruleLines()].join('\n');
  return {
    title: TITLE,
    description,
    color: COLOR,
    fields: [
      // Field names render bold on their own. Adding ** here would print the
      // asterisks literally.
      { name: `${EMOJI.link} Server Link`, value: `➥ Permanent Invite - ${INVITE_URL}` },
    ],
  };
}

function buildComponents() {
  if (!BUTTONS.length) return [];
  return [
    {
      type: 1, // action row
      components: BUTTONS.map((b) => ({
        type: 2, // button
        style: 5, // link button, needs no custom_id and fires no interaction
        label: b.label,
        // A plain string is a unicode emoji; custom ones are passed as { name, id }.
        emoji: typeof b.emoji === 'string' ? { name: b.emoji } : b.emoji,
        url: b.url,
      })),
    },
  ];
}

function readBotToken() {
  if (process.env.DISCORD_BOT_TOKEN) return process.env.DISCORD_BOT_TOKEN;
  if (!fs.existsSync(ENV_PATH)) {
    throw new Error(`No DISCORD_BOT_TOKEN in the environment and no ${ENV_PATH} to read it from.`);
  }
  for (const line of fs.readFileSync(ENV_PATH, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0 && line.slice(0, i).trim() === 'DISCORD_BOT_TOKEN') {
      return line
        .slice(i + 1)
        .trim()
        .replace(/^["']|["']$/g, '');
    }
  }
  throw new Error(`DISCORD_BOT_TOKEN not found in ${ENV_PATH}`);
}

function readState() {
  if (!fs.existsSync(STATE_PATH)) return {};
  try {
    return JSON.parse(fs.readFileSync(STATE_PATH, 'utf8'));
  } catch {
    return {};
  }
}

const TOKEN = readBotToken();

async function discord(method, route, body) {
  const res = await fetch(API + route, {
    method,
    headers: { Authorization: `Bot ${TOKEN}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const err = new Error(`${method} ${route} failed (${res.status}): ${json.message || text}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

// Edit the saved message if there is one, otherwise post. A saved ID that 404s
// means someone deleted the message by hand, so fall through to posting rather
// than dying and leaving the rules half-updated.
async function upsert(channelId, savedId, payload, label) {
  if (savedId) {
    try {
      const m = await discord('PATCH', `/channels/${channelId}/messages/${savedId}`, payload);
      console.log(`  ${label}: edited ${m.id}`);
      return m.id;
    } catch (err) {
      if (err.status !== 404) throw err;
      console.log(`  ${label}: saved message is gone, posting a fresh one`);
    }
  }
  const m = await discord('POST', `/channels/${channelId}/messages`, payload);
  console.log(`  ${label}: posted ${m.id}`);
  return m.id;
}

async function main() {
  const args = process.argv.slice(2);
  const flagIdx = args.indexOf('--channel');
  if (args.includes('--preview')) {
    console.log(JSON.stringify(buildEmbed(), null, 2));
    return;
  }
  const state = readState();
  const channelId = flagIdx !== -1 ? args[flagIdx + 1] : state.channelId;

  if (!channelId) {
    throw new Error('No channel. First run needs: node scripts/post-rules.cjs --channel <id>');
  }
  if (INVITE_URL.includes('XXXXXXX')) {
    throw new Error('Set INVITE_URL at the top of this file first.');
  }

  console.log(`Channel ${channelId}`);

  // Link goes first so the rules embed sits underneath it.
  const linkMessageId = await upsert(
    channelId,
    state.linkMessageId,
    { content: INVITE_URL, allowed_mentions: { parse: [] } },
    'invite',
  );
  const rulesMessageId = await upsert(
    channelId,
    state.rulesMessageId,
    { embeds: [buildEmbed()], components: buildComponents(), allowed_mentions: { parse: [] } },
    'rules ',
  );

  for (const emoji of REACTIONS) {
    await discord(
      'PUT',
      `/channels/${channelId}/messages/${rulesMessageId}/reactions/${encodeURIComponent(emoji)}/@me`,
    );
    console.log(`  reacted ${emoji}`);
    await new Promise((r) => setTimeout(r, REACTION_SPACING_MS));
  }

  fs.writeFileSync(STATE_PATH, JSON.stringify({ channelId, linkMessageId, rulesMessageId }, null, 2) + '\n');
  console.log(`Saved ids to ${path.relative(process.cwd(), STATE_PATH)}. Commit it.`);
}

main().catch((err) => {
  console.error(err.message);
  if (err.status === 403) {
    console.error('403 usually means the bot lacks View Channel / Send Messages / Embed Links there.');
  }
  process.exit(1);
});
