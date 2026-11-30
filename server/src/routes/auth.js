const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { v4: uuidv4 } = require('uuid');
const { queryOne, runSql, transaction } = require('../db/database');

const JWT_SECRET = process.env.JWT_SECRET || (
  process.env.NODE_ENV === 'production' ? null : 'smart-recon-development-secret-not-for-production'
);

if (!JWT_SECRET) {
  throw new Error('JWT_SECRET must be configured in production.');
}

function requireRole(...roles) {
  const allowed = roles.flat();
  return (req, res, next) => {
    if (!allowed.includes(req.user?.role)) return res.status(403).json({ error: 'You do not have permission to perform this action.' });
    next();
  };
}

// Middleware to authenticate JWT (accepts Authorization header or ?token= query for downloads)
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const headerToken = authHeader && authHeader.split(' ')[1];
  const token = headerToken || req.query?.token || req.body?.token;

  if (!token) {
    return res.status(401).json({ error: 'Authentication token required' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) return res.status(403).json({ error: 'Invalid or expired session' });
    req.user = user;
    next();
  });
}

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (typeof email !== 'string' || typeof password !== 'string' || !email || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const db = req.app.locals.db;
    const user = queryOne(db, 'SELECT * FROM users WHERE email = ?', [email.toLowerCase().trim()]);

    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const isValid = bcrypt.compareSync(password, user.password_hash);
    if (!isValid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const token = jwt.sign(
      { id: user.id, email: user.email, name: user.name, role: user.role, organization: user.organization },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    // Log login activity
    runSql(db, `INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, details) VALUES (?, ?, ?, ?, ?, ?)`, [
      uuidv4(), user.name, user.role, 'USER_LOGIN', 'AUTH', `User logged in from ${req.ip || '127.0.0.1'}`
    ]);

    res.json({
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        role: user.role,
        organization: user.organization
      }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/auth/register
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, organization } = req.body;
    if (typeof name !== 'string' || typeof email !== 'string' || !name.trim() || !email.trim() || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return res.status(400).json({ error: 'Enter a valid email address.' });

    if (typeof password !== 'string' || password.length < 8) {
      return res.status(400).json({ error: 'Password must be at least 8 characters long' });
    }

    const db = req.app.locals.db;
    const existing = queryOne(db, 'SELECT id FROM users WHERE email = ?', [email.toLowerCase().trim()]);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const id = uuidv4();
    const hash = bcrypt.hashSync(password, 10);
    const assignedRole = 'Finance Reviewer';
    const assignedOrg = typeof organization === 'string' && organization.trim() ? organization.trim() : 'Enterprise Finance Operations';

    const token = jwt.sign(
      { id, email: email.toLowerCase().trim(), name: name.trim(), role: assignedRole, organization: assignedOrg },
      JWT_SECRET,
      { expiresIn: '24h' }
    );

    // The user and registration audit are part of the same atomic database write.
    transaction(db, () => {
      runSql(db, `INSERT INTO users (id, name, email, password_hash, role, organization) VALUES (?, ?, ?, ?, ?, ?)`, [
        id, name.trim(), email.toLowerCase().trim(), hash, assignedRole, assignedOrg
      ]);
      runSql(db, `INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, details) VALUES (?, ?, ?, ?, ?, ?)`, [
        uuidv4(), name.trim(), assignedRole, 'USER_REGISTER', 'AUTH', 'New user registered account'
      ]);
    });

    res.status(201).json({
      token,
      user: { id, name: name.trim(), email: email.toLowerCase().trim(), role: assignedRole, organization: assignedOrg }
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/auth/me
router.get('/me', authenticateToken, (req, res) => {
  const db = req.app.locals.db;
  const user = queryOne(db, 'SELECT id, name, email, role, organization, created_at FROM users WHERE id = ?', [req.user.id]);
  if (!user) return res.status(404).json({ error: 'User not found' });
  res.json({ user });
});

// POST /api/auth/change-password
router.post('/change-password', authenticateToken, (req, res) => {
  const { currentPassword, newPassword } = req.body;
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'Current and new password required' });
  if (typeof newPassword !== 'string' || newPassword.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters long.' });

  const db = req.app.locals.db;
  const user = queryOne(db, 'SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!user) return res.status(401).json({ error: 'User not found.' });
  if (!bcrypt.compareSync(currentPassword, user.password_hash)) {
    return res.status(400).json({ error: 'Current password incorrect' });
  }

  const newHash = bcrypt.hashSync(newPassword, 10);
  transaction(db, () => {
    runSql(db, 'UPDATE users SET password_hash = ? WHERE id = ?', [newHash, req.user.id]);
    runSql(db, `INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
      uuidv4(), req.user.name || user.name, req.user.role || user.role, 'PASSWORD_CHANGE', 'AUTH', req.user.id, 'Password changed successfully.'
    ]);
    runSql(db, 'UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL', [req.user.id]);
  });
  res.json({ message: 'Password updated successfully' });
});

// POST /api/auth/forgot-password - issue a one-time, time-limited token without account enumeration.
router.post('/forgot-password', async (req, res) => {
  const genericMessage = 'If an account exists for this email, a reset request has been processed.';
  try {
    const email = typeof req.body.email === 'string' ? req.body.email.toLowerCase().trim() : '';
    const db = req.app.locals.db;
    const user = email ? queryOne(db, 'SELECT * FROM users WHERE email = ?', [email]) : null;
    const deliveryConfigured = Boolean(process.env.SMTP_HOST && process.env.SMTP_FROM && process.env.APP_URL);

    if (user && deliveryConfigured) {
      const token = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString();

      transaction(db, () => {
        runSql(db, 'UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL', [user.id]);
        runSql(db, 'INSERT INTO password_reset_tokens (id, user_id, token_hash, expires_at) VALUES (?, ?, ?, ?)', [uuidv4(), user.id, tokenHash, expiresAt]);
      });

      const resetUrl = `${process.env.APP_URL.replace(/\/$/, '')}/reset-password?token=${encodeURIComponent(token)}`;
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT || 587),
        secure: process.env.SMTP_SECURE === 'true',
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' } : undefined,
      });
      try {
        await transport.sendMail({
          from: process.env.SMTP_FROM,
          to: user.email,
          subject: 'Smart Recon password reset',
          text: `Reset your Smart Recon password within 30 minutes:\n${resetUrl}\n\nIf you did not request this, ignore this email.`,
          html: `<p>Reset your Smart Recon password within 30 minutes.</p><p><a href="${resetUrl}">Reset password</a></p><p>If you did not request this, ignore this email.</p>`,
        });
      } catch (err) {
        console.error('Password reset email delivery failed:', err.message);
      }
    }

    // Keep response timing/shape independent of whether the account exists.
    res.json({ message: genericMessage, deliveryConfigured });
  } catch (err) {
    console.error('Password reset request failed:', err.message);
    res.json({ message: genericMessage, deliveryConfigured: false });
  }
});

// POST /api/auth/reset-password
router.post('/reset-password', async (req, res) => {
  try {
    const { token, newPassword } = req.body;
    if (typeof token !== 'string' || !token) return res.status(400).json({ error: 'Reset token is required.' });
    if (typeof newPassword !== 'string' || newPassword.length < 8) return res.status(400).json({ error: 'New password must be at least 8 characters long.' });

    const db = req.app.locals.db;
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const reset = queryOne(db, `
      SELECT * FROM password_reset_tokens
      WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?
    `, [tokenHash, new Date().toISOString()]);
    if (!reset) return res.status(400).json({ error: 'Reset token is invalid, expired, or already used.' });

    const passwordHash = bcrypt.hashSync(newPassword, 10);
    transaction(db, () => {
      runSql(db, 'UPDATE users SET password_hash = ? WHERE id = ?', [passwordHash, reset.user_id]);
      runSql(db, 'UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE id = ?', [reset.id]);
      runSql(db, 'UPDATE password_reset_tokens SET used_at = CURRENT_TIMESTAMP WHERE user_id = ? AND used_at IS NULL', [reset.user_id]);
      const user = queryOne(db, 'SELECT name, role FROM users WHERE id = ?', [reset.user_id]);
      runSql(db, `INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)`, [
        uuidv4(), user?.name || 'User', user?.role || 'Finance Reviewer', 'PASSWORD_RESET', 'AUTH', reset.user_id, 'Password reset completed with a one-time token.'
      ]);
    });
    res.json({ message: 'Password updated successfully. You can now sign in.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = {
  router,
  authenticateToken,
  requireRole,
};
