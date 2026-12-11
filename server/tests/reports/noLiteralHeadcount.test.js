import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const srcRoot = join(dirname(fileURLToPath(import.meta.url)), '../../src');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (full.endsWith('.js')) out.push(full);
  }
  return out;
}

describe('no literal headcount', () => {
  it('server/src has no hardcoded 1600', () => {
    const hits = [];
    for (const file of walk(srcRoot)) {
      const text = readFileSync(file, 'utf8');
      if (text.includes('1600')) hits.push(file);
    }
    expect(hits).toEqual([]);
  });
});
