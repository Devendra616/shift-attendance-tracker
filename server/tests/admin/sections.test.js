import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import { createAppPool, createOwnerPool, resetTestDatabase } from '../helpers/db.js';

const config = loadConfig({
  DATABASE_URL: 'postgres://attendance_app:changeme@localhost:5432/attendance_test',
  SESSION_SECRET: 'test-secret',
  SMTP_HOST: 'smtp.example.test',
  SMTP_FROM: 'attendance@example.test',
  APP_TIMEZONE: 'Asia/Kolkata',
  NODE_ENV: 'test',
});

describe('admin section list API', () => {
  let db;
  let owner;
  let admin;
  let management;
  let timekeeper;

  beforeAll(async () => {
    await resetTestDatabase();
    db = createAppPool();
    owner = createOwnerPool();
    const adminRow = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('sections-admin@test.local', 'x', 'admin') RETURNING id`
    );
    admin = { id: adminRow.rows[0].id, role: 'admin' };
    const managementRow = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('sections-management@test.local', 'x', 'management') RETURNING id`
    );
    management = { id: managementRow.rows[0].id, role: 'management' };
    const keeperRow = await owner.query(
      `INSERT INTO users (email, password_hash, role)
       VALUES ('sections-keeper@test.local', 'x', 'timekeeper') RETURNING id`
    );
    timekeeper = { id: keeperRow.rows[0].id, role: 'timekeeper' };
  }, 60000);

  afterAll(async () => {
    await db?.end();
    await owner?.end();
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

  it('returns organization sections to admin and management, but not timekeepers', async () => {
    const adminResponse = await request(appAs(admin)).get('/api/admin/sections');
    const managementResponse = await request(appAs(management)).get('/api/admin/sections');
    const timekeeperResponse = await request(appAs(timekeeper)).get('/api/admin/sections');

    expect(adminResponse.status).toBe(200);
    expect(adminResponse.body.sections.length).toBeGreaterThan(0);
    expect(adminResponse.body.sections[0]).toEqual(
      expect.objectContaining({ id: expect.any(Number), name: expect.any(String), department: expect.any(String) })
    );
    expect(managementResponse.status).toBe(200);
    expect(managementResponse.body.sections).toEqual(adminResponse.body.sections);
    expect(timekeeperResponse.status).toBe(403);
  });
});
