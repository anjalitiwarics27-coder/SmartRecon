const express = require('express');
const { v4: uuidv4 } = require('uuid');
const { queryAll, runSql } = require('../db/database');
const { requireRole } = require('./auth');

const router = express.Router();

// Public inquiry submission; messages are persisted for authenticated administrators.
router.post('/', (req, res) => {
  try {
    const { name, email, subject, message } = req.body;
    if (typeof name !== 'string' || !name.trim()) return res.status(400).json({ error: 'Full name is required.' });
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return res.status(400).json({ error: 'A valid work email is required.' });
    if (typeof message !== 'string' || !message.trim()) return res.status(400).json({ error: 'A message is required.' });
    if (name.length > 200 || email.length > 320 || message.length > 10000 || (subject?.length || 0) > 300) return res.status(400).json({ error: 'Inquiry is too long.' });

    runSql(req.app.locals.db, `
      INSERT INTO contact_messages (id, name, email, subject, message) VALUES (?, ?, ?, ?, ?)
    `, [uuidv4(), name.trim(), email.trim().toLowerCase(), typeof subject === 'string' ? subject.trim() : '', message.trim()]);
    res.status(201).json({ message: 'Your inquiry has been received.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/messages', requireRole('Admin'), (req, res) => {
  try {
    res.json({ messages: queryAll(req.app.locals.db, 'SELECT * FROM contact_messages ORDER BY created_at DESC LIMIT 200') });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
