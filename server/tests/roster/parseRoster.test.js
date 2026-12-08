import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseRosterFile } from '../../src/roster/parseRoster.js';

const fixtures = join(dirname(fileURLToPath(import.meta.url)), '../fixtures');

describe('parseRosterFile', () => {
  it('accepts xlsx and trims spaces / matches cadre case-insensitively', async () => {
    const buffer = readFileSync(join(fixtures, 'roster-good.xlsx'));
    const { rows, errors } = await parseRosterFile(buffer, 'roster-good.xlsx');
    expect(errors.filter((e) => e.field === 'cadre')).toHaveLength(0);
    expect(rows[0].cadre).toBe('JO');
    expect(rows[0].employeeCode).toBe('E100');
    expect(rows[1].defaultShift).toBeNull();
  });

  it('accepts csv', async () => {
    const buffer = readFileSync(join(fixtures, 'roster-good.csv'));
    const { rows, errors } = await parseRosterFile(buffer, 'roster-good.csv');
    expect(errors.filter((e) => e.message.startsWith('Unknown cadre'))).toHaveLength(0);
    expect(rows).toHaveLength(2);
  });

  it('rejects unknown cadre with row number', async () => {
    const buffer = readFileSync(join(fixtures, 'roster-bad.xlsx'));
    const { errors } = await parseRosterFile(buffer, 'roster-bad.xlsx');
    const cadreErr = errors.find((e) => e.field === 'cadre');
    expect(cadreErr).toBeTruthy();
    expect(cadreErr.rowNumber).toBe(2);
  });

  it('rejects duplicate employeeCode with both row numbers', async () => {
    const buffer = readFileSync(join(fixtures, 'roster-bad.xlsx'));
    const { errors } = await parseRosterFile(buffer, 'roster-bad.xlsx');
    const dups = errors.filter((e) => e.message.includes('Duplicate'));
    expect(dups.length).toBeGreaterThanOrEqual(2);
    expect(dups.map((d) => d.rowNumber).sort()).toEqual([3, 4]);
  });

  it('Unassigned or blank shift becomes null', async () => {
    const buffer = readFileSync(join(fixtures, 'roster-good.xlsx'));
    const { rows } = await parseRosterFile(buffer, 'roster-good.xlsx');
    expect(rows[1].defaultShift).toBeNull();
    expect(rows[2].defaultShift).toBeNull();
  });
});
