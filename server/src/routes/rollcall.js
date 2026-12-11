import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware.js';
import { assertSectionAccess } from '../access/sectionAccess.js';
import { getRollCall } from '../rollcall/expectedList.js';
import { getPullCandidates } from '../rollcall/pullCandidates.js';
import { getDraft, saveDraft } from '../rollcall/drafts.js';
import { submitRollCall } from '../rollcall/submit.js';
import { SHIFTS } from '../shifts/shiftControl.js';

export function createRollcallRouter() {
  const router = Router();

  router.get('/sections', requireRole('timekeeper'), async (req, res) => {
    try {
      const result = await req.app.locals.db.query(
        `SELECT s.id, s.name, d.name AS department
         FROM timekeeper_sections ts
         JOIN sections s ON s.id = ts.section_id
         JOIN departments d ON d.id = s.department_id
         WHERE ts.user_id = $1
         ORDER BY d.name, s.name`,
        [req.user.id]
      );
      return res.json({ sections: result.rows });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.get('/', requireAuth, async (req, res) => {
    try {
      const sectionId = Number(req.query.sectionId);
      const { date, shift } = req.query;
      if (!Number.isInteger(sectionId) || !date || !shift) {
        return res.status(400).json({ error: 'sectionId, date, and shift are required' });
      }
      const result = await getRollCall(req.app.locals.db, {
        user: req.user,
        sectionId,
        date: String(date),
        shift: String(shift),
      });
      return res.json(result);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.get('/pull-candidates', requireAuth, async (req, res) => {
    try {
      const sectionId = Number(req.query.sectionId);
      const { date, fromShift } = req.query;
      if (!Number.isInteger(sectionId) || !date || !fromShift) {
        return res.status(400).json({ error: 'sectionId, date, and fromShift are required' });
      }
      const result = await getPullCandidates(req.app.locals.db, {
        user: req.user,
        sectionId,
        date: String(date),
        fromShift: String(fromShift),
      });
      return res.json({ candidates: result });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.get('/draft', requireAuth, async (req, res) => {
    try {
      const sectionId = Number(req.query.sectionId);
      const { date, shift } = req.query;
      if (!Number.isInteger(sectionId) || !date || !shift || !SHIFTS.includes(String(shift))) {
        return res.status(400).json({ error: 'sectionId, date, and a valid shift are required' });
      }
      await assertSectionAccess(req.app.locals.db, req.user, sectionId);
      const draft = await getDraft(req.app.locals.db, {
        userId: req.user.id,
        sectionId,
        date: String(date),
        shift: String(shift),
      });
      return res.json({
        draft: draft
          ? { payload: draft.payload, updatedAt: draft.updated_at }
          : null,
      });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.put('/draft', requireAuth, async (req, res) => {
    try {
      const { sectionId, date, shift, lines } = req.body || {};
      await saveDraft(req.app.locals.db, {
        user: req.user,
        sectionId: Number(sectionId),
        date,
        shift,
        lines,
      });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.post('/submit', requireAuth, async (req, res) => {
    try {
      const { sectionId, date, shift, lines, reason } = req.body || {};
      const result = await submitRollCall(req.app.locals.db, {
        user: req.user,
        sectionId: Number(sectionId),
        date,
        shift,
        lines,
        reason,
      });
      return res.status(201).json(result);
    } catch (err) {
      const body = { error: err.message };
      if (err.missingEmployeeIds) body.missingEmployeeIds = err.missingEmployeeIds;
      return res.status(err.status || 500).json(body);
    }
  });

  return router;
}
