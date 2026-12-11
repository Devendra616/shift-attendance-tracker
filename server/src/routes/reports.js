import { Router } from 'express';
import { requireRole } from '../auth/middleware.js';
import { strengthSummary } from '../reports/strength.js';
import { absenteeLog } from '../reports/absentees.js';
import { unaccountedReport } from '../reports/unaccounted.js';
import {
  createStrengthWorkbook,
  createUnaccountedPdf,
  createUnaccountedWorkbook,
} from '../reports/exports.js';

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

  router.get('/strength.xlsx', allow, async (req, res) => {
    try {
      const { date, shift } = req.query;
      if (!date || !shift) {
        return res.status(400).json({ error: 'date and shift are required' });
      }
      const result = await strengthSummary(req.app.locals.db, {
        date: String(date),
        shift: String(shift),
      });
      const file = await createStrengthWorkbook(result);
      const filename = `attendance-strength-${safeFilenamePart(date)}-${safeFilenamePart(shift)}.xlsx`;
      return res
        .set('Cache-Control', 'no-store')
        .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .attachment(filename)
        .send(file);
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

  router.get('/unaccounted.xlsx', allow, async (req, res) => {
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
      const file = await createUnaccountedWorkbook(rows);
      return res
        .set('Cache-Control', 'no-store')
        .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        .attachment(`unaccounted-${safeFilenamePart(date)}.xlsx`)
        .send(file);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  router.get('/unaccounted.pdf', allow, async (req, res) => {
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
      const file = await createUnaccountedPdf(rows, String(date));
      return res
        .set('Cache-Control', 'no-store')
        .type('application/pdf')
        .attachment(`unaccounted-${safeFilenamePart(date)}.pdf`)
        .send(file);
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}

function safeFilenamePart(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '_');
}
