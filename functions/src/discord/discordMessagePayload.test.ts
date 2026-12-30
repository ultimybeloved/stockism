import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const m = require('./discordMessagePayload') as typeof import('./discordMessagePayload');

describe('button emojis', () => {
  const payload = (emoji: string) => {
    const stored = m.normalizeStored({
      content: 'hi',
      buttons: [{ label: 'Open', url: 'https://stockism.app', emoji }],
    });
    return (m.buildDiscordPayload(stored).components[0]!.components as { emoji?: object }[])[0]!.emoji;
  };

  it('sends a server emoji by its id, so an imported message keeps it', () => {
    const live = { id: '123', name: 'px_link', animated: false };
    expect(m.emojiText(live)).toBe('<:px_link:123>');
    expect(payload(m.emojiText(live))).toEqual({ name: 'px_link', id: '123', animated: false });
  });

  it('sends a plain emoji by name', () => {
    expect(payload('🔥')).toEqual({ name: '🔥' });
    expect(payload('')).toBeUndefined();
  });
});

describe('unsupportedParts', () => {
  it('passes a message this editor could have made', () => {
    expect(
      m.unsupportedParts({
        embeds: [{ title: 'Hi', description: 'x', color: 1, image: { url: 'https://x' }, footer: { text: 'y' } }],
        components: [{ components: [{ type: 2, url: 'https://x' }] }],
      }),
    ).toEqual([]);
  });

  it('names what an edit would remove', () => {
    const lost = m.unsupportedParts({
      embeds: [{ fields: [{ name: 'a', value: 'b' }] }, {}],
      components: [{ components: [{ type: 2 }] }],
    });
    expect(lost).toHaveLength(3);
  });
});
