// Draws the limited-time seasonal shop pins (20x20 pixel art) into
// public/pins/shop/. Original artwork. Run: node scripts/pixel-shop-seasonal.cjs
// Thanksgiving 2026 (tg26_*), Christmas 2026 (xm26_*), and New Year's 2027 (ny27_*).
// The pins themselves (names, prices, sale window) live in src/crews.ts.
const fs = require('fs');
const path = require('path');
const { sprite } = require('./pixel-sprite.cjs');

const out = path.join(__dirname, '..', 'public', 'pins', 'shop');
fs.mkdirSync(out, { recursive: true });

const SEASON_PAL = {
  a: '#f0b860', // roast highlight
  A: '#c87533', // roast
  M: '#8a4416', // roast shadow
  h: '#f2d29b', // crust light
  H: '#d9a55a', // crust
  x: '#3d3a4b', // hat
  X: '#57536b', // hat highlight
  z: '#26242f', // hat band
  t: '#9fb3c8', // turkey head skin
  L: '#c9732b', // pumpkin dark
  e: '#e8e2cf', // cream shade
  o: '#fb9d4b', // pie top, pumpkin middle
  i: '#dfe9f5', // snow shade
  j: '#b0703c', // gingerbread
  J: '#7a4524', // gingerbread shadow
  u: '#ffe38a', // gold shine
  w: '#1f6b3f', // pine
};

// Fill every cell inside a tapered capsule from A to B (radius ra -> rb).
// colorAt(s, p): position along the axis (0 at A, 1 at B, unclamped) and
// distance across it (+ = right of travel).
const capsule = (px, [ax, ay], [bx, by], ra, rb, colorAt) => {
  const len = Math.hypot(bx - ax, by - ay);
  const ux = (bx - ax) / len;
  const uy = (by - ay) / len;
  for (let y = 0; y < 20; y++)
    for (let x = 0; x < 20; x++) {
      const dx = x + 0.5 - ax;
      const dy = y + 0.5 - ay;
      const t = Math.max(0, Math.min(1, (dx * ux + dy * uy) / len));
      const r = ra + (rb - ra) * t;
      if (Math.hypot(x + 0.5 - (ax + ux * t * len), y + 0.5 - (ay + uy * t * len)) <= r)
        px(x, y, colorAt((dx * ux + dy * uy) / len, -dx * uy + dy * ux));
    }
};

const ellipse = (px, cx, cy, rx, ry, color) => {
  for (let y = 0; y < 20; y++)
    for (let x = 0; x < 20; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      if (dx * dx + dy * dy <= 1) px(x, y, color);
    }
};

const pins = {
  // Thanksgiving 2026: a live turkey with its tail fanned out.
  tg26_turkey: ({ px, disc, rect }) => {
    const fan = ['R', 'y', 'Y', 'y'];
    for (let y = 0; y <= 13; y++)
      for (let x = 0; x < 20; x++) {
        const dx = x + 0.5 - 10;
        const dy = y + 0.5 - 12;
        const r = Math.hypot(dx, dy);
        if (r > 9.2) continue;
        const sector = Math.floor(((Math.atan2(-dy, dx) + Math.PI) / Math.PI) * 9) % 4;
        if (r > 6.6) px(x, y, fan[sector]);
        else if (r > 5) px(x, y, sector % 2 ? 'n' : 'm');
      }
    disc(10, 13.5, 4.4, 'n');
    disc(10, 15, 2.8, 'm');
    rect(8, 10, 8, 12, 'm');
    rect(12, 11, 12, 13, 'm');
    // neck, head, beak, wattle
    rect(9, 7, 10, 10, 't');
    disc(10, 5.5, 2.3, 't');
    px(8, 5, 'K');
    px(11, 5, 'K');
    rect(9, 6, 10, 6, 'Y');
    rect(10, 7, 10, 9, 'R');
    px(11, 8, 'R');
    // feet
    rect(7, 18, 8, 18, 'y');
    rect(11, 18, 12, 18, 'y');
  },

  // A meaty drumstick: big bulb, short bone.
  tg26_drumstick: ({ px, disc, line }) => {
    line(11, 8, 14, 5, 'W');
    line(12, 8, 15, 5, 'W');
    line(12, 9, 15, 6, 'S');
    disc(15.3, 3.5, 1.5, 'W');
    disc(16.7, 4.9, 1.5, 'W');
    px(16, 6, 'S');
    px(17, 5, 'S');
    capsule(px, [7, 13], [12, 8], 5.4, 1.9, (s, p) => (p > 2.2 || (s === 0 && p > 1.2) ? 'M' : 'A'));
    disc(5.5, 11, 1.9, 'a');
    px(8, 9, 'a');
    px(9, 8, 'a');
  },

  // A pilgrim's tall hat with a gold buckle.
  tg26_pilgrim: ({ px, rect }) => {
    for (let y = 3; y <= 13; y++) {
      const w = 4 + Math.floor((y - 3) / 4);
      rect(10 - w, y, 9 + w, y, 'x');
      px(11 - w, y, 'X');
    }
    rect(5, 3, 14, 3, 'X');
    rect(4, 10, 15, 12, 'z');
    rect(8, 9, 11, 13, 'Y');
    rect(9, 10, 10, 12, 'z');
    px(11, 13, 'y');
    px(11, 9, 'y');
    rect(1, 14, 18, 15, 'x');
    rect(2, 16, 17, 16, 'x');
    rect(1, 14, 18, 14, 'X');
  },

  // A slice of pumpkin pie with whipped cream.
  tg26_pie: ({ px, rect, disc }) => {
    for (let x = 2; x <= 15; x++) {
      const t = (x - 2) / 13;
      const top = Math.round(11 - t * 5);
      const bot = Math.round(11 + t);
      rect(x, top, x, bot, 'o');
      rect(x, bot + 1, x, bot + 4, 'y');
      px(x, bot + 4, 'L');
      px(x, bot + 5, 'H');
    }
    rect(15, 5, 17, 17, 'H');
    rect(15, 5, 17, 5, 'h');
    for (let y = 7; y <= 16; y += 3) px(16, y, 'h');
    disc(9, 7.5, 2.1, 'W');
    rect(9, 4, 9, 5, 'W');
    px(10, 5, 'W');
    rect(8, 9, 10, 9, 'e');
  },

  // A plump lobed pumpkin with a curly vine.
  tg26_pumpkin: ({ px, rect, line }) => {
    ellipse(px, 4.6, 12.6, 3.2, 5.0, 'L');
    ellipse(px, 15.4, 12.6, 3.2, 5.0, 'L');
    ellipse(px, 7.4, 12.4, 3.3, 5.8, 'y');
    ellipse(px, 12.6, 12.4, 3.3, 5.8, 'y');
    ellipse(px, 10, 12.2, 2.6, 6.2, 'o');
    rect(9, 8, 9, 10, 'O');
    rect(6, 9, 6, 10, 'O');
    // stem, vine, leaf
    rect(9, 4, 10, 6, 'G');
    rect(10, 3, 11, 3, 'G');
    px(9, 4, 'g');
    line(12, 5, 14, 4, 'g');
    rect(15, 2, 15, 3, 'g');
    px(14, 2, 'g');
    rect(5, 4, 7, 5, 'g');
    px(4, 4, 'g');
    px(8, 5, 'g');
    px(6, 6, 'G');
  },

  // An upright corn cob with its husks peeling down.
  tg26_corn: ({ px, rect }) => {
    for (let y = 2; y <= 15; y++)
      for (let x = 7; x <= 12; x++) {
        if (y === 2 && (x === 7 || x === 12)) continue;
        const lx = (x - 7 + (Math.floor(y / 2) % 2)) % 2;
        const ly = y % 2;
        const kernel = lx === 1 && ly === 1 ? 'y' : lx === 0 && ly === 0 ? 'h' : 'Y';
        px(x, y, x === 12 ? 'y' : kernel);
      }
    for (let y = 8; y <= 18; y++) {
      const t = (y - 8) / 10;
      const a = Math.round(4 + t * 3.5);
      const b = Math.round(5 + t * 4.5);
      for (const mx of [(x) => x, (x) => 19 - x]) {
        rect(Math.min(mx(a), mx(b)), y, Math.max(mx(a), mx(b)), y, 'g');
        px(mx(b), y, 'G');
      }
    }
    rect(9, 18, 10, 18, 'G');
  },

  // Christmas 2026: a striped candy cane, hook to the right.
  xm26_candycane: ({ px }) => {
    const stripe = (x, y) => ((x + y) % 4 < 2 ? 'R' : 'W');
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        const cx = x + 0.5;
        const cy = y + 0.5;
        const shaft = cx >= 6 && cx <= 9 && cy >= 7 && cy <= 18;
        const r = Math.hypot(cx - 10.5, cy - 7);
        const hook = cy <= 7 && r >= 1.6 && r <= 4.6;
        const tip = cx >= 12 && cx <= 15 && cy > 7 && cy <= 9;
        if (shaft || hook || tip) px(x, y, stripe(x, y));
      }
  },

  // A glass bauble with a gold band and cap.
  xm26_ornament: ({ px, rect, disc }) => {
    disc(10, 11.5, 6.6, 'R');
    disc(10, 11.5, 6.6, 'r', (x, y) => x + y > 25);
    rect(4, 11, 16, 12, 'Y');
    for (let x = 4; x <= 16; x += 2) px(x, 11, 'u');
    disc(7.5, 8.2, 1.3, 'q');
    px(7, 7, 'W');
    rect(8, 3, 12, 4, 'd');
    rect(9, 3, 11, 3, 'Y');
    px(10, 2, 'S');
    px(9, 1, 'S');
    px(11, 1, 'S');
    px(10, 0, 'S');
  },

  // A hung stocking: fur cuff, red body, green heel and toe.
  xm26_stocking: ({ px, rect, disc }) => {
    rect(6, 6, 11, 13, 'R');
    disc(11, 14.5, 3.6, 'R');
    rect(12, 12, 15, 17, 'R');
    disc(15, 15, 2.6, 'R');
    disc(16, 15.5, 2, 'w', (x) => x >= 16);
    disc(7.7, 15, 1.9, 'w', (x, y) => y >= 14 && x <= 8);
    rect(6, 9, 11, 9, 'r');
    rect(5, 2, 12, 5, 'W');
    rect(5, 5, 12, 5, 'i');
    px(6, 3, 'i');
    px(9, 2, 'i');
    px(11, 4, 'i');
  },

  // A gingerbread trader with a green up arrow: it only goes up.
  xm26_gingerbread: ({ px, rect, disc, line }) => {
    disc(9, 5, 3.2, 'j');
    rect(6, 8, 12, 14, 'j');
    rect(3, 9, 15, 11, 'j');
    rect(6, 15, 8, 18, 'j');
    rect(10, 15, 12, 18, 'j');
    rect(6, 14, 12, 14, 'J');
    px(8, 4, 'K');
    px(10, 4, 'K');
    line(8, 6, 10, 6, 'W');
    px(9, 7, 'j');
    px(9, 10, 'W');
    px(9, 12, 'W');
    for (const x of [3, 15]) rect(x, 9, x, 11, 'W');
    rect(6, 17, 8, 17, 'W');
    rect(10, 17, 12, 17, 'W');
    // the up arrow
    rect(17, 5, 17, 11, 'g');
    rect(16, 3, 18, 3, 'g');
    rect(15, 4, 19, 4, 'g');
    px(17, 2, 'g');
  },

  // A snowman in a top hat and red scarf.
  xm26_snowman: ({ px, rect, disc }) => {
    disc(10, 14, 5, 'W');
    disc(10, 14, 5, 'i', (x, y) => x + y > 27);
    disc(10, 7.8, 3.4, 'W');
    disc(10, 7.8, 3.4, 'i', (x, y) => x + y > 20);
    rect(7, 4, 13, 4, 'x');
    rect(8, 0, 12, 3, 'x');
    rect(8, 3, 12, 3, 'R');
    px(9, 7, 'K');
    px(11, 7, 'K');
    rect(11, 8, 13, 8, 'y');
    rect(7, 11, 13, 11, 'R');
    rect(12, 12, 13, 14, 'r');
    px(10, 13, 'K');
    px(10, 15, 'K');
  },

  // A wrapped present with a gold ribbon and bow.
  xm26_present: ({ px, rect, disc }) => {
    rect(3, 8, 16, 18, 'w');
    rect(3, 8, 16, 9, 'G');
    rect(9, 8, 10, 18, 'Y');
    rect(3, 12, 16, 13, 'Y');
    rect(10, 8, 10, 18, 'd');
    disc(6.8, 5.4, 2.4, 'Y');
    disc(13.2, 5.4, 2.4, 'Y');
    disc(6.8, 5.4, 1, 'd');
    disc(13.2, 5.4, 1, 'd');
    rect(9, 5, 10, 7, 'u');
    px(4, 10, 'g');
    px(15, 16, 'g');
  },

  // New Year's 2027: a big gold burst with a red and a blue one behind it.
  ny27_fireworks: ({ px, line, rect }) => {
    const burst = (cx, cy, r, core, mid, tip) => {
      for (const [dx, dy] of [
        [0, -1],
        [1, 0],
        [0, 1],
        [-1, 0],
        [0.72, -0.72],
        [0.72, 0.72],
        [-0.72, 0.72],
        [-0.72, -0.72],
      ]) {
        line(cx + dx * 2, cy + dy * 2, cx + dx * (r - 1), cy + dy * (r - 1), mid);
        px(cx + dx * r, cy + dy * r, tip);
      }
      rect(cx - 1, cy - 1, cx + 1, cy + 1, core);
    };
    burst(15, 14, 4, 'c', 'B', 'W');
    burst(4, 15, 3, 'q', 'R', 'W');
    burst(9, 7, 7, 'W', 'Y', 'u');
  },

  // A bottle of champagne and a full glass, bubbles rising.
  ny27_champagne: ({ px, rect }) => {
    rect(4, 1, 6, 1, 'd');
    rect(4, 2, 6, 6, 'Y');
    rect(6, 2, 6, 6, 'd');
    rect(4, 2, 4, 4, 'u');
    rect(4, 7, 6, 7, 'G');
    rect(3, 8, 7, 8, 'G');
    rect(2, 9, 8, 18, 'G');
    rect(7, 9, 8, 18, 'w');
    rect(3, 9, 3, 11, 'g');
    rect(2, 12, 8, 16, 'e');
    rect(2, 12, 8, 12, 'Y');
    rect(2, 16, 8, 16, 'Y');
    rect(4, 14, 6, 14, 'd');
    // the glass
    rect(12, 5, 17, 6, 'W');
    rect(12, 7, 17, 10, 'Y');
    rect(13, 11, 16, 12, 'Y');
    rect(12, 7, 17, 7, 'u');
    rect(17, 8, 17, 10, 'd');
    rect(16, 11, 16, 12, 'd');
    rect(13, 8, 13, 10, 'u');
    px(15, 9, 'W');
    px(14, 11, 'W');
    rect(14, 13, 15, 17, 'S');
    rect(12, 18, 17, 18, 'S');
    // bubbles
    px(14, 3, 'u');
    px(16, 2, 'W');
    px(12, 1, 'u');
  },

  // The ball coming down its pole, all lit up.
  ny27_ball: ({ px, rect, inDisc }) => {
    rect(9, 0, 10, 19, 'S');
    rect(10, 0, 10, 19, 's');
    rect(6, 18, 13, 19, 's');
    const tiles = ['c', 'V', 'q', 'B', 'Y', 'P'];
    const shade = ['B', 'v', 'Q', 'b', 'd', 'T'];
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        if (!inDisc(x, y, 10, 9.5, 7)) continue;
        const col = Math.floor((x - 3) / 2);
        const row = Math.floor((y - 2) / 2);
        px(x, y, (x + y > 23 ? shade : tiles)[(col * 2 + row * 5) % 6]);
      }
    rect(6, 5, 7, 6, 'W');
    px(8, 4, 'W');
    px(5, 7, 'W');
  },

  // A party popper going off to the upper right.
  ny27_popper: ({ px, line }) => {
    capsule(px, [2.5, 17.5], [9, 11], 0.8, 4, (s) => (Math.floor(s * 5) % 2 ? 'V' : 'Y'));
    line(6, 8, 12, 14, 'u');
    line(6, 7, 13, 14, 'd');
    line(10, 8, 11, 3, 'R');
    line(11, 3, 13, 1, 'R');
    line(12, 9, 16, 5, 'c');
    line(13, 11, 18, 12, 'g');
    for (const [x, y, c] of [
      [7, 3, 'Y'],
      [15, 2, 'q'],
      [18, 4, 'Y'],
      [14, 8, 'W'],
      [18, 8, 'R'],
      [15, 15, 'q'],
      [8, 5, 'B'],
    ]) {
      px(x, y, c);
      px(x + 1, y, c);
    }
  },

  // Party glasses with 2027 across the top.
  ny27_glasses: ({ px, rect, disc }) => {
    const digits = {
      2: ['###', '..#', '###', '#..', '###'],
      0: ['###', '#.#', '#.#', '#.#', '###'],
      7: ['###', '..#', '.#.', '.#.', '.#.'],
    };
    [2, 0, 2, 7].forEach((d, i) =>
      digits[d].forEach((row, y) =>
        [...row].forEach((c, x) => c === '#' && px(1 + i * 5 + x, 2 + y, i % 2 ? 'u' : 'Y')),
      ),
    );
    rect(0, 10, 19, 11, 'P');
    for (const cx of [5, 15]) {
      disc(cx, 13, 4.6, 'P');
      disc(cx, 13, 3.2, 'c');
      disc(cx, 13, 3.2, 'B', (x, y) => x - cx + y > 14);
      px(cx - 2, 11, 'W');
      px(cx - 1, 11, 'W');
    }
  },
};

for (const [name, draw] of Object.entries(pins))
  fs.writeFileSync(path.join(out, name + '.svg'), sprite(draw, SEASON_PAL));
console.log(`wrote ${Object.keys(pins).length} pins to public/pins/shop/`);
