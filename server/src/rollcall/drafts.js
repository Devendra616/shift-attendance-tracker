import { assertSectionAccess } from '../access/sectionAccess.js';
import { SHIFTS } from '../shifts/shiftControl.js';

/**
 * @param {import('pg').Pool} db
 * @param {{ user: object, sectionId: number, date: string, shift: string, lines: unknown }} args
 */
export async function saveDraft(db, { user, sectionId, date, shift, lines }) {
  if (!SHIFTS.includes(shift)) {
    const err = new Error('Invalid shift');
    err.status = 400;
    throw err;
  }
  await assertSectionAccess(db, user, sectionId);

  await db.query(
    `INSERT INTO drafts (user_id, section_id, entry_date, shift, payload, updated_at)
     VALUES ($1, $2, $3, $4, $5::jsonb, NOW())
     ON CONFLICT (user_id, section_id, entry_date, shift) DO UPDATE SET
       payload = EXCLUDED.payload,
       updated_at = NOW()`,
    [user.id, sectionId, date, shift, JSON.stringify({ lines: lines ?? [] })]
  );
}

/**
 * @param {import('pg').Pool} db
 * @param {{ userId: number, sectionId: number, date: string, shift: string }} args
 */
export async function getDraft(db, { userId, sectionId, date, shift }) {
  const res = await db.query(
    `SELECT payload, updated_at FROM drafts
     WHERE user_id = $1 AND section_id = $2 AND entry_date = $3 AND shift = $4`,
    [userId, sectionId, date, shift]
  );
  return res.rows[0] ?? null;
}
