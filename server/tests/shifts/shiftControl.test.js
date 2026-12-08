import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import request from 'supertest';
import { resetTestDatabase, createAppPool, createOwnerPool } from '../helpers/db.js';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import {
  getShiftControl,
  setShiftControl,
  todayInZone,
  DEFAULT_CLOSED_MESSAGE,
} from '../../src/shifts/shiftControl.js';
import { CSRF_HEADER } from '../../src/auth/sessions.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.office365.com',
  SMTP_FROM: 'devsingh@nmdc.co.in',
  APP_TIMEZONE: 'Asia/Kolkata',
  NODE_ENV: 'test',
});

const TEST_CSRF = 'test-csrf-token';
const DATE = '2026-03-15';
const SHIFT = '1st';

describe('shiftControl', () => {
  /** @type {import('pg').Pool} */
  let db;
  /** @type {import('pg').Pool} */
  let owner;
  let adminId;
  let timekeeperId;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();

    const admin = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('admin@test.local', 'x', 'admin') RETURNING id`
    );
    adminId = admin.rows[0].id;
    const tk = await owner.query(
      `INSERT INTO users (email, password_hash, role) VALUES ('tk@test.local', 'x', 'timekeeper') RETURNING id`
    );
    timekeeperId = tk.rows[0].id;
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM shift_control');
    await owner.query(`DELETE FROM audit_log WHERE action IN ('shift.open', 'shift.close')`);
  });

  function appAs(user) {
    return createApp({
      db,
      config,
      authMiddleware: (req, _res, next) => {
        req.user = user;
        req.csrfToken = TEST_CSRF;
        next();
      },
    });
  }

  it('default state is closed with the default message', async () => {
    const status = await getShiftControl(db, DATE, SHIFT);
    expect(status).toEqual({ isOpen: false, closedMessage: DEFAULT_CLOSED_MESSAGE });

    const res = await request(appAs({ id: timekeeperId, role: 'timekeeper' }))
      .get('/api/shifts/status')
      .query({ date: DATE });
    expect(res.status).toBe(200);
    expect(res.body.shifts['1st']).toEqual({
      isOpen: false,
      closedMessage: DEFAULT_CLOSED_MESSAGE,
    });
    expect(Object.keys(res.body.shifts)).toEqual(['1st', '2nd', '3rd', 'General']);
  });

  it('admin opens and closes a shift and both are audit logged', async () => {
    const actor = { id: adminId, role: 'admin' };
    await setShiftControl(db, actor, DATE, SHIFT, { isOpen: true });
    expect(await getShiftControl(db, DATE, SHIFT)).toMatchObject({ isOpen: true });

    await setShiftControl(db, actor, DATE, SHIFT, { isOpen: false });
    expect(await getShiftControl(db, DATE, SHIFT)).toMatchObject({ isOpen: false });

    const audit = await db.query(
      `SELECT action FROM audit_log
       WHERE target_id = $1 AND action IN ('shift.open', 'shift.close')
       ORDER BY id`,
      [`${DATE}:${SHIFT}`]
    );
    expect(audit.rows.map((r) => r.action)).toEqual(['shift.open', 'shift.close']);

    const res = await request(appAs(actor))
      .put(`/api/admin/shifts/${DATE}/2nd`)
      .set(CSRF_HEADER, TEST_CSRF)
      .send({ isOpen: true });
    expect(res.status).toBe(200);
    expect(res.body.isOpen).toBe(true);
  });

  it('custom closed message is returned', async () => {
    const message = 'Night shift closed for maintenance.';
    await setShiftControl(db, { id: adminId }, DATE, '3rd', {
      isOpen: false,
      closedMessage: message,
    });
    const status = await getShiftControl(db, DATE, '3rd');
    expect(status).toEqual({ isOpen: false, closedMessage: message });

    const res = await request(appAs({ id: adminId, role: 'admin' }))
      .get('/api/shifts/status')
      .query({ date: DATE });
    expect(res.body.shifts['3rd'].closedMessage).toBe(message);
  });

  it('timekeeper cannot change shift control', async () => {
    const res = await request(appAs({ id: timekeeperId, role: 'timekeeper' }))
      .put(`/api/admin/shifts/${DATE}/${SHIFT}`)
      .set(CSRF_HEADER, TEST_CSRF)
      .send({ isOpen: true });
    expect(res.status).toBe(403);
    expect(await getShiftControl(db, DATE, SHIFT)).toEqual({
      isOpen: false,
      closedMessage: DEFAULT_CLOSED_MESSAGE,
    });
  });

  it('todayInZone returns the local date for Asia/Kolkata near midnight', () => {
    const tz = 'Asia/Kolkata';
    // 2026-06-01 23:59 IST = 2026-06-01 18:29 UTC
    expect(todayInZone(new Date('2026-06-01T18:29:00.000Z'), tz)).toBe('2026-06-01');
    // 2026-06-02 00:00 IST = 2026-06-01 18:30 UTC
    expect(todayInZone(new Date('2026-06-01T18:30:00.000Z'), tz)).toBe('2026-06-02');
    // 2026-06-01 00:00 IST = 2026-05-31 18:30 UTC
    expect(todayInZone(new Date('2026-05-31T18:30:00.000Z'), tz)).toBe('2026-06-01');
  });
});
