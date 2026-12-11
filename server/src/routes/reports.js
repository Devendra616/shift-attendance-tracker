import { Router } from 'express';
import { requireRole } from '../auth/middleware.js';
import { strengthSummary } from '../reports/strength.js';
import { absenteeLog } from '../reports/absentees.js';
import { unaccountedReport } from '../reports/unaccounted.js';

export function createReportsRouter() {
  const router = Router();
  const allow = requireRole('admin', 'management');

  router.get('/strength', allow, async (req, res) => {
    try {
      const { date, shift } = req.query;
      if (!date || !shift) {
        return res.status(400).json({ error: 'date and shift are required' });
      }
      const result = await strengthSummary(req.app.locals.db, {
        date: String(date),
        shift: String(shift),
      });
      return res.json(result);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.get('/absentees', allow, async (req, res) => {
    try {
      const { date, shift } = req.query;
      if (!date) {
        return res.status(400).json({ error: 'date is required' });
      }
      const rows = await absenteeLog(req.app.locals.db, {
        date: String(date),
        shift: shift ? String(shift) : undefined,
      });
      return res.json({ rows });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.get('/unaccounted', allow, async (req, res) => {
    try {
      const { date, departmentId, sectionId } = req.query;
      if (!date) {
        return res.status(400).json({ error: 'date is required' });
      }
      const rows = await unaccountedReport(req.app.locals.db, {
        date: String(date),
        departmentId: departmentId != null && departmentId !== ''
          ? Number(departmentId)
          : undefined,
        sectionId: sectionId != null && sectionId !== ''
          ? Number(sectionId)
          : undefined,
      });
      return res.json({ rows });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}
