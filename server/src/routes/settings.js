const express = require('express');
const router = express.Router();
const { v4: uuidv4 } = require('uuid');
const { queryAll, runSql, transaction } = require('../db/database');
const { requireRole } = require('./auth');

// GET /api/settings
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const rows = queryAll(db, 'SELECT key, value, description, updated_at FROM settings');
    const settings = {};
    rows.forEach(r => {
      settings[r.key] = r.value;
    });
    res.json({ settings, raw: rows });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// PUT /api/settings
const numericSettings = new Set(['amount_tolerance_percent', 'amount_tolerance_absolute', 'quantity_tolerance_percent', 'date_tolerance_days']);
const booleanSettings = new Set(['strict_line_items', 'auto_match_on_upload', 'require_approval_mismatch']);
const allowedSettings = new Set([...numericSettings, ...booleanSettings]);

router.put('/', requireRole('Admin'), (req, res) => {
  try {
    const db = req.app.locals.db;
    const updates = req.body;
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) return res.status(400).json({ error: 'Settings object is required.' });

    for (const [key, rawValue] of Object.entries(updates)) {
      if (!allowedSettings.has(key)) return res.status(400).json({ error: `Unsupported setting: ${key}` });
      if (numericSettings.has(key)) {
        const value = Number(rawValue);
        if (!Number.isFinite(value) || value < 0 || (key === 'date_tolerance_days' && !Number.isInteger(value))) {
          return res.status(400).json({ error: `${key} must be a valid non-negative number.` });
        }
      } else if (!['true', 'false', true, false].includes(rawValue)) {
        return res.status(400).json({ error: `${key} must be true or false.` });
      }
    }

    transaction(db, () => {
      for (const [key, value] of Object.entries(updates)) {
        const normalizedValue = booleanSettings.has(key) ? String(value).toLowerCase() : String(Number(value));
        runSql(db, `
          INSERT INTO settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)
          ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
        `, [key, normalizedValue]);
      }
      runSql(db, `INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, details) VALUES (?, ?, ?, ?, ?, ?)`, [
        uuidv4(), req.user?.name || 'Admin', req.user?.role || 'Admin', 'SETTINGS_UPDATE', 'SETTINGS', 'Updated reconciliation tolerances and system rules.'
      ]);
    });

    res.json({ message: 'Settings updated successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
