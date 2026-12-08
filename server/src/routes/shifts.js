import { Router } from 'express';
import { requireAuth, requireRole } from '../auth/middleware.js';
import {
  getAllShiftControls,
  setShiftControl,
  SHIFTS,
  todayInZone,
} from '../shifts/shiftControl.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function createShiftsRouter() {
  const router = Router();

  router.get('/status', requireAuth, async (req, res) => {
    try {
      const config = req.app.locals.config;
      const date =
        typeof req.query.date === 'string' && req.query.date
          ? req.query.date
          : todayInZone(new Date(), config.APP_TIMEZONE);
      if (!DATE_RE.test(date)) {
        return res.status(400).json({ error: 'Invalid date' });
      }
      const shifts = await getAllShiftControls(req.app.locals.db, date);
      return res.json({ date, shifts });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}

export function createAdminShiftsRouter() {
  const router = Router();

  router.put('/:date/:shift', requireRole('admin'), async (req, res) => {
    try {
      const { date, shift } = req.params;
      if (!DATE_RE.test(date)) {
        return res.status(400).json({ error: 'Invalid date' });
      }
      if (!SHIFTS.includes(shift)) {
        return res.status(400).json({ error: 'Invalid shift' });
      }
      await setShiftControl(req.app.locals.db, req.user, date, shift, {
        isOpen: req.body?.isOpen,
        closedMessage: req.body?.closedMessage,
      });
      const status = await getAllShiftControls(req.app.locals.db, date);
      return res.json({ date, shift, ...status[shift] });
    } catch (err) {
      return res.status(err.status || 500).json({ error: err.message });
    }
  });

  return router;
}
