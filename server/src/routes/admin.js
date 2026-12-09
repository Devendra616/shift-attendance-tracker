import { Router } from 'express';
import { requireRole } from '../auth/middleware.js';
import { getTracker } from '../admin/tracker.js';
import { proxySubmit } from '../admin/proxy.js';
import {
  moveEmployee,
  updateEmployee,
  createEmployee,
  listEmployees,
} from '../admin/employees.js';
import { unlockSubmission } from '../admin/unlock.js';
import { listAudit } from '../admin/audit.js';
import { assignTimekeeper, unassignTimekeeper } from '../admin/users.js';

export function createAdminRouter() {
  const router = Router();

  router.get('/tracker', requireRole('admin', 'management'), async (req, res) => {
    try {
      const { date, shift } = req.query;
      if (!date || !shift) {
        return res.status(400).json({ error: 'date and shift are required' });
      }
      const rows = await getTracker(req.app.locals.db, String(date), String(shift));
      return res.json({ rows });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/proxy', requireRole('admin'), async (req, res) => {
    try {
      const result = await proxySubmit(req.app.locals.db, req.user, req.body || {});
      return res.status(201).json(result);
    } catch (err) {
      const body = { error: err.message };
      if (err.missingEmployeeIds) body.missingEmployeeIds = err.missingEmployeeIds;
      return res.status(err.status || 500).json(body);
    }
  });

  router.get('/employees', requireRole('admin', 'management'), async (req, res) => {
    try {
      const rows = await listEmployees(req.app.locals.db, {
        sectionId: req.query.sectionId ? Number(req.query.sectionId) : undefined,
        q: req.query.q ? String(req.query.q) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        offset: req.query.offset ? Number(req.query.offset) : undefined,
      });
      return res.json({ employees: rows });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/employees', requireRole('admin'), async (req, res) => {
    try {
      const emp = await createEmployee(req.app.locals.db, req.user, req.body || {});
      return res.status(201).json(emp);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/employees/:id/move', requireRole('admin'), async (req, res) => {
    try {
      await moveEmployee(
        req.app.locals.db,
        req.user,
        Number(req.params.id),
        Number(req.body?.toSectionId),
        req.body?.note
      );
      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.patch('/employees/:id', requireRole('admin'), async (req, res) => {
    try {
      const emp = await updateEmployee(
        req.app.locals.db,
        req.user,
        Number(req.params.id),
        req.body || {}
      );
      return res.json(emp);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/submissions/:id/unlock', requireRole('admin'), async (req, res) => {
    try {
      await unlockSubmission(
        req.app.locals.db,
        req.user,
        Number(req.params.id),
        req.body?.reason
      );
      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.get('/audit', requireRole('admin', 'management'), async (req, res) => {
    try {
      const rows = await listAudit(req.app.locals.db, {
        from: String(req.query.from || ''),
        to: String(req.query.to || ''),
        actorId: req.query.actorId ? Number(req.query.actorId) : undefined,
        limit: req.query.limit ? Number(req.query.limit) : undefined,
        offset: req.query.offset ? Number(req.query.offset) : undefined,
      });
      return res.json({ rows });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/timekeepers', requireRole('admin'), async (req, res) => {
    try {
      const result = await assignTimekeeper(
        req.app.locals.db,
        req.user,
        req.app.locals.mailer,
        req.body || {}
      );
      return res.status(201).json(result);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.delete('/timekeepers/:userId', requireRole('admin'), async (req, res) => {
    try {
      await unassignTimekeeper(req.app.locals.db, req.user, Number(req.params.userId));
      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}
