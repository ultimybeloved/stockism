// Internal module for discordMessages.js — turns the panel's form fields into a
// Discord message payload, and back into the shape we store in Firestore.
//
// NOT a service. Never list this in servicePaths.js; it exports helpers, not
// Cloud Functions.
//
// Two jobs, deliberately split from the service:
//  - normalizeStored(): trust nothing from the client. Clamp every field to the
//    limit Discord enforces, so a too-long description comes back as a clear
//    error from us instead of an opaque 400 from Discord.
//  - buildDiscordPayload(): assemble the REST body from the stored shape only,
//    so posting and editing can never drift apart.

// Discord protocol limits. These are Discord's, not ours — do not tune them.
const CONTENT_MAX = 2000;
const EMBED_TITLE_MAX = 256;
const EMBED_DESCRIPTION_MAX = 4096;
const EMBED_FOOTER_MAX = 2048;
const BUTTON_LABEL_MAX = 80;
const BUTTONS_PER_ROW_MAX = 5;
const LABEL_MAX = 100;

// Channel types a bot can post a normal message into: text (0), announcement
// (5), and the two thread types that behave like channels for our purposes.
export const DISCORD_TEXT_CHANNEL_TYPES = [0, 5, 10, 11, 12];

// Site orange, matching the rules embed and the app's accent.
export const DEFAULT_EMBED_COLOR = 0xf97316;

/** An error the admin can fix; the service shows its message as is. */
const userError = (message: string) => Object.assign(new Error(message), { userFacing: true });

/** The message as stored in Firestore and sent to Discord. */
export interface StoredMessage {
  label: string;
  content: string;
  embed: { title: string; description: string; color: number; imageUrl: string; footer: string } | null;
  buttons: { label: string; url: string; emoji: string }[];
  allowMentions: boolean;
}

/** What the panel sends. Nothing in it is trusted. */
type Fields = Record<string, unknown> & { embed?: Record<string, unknown> | null; buttons?: unknown };

const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/**
 * Parse a colour the panel sends. Accepts '#f97316', 'f97316' or a raw number,
 * and falls back to the site orange rather than erroring — a bad colour is
 * never worth blocking a message on.
 */
function parseColor(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.min(0xffffff, Math.floor(value)));
  }
  const hex = str(value).trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return parseInt(hex, 16);
  return DEFAULT_EMBED_COLOR;
}

function clamp(value: unknown, max: number, field: string) {
  const s = str(value).trim();
  if (s.length > max) {
    throw userError(`${field} is too long (${s.length} characters, Discord allows ${max}).`);
  }
  return s;
}

/**
 * Validate and clamp the client's fields into the shape stored in Firestore.
 * Throws a plain Error with `userFacing` set for anything an admin can fix.
 */
export function normalizeStored(data: Fields | null | undefined): StoredMessage {
  const content = clamp(data?.content, CONTENT_MAX, 'The message text');
  const label = str(data?.label).trim().slice(0, LABEL_MAX);

  let embed: StoredMessage['embed'] = null;
  const raw = data?.embed;
  // An embed object with nothing in it is the same as no embed — the panel sends
  // one whenever the embed toggle has ever been opened.
  if (raw && (str(raw.title).trim() || str(raw.description).trim() || str(raw.imageUrl).trim())) {
    embed = {
      title: clamp(raw.title, EMBED_TITLE_MAX, 'The embed title'),
      description: clamp(raw.description, EMBED_DESCRIPTION_MAX, 'The embed body'),
      color: parseColor(raw.color),
      imageUrl: str(raw.imageUrl).trim().slice(0, 2000),
      footer: clamp(raw.footer, EMBED_FOOTER_MAX, 'The embed footer'),
    };
    if (embed.imageUrl && !/^https:\/\//i.test(embed.imageUrl)) {
      throw userError('The image link must start with https://');
    }
  }

  const buttons = (Array.isArray(data?.buttons) ? (data.buttons as (Record<string, unknown> | null)[]) : [])
    .filter((b) => str(b?.label).trim() && str(b?.url).trim())
    .slice(0, BUTTONS_PER_ROW_MAX)
    .map((b) => {
      const url = str(b!.url).trim();
      // Link buttons are the only kind we make: they need no custom_id and fire
      // no interaction, so nothing has to be listening on the backend.
      if (!/^https?:\/\//i.test(url)) {
        throw userError(`Button "${str(b!.label).trim()}" needs a link starting with http:// or https://`);
      }
      return {
        label: str(b!.label).trim().slice(0, BUTTON_LABEL_MAX),
        url,
        emoji: str(b!.emoji).trim().slice(0, 64),
      };
    });

  if (!content && !embed) {
    throw userError('Write some text, or fill in the embed, before sending.');
  }

  return { label, content, embed, buttons, allowMentions: data?.allowMentions === true };
}

// A server emoji is typed and stored the way Discord writes it, <:name:id>, and
// has to be sent by id. Anything else is a plain emoji.
const buttonEmoji = (emoji: string) => {
  const custom = /^<(a?):(\w+):(\d+)>$/.exec(emoji);
  return custom ? { name: custom[2], id: custom[3], animated: custom[1] === 'a' } : { name: emoji };
};

/** The other way round: a live button's emoji as the text the panel shows. */
export const emojiText = (e: { id?: string | null; name?: string; animated?: boolean } | null | undefined) =>
  e?.id ? `<${e.animated ? 'a' : ''}:${e.name}:${e.id}>` : e?.name || '';

/** The parts of a live Discord message the importer looks at. */
export interface LiveMessage {
  embeds?: Record<string, unknown>[];
  attachments?: unknown[];
  components?: { components?: { type?: number; url?: string }[] }[];
}

/**
 * What a live message has that this editor can't hold. Saving an edit sends the
 * whole message again, so anything listed here would silently vanish from it.
 */
export function unsupportedParts(msg: LiveMessage): string[] {
  const out: string[] = [];
  const embeds = msg.embeds || [];
  if (embeds.length > 1) out.push(`${embeds.length} embeds (only one can be edited)`);
  const embed = embeds[0] || {};
  for (const part of ['fields', 'author', 'thumbnail', 'video', 'timestamp', 'url']) {
    const v = embed[part];
    if (Array.isArray(v) ? v.length : v) out.push(`an embed ${part === 'fields' ? 'field list' : part}`);
  }
  if (msg.attachments?.length) out.push('attached files');
  const parts = (msg.components || []).flatMap((row) => row.components || []);
  if (parts.some((c) => c.type !== 2 || !c.url)) out.push('buttons or menus that are not links');
  if (parts.length > BUTTONS_PER_ROW_MAX) out.push(`more than ${BUTTONS_PER_ROW_MAX} buttons`);
  return out;
}

/**
 * Build the Discord REST body. Every field is always present so an edit that
 * removes the embed or the buttons actually removes them — Discord's PATCH only
 * touches the keys it is given, and omitting one leaves the old value in place.
 */
export function buildDiscordPayload(stored: StoredMessage) {
  const payload: {
    content: string;
    embeds: Record<string, unknown>[];
    components: Record<string, unknown>[];
    allowed_mentions: { parse: string[] };
  } = {
    content: stored.content || '',
    embeds: [],
    components: [],
    // Mentions are off unless explicitly allowed, so a stray @everyone typed
    // into an edit cannot ping the server a second time.
    allowed_mentions: stored.allowMentions ? { parse: ['users', 'roles', 'everyone'] } : { parse: [] },
  };

  if (stored.embed) {
    const embed: Record<string, unknown> = { color: stored.embed.color };
    if (stored.embed.title) embed.title = stored.embed.title;
    if (stored.embed.description) embed.description = stored.embed.description;
    if (stored.embed.imageUrl) embed.image = { url: stored.embed.imageUrl };
    if (stored.embed.footer) embed.footer = { text: stored.embed.footer };
    payload.embeds.push(embed);
  }

  if (stored.buttons.length) {
    payload.components.push({
      type: 1, // action row
      components: stored.buttons.map((b) => ({
        type: 2, // button
        style: 5, // link
        label: b.label,
        url: b.url,
        ...(b.emoji ? { emoji: buttonEmoji(b.emoji) } : {}),
      })),
    });
  }

  return payload;
}
