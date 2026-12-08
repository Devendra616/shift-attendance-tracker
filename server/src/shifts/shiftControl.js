export const SHIFTS = Object.freeze(['1st', '2nd', '3rd', 'General']);

export const DEFAULT_CLOSED_MESSAGE = 'This shift is closed. Contact Admin.';

/**
 * Local calendar date in a timezone as YYYY-MM-DD.
 * @param {Date} now
 * @param {string} tz
 * @returns {string}
 */
export function todayInZone(now, tz) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return fmt.format(now);
}

/**
 * @param {string} shift
 */
function assertShift(shift) {
  if (!SHIFTS.includes(shift)) {
    const err = new Error(`Invalid shift: ${shift}`);
    err.status = 400;
    throw err;
  }
}

/**
 * @param {import('pg').Pool} db
 * @param {string} date YYYY-MM-DD
 * @param {string} shift
 * @returns {Promise<{ isOpen: boolean, closedMessage: string }>}
 */
export async function getShiftControl(db, date, shift) {
  assertShift(shift);
  const res = await db.query(
    `SELECT is_open, closed_message FROM shift_control
     WHERE entry_date = $1 AND shift = $2`,
    [date, shift]
  );
  const row = res.rows[0];
  if (!row) {
    return { isOpen: false, closedMessage: DEFAULT_CLOSED_MESSAGE };
  }
  return { isOpen: row.is_open, closedMessage: row.closed_message };
}

/**
 * @param {import('pg').Pool} db
 * @param {string} date
 * @returns {Promise<Record<string, { isOpen: boolean, closedMessage: string }>>}
 */
export async function getAllShiftControls(db, date) {
  const out = {};
  for (const shift of SHIFTS) {
    out[shift] = await getShiftControl(db, date, shift);
  }
  return out;
}

/**
 * @param {import('pg').Pool} db
 * @param {{ id: number }} actor
 * @param {string} date
 * @param {string} shift
 * @param {{ isOpen: boolean, closedMessage?: string }} patch
 */
export async function setShiftControl(db, actor, date, shift, patch) {
  assertShift(shift);
  if (typeof patch?.isOpen !== 'boolean') {
    const err = new Error('isOpen is required');
    err.status = 400;
    throw err;
  }

  const existing = await db.query(
    `SELECT closed_message FROM shift_control WHERE entry_date = $1 AND shift = $2`,
    [date, shift]
  );
  const closedMessage =
    patch.closedMessage !== undefined && patch.closedMessage !== null && patch.closedMessage !== ''
      ? String(patch.closedMessage)
      : existing.rows[0]?.closed_message ?? DEFAULT_CLOSED_MESSAGE;

  await db.query(
    `INSERT INTO shift_control (entry_date, shift, is_open, closed_message, updated_by, updated_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (entry_date, shift) DO UPDATE SET
       is_open = EXCLUDED.is_open,
       closed_message = EXCLUDED.closed_message,
       updated_by = EXCLUDED.updated_by,
       updated_at = NOW()`,
    [date, shift, patch.isOpen, closedMessage, actor.id]
  );

  await db.query(
    `INSERT INTO audit_log (actor_id, action, target_type, target_id, details)
     VALUES ($1, $2, 'shift_control', $3, $4::jsonb)`,
    [
      actor.id,
      patch.isOpen ? 'shift.open' : 'shift.close',
      `${date}:${shift}`,
      JSON.stringify({ date, shift, isOpen: patch.isOpen, closedMessage }),
    ]
  );
}
