import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';

// A browser call gives up after 70 seconds unless told otherwise. A function the
// server lets run longer must be declared with slowCallable, or the player (or
// the admin) reads a failure for work that is still going, and may run it twice.
const files = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : p.endsWith('.ts') ? [p] : [];
  });

const SERVER_LONG = new Set(
  files('functions/src').flatMap((f) =>
    [...fs.readFileSync(f, 'utf8').matchAll(/export const (\w+) = cf\(\{[^}]*timeoutSeconds: (\d+)/g)]
      .filter((m) => Number(m[2]) > 60)
      .map((m) => m[1]!),
  ),
);
const DECLARED = [
  ...fs
    .readFileSync('src/api/callables.ts', 'utf8')
    .matchAll(/export const \w+ = (callable|slowCallable)\b[\s\S]*?\(\s*'(\w+)'/g),
].map((m) => ({ kind: m[1]!, name: m[2]! }));

describe('long-running calls', () => {
  it('finds the declarations it checks', () => {
    expect(SERVER_LONG.has('sellPositions')).toBe(true);
    expect(DECLARED.length).toBeGreaterThan(50);
  });

  it('waits as long as the server does', () => {
    expect(DECLARED.filter((d) => d.kind === 'callable' && SERVER_LONG.has(d.name)).map((d) => d.name)).toEqual([]);
  });
});
