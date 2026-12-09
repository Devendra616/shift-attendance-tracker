import { submitRollCall } from '../rollcall/submit.js';

/**
 * Admin proxy entry — reuses submitRollCall with the admin actor.
 * @param {import('pg').Pool} db
 * @param {object} adminUser
 * @param {{ sectionId: number, date: string, shift: string, lines: object[], reason?: string }} body
 */
export async function proxySubmit(db, adminUser, body) {
  if (adminUser?.role !== 'admin') {
    const err = new Error('Forbidden');
    err.status = 403;
    throw err;
  }
  return submitRollCall(db, {
    user: adminUser,
    sectionId: Number(body.sectionId),
    date: body.date,
    shift: body.shift,
    lines: body.lines,
    reason: body.reason,
  });
}
