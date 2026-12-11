import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { setSectionTimekeepers } from '../../src/access/sectionAccess.js';
import { createAppPool, createOwnerPool, resetTestDatabase } from '../helpers/db.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.example.test',
  SMTP_FROM: 'attendance@example.test',
  APP_TIMEZONE: 'Asia/Kolkata',
  NODE_ENV: 'test',
});

describe('timekeeper UI API', () => {
  let db;
  let owner;
  let timekeeper;
  let unassignedTimekeeper;
  let admin;
  let sectionId;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();
    const section = await owner.query(
      `SELECT s.id FROM sections s
       JOIN departments d ON d.id = s.department_id
       WHERE d.name = 'Civil' AND s.name = 'Civil'`
    );
    sectionId = section.rows[0].id;

    const keeper = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('ui-keeper@test.local', 'x', 'timekeeper') RETURNING id`
    );
    timekeeper = { id: keeper.rows[0].id, role: 'timekeeper' };
    const unassigned = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('ui-unassigned@test.local', 'x', 'timekeeper') RETURNING id`
    );
    unassignedTimekeeper = { id: unassigned.rows[0].id, role: 'timekeeper' };
    const adminRow = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('ui-admin@test.local', 'x', 'admin') RETURNING id`
    );
    admin = { id: adminRow.rows[0].id, role: 'admin' };
    await setSectionTimekeepers(db, admin, sectionId, [timekeeper.id]);
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
  });

  beforeEach(async () => {
    await owner.query('DELETE FROM drafts');
  });

  function appAs(user) {
    return createApp({
      db,
      config,
      authMiddleware: (req, _res, next) => {
        req.user = user;
        req.csrfToken = 'test-csrf-token';
        next();
      },
    });
  }

  it('lists only sections assigned to the authenticated timekeeper', async () => {
    const res = await request(appAs(timekeeper)).get('/api/rollcall/sections');
    expect(res.status).toBe(200);
    expect(res.body.sections).toEqual([
      expect.objectContaining({ id: sectionId, name: 'Civil', department: 'Civil' }),
    ]);

    const empty = await request(appAs(unassignedTimekeeper)).get('/api/rollcall/sections');
    expect(empty.status).toBe(200);
    expect(empty.body.sections).toEqual([]);

    const forbidden = await request(appAs(admin)).get('/api/rollcall/sections');
    expect(forbidden.status).toBe(403);
  });

  it('restores a saved draft only for a section the user can access', async () => {
    const app = appAs(timekeeper);
    const query = { sectionId, date: '2026-12-11', shift: '1st' };
    const empty = await request(app).get('/api/rollcall/draft').query(query);
    expect(empty.status).toBe(200);
    expect(empty.body.draft).toBeNull();

    const save = await request(app)
      .put('/api/rollcall/draft')
      .set('x-csrf-token', 'test-csrf-token')
      .send({
        ...query,
        lines: [{ employeeId: 12, status: 'leave', weeklyOffConfirmed: false }],
      });
    expect(save.status).toBe(200);

    const restored = await request(app).get('/api/rollcall/draft').query(query);
    expect(restored.status).toBe(200);
    expect(restored.body.draft.payload.lines).toEqual([
      { employeeId: 12, status: 'leave', weeklyOffConfirmed: false },
    ]);

    const denied = await request(appAs(unassignedTimekeeper))
      .get('/api/rollcall/draft')
      .query(query);
    expect(denied.status).toBe(403);
  });
});
