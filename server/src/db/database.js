const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const dbFilePath = path.join(__dirname, '../../smart_recon.sqlite');
let dbInstance = null;
const transactionDepth = new WeakMap();

async function getDb() {
  if (dbInstance) return dbInstance;

  const SQL = await initSqlJs();

  if (fs.existsSync(dbFilePath)) {
    const fileBuffer = fs.readFileSync(dbFilePath);
    dbInstance = new SQL.Database(fileBuffer);
  } else {
    dbInstance = new SQL.Database();
  }

  dbInstance.run('PRAGMA foreign_keys = ON;');
  initSchema(dbInstance);
  saveDb(dbInstance);
  return dbInstance;
}

function saveDb(db = dbInstance) {
  if (!db) return;
  const temporaryPath = `${dbFilePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    const buffer = Buffer.from(db.export());
    fs.writeFileSync(temporaryPath, buffer);
    fs.renameSync(temporaryPath, dbFilePath);
  } catch (err) {
    try { if (fs.existsSync(temporaryPath)) fs.unlinkSync(temporaryPath); } catch { /* retain original error */ }
    console.error('Error saving SQLite database to disk:', err);
    throw err;
  }
}

function initSchema(db) {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Finance Reviewer',
      organization TEXT DEFAULT 'Volt Enterprise Ltd',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS contact_messages (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      subject TEXT,
      message TEXT NOT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      read_at DATETIME
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at DATETIME NOT NULL,
      used_at DATETIME,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      po_number TEXT UNIQUE NOT NULL,
      supplier TEXT NOT NULL,
      order_date TEXT NOT NULL,
      subtotal REAL NOT NULL,
      tax_amount REAL NOT NULL,
      shipping REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      currency TEXT DEFAULT 'USD',
      status TEXT DEFAULT 'Approved',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS po_items (
      id TEXT PRIMARY KEY,
      po_id TEXT NOT NULL,
      item_desc TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      total_price REAL NOT NULL,
      tax_rate REAL DEFAULT 0.18,
      FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id TEXT PRIMARY KEY,
      invoice_number TEXT NOT NULL,
      po_number TEXT,
      supplier TEXT NOT NULL,
      invoice_date TEXT NOT NULL,
      due_date TEXT,
      subtotal REAL NOT NULL,
      tax_amount REAL NOT NULL,
      shipping REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      currency TEXT DEFAULT 'USD',
      status TEXT DEFAULT 'Uploaded',
      extracted_raw TEXT,
      document_url TEXT,
      file_type TEXT,
      review_status TEXT DEFAULT 'Pending Review',
      reviewer_id TEXT,
      reviewer_notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS invoice_items (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      item_desc TEXT NOT NULL,
      quantity REAL NOT NULL,
      unit_price REAL NOT NULL,
      total_price REAL NOT NULL,
      FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reconciliations (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      po_id TEXT,
      status TEXT NOT NULL,
      confidence_score REAL DEFAULT 100,
      discrepancy_amount REAL DEFAULT 0,
      tolerance_rules_applied TEXT,
      reconciliation_date DATETIME DEFAULT CURRENT_TIMESTAMP,
      notes TEXT,
      FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS discrepancies (
      id TEXT PRIMARY KEY,
      reconciliation_id TEXT NOT NULL,
      field_name TEXT NOT NULL,
      expected_value TEXT,
      actual_value TEXT,
      variance_amount REAL DEFAULT 0,
      severity TEXT NOT NULL DEFAULT 'MEDIUM',
      description TEXT NOT NULL,
      FOREIGN KEY (reconciliation_id) REFERENCES reconciliations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reviews (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL,
      reconciliation_id TEXT,
      reviewer_name TEXT NOT NULL,
      action TEXT NOT NULL,
      reason TEXT NOT NULL,
      notes TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      details TEXT,
      ip_address TEXT DEFAULT '127.0.0.1',
      timestamp DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      link TEXT,
      is_read INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      description TEXT,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

// Helper query wrappers for sql.js
function queryAll(db, sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function queryOne(db, sql, params = []) {
  const rows = queryAll(db, sql, params);
  return rows.length > 0 ? rows[0] : null;
}

function runSql(db, sql, params = []) {
  db.run(sql, params);
  if (!transactionDepth.get(db)) saveDb(db);
}

/**
 * Synchronous SQLite transaction: BEGIN → fn() → COMMIT on success,
 * ROLLBACK on error. Provides ACID semantics for multi-statement writes.
 */
function transaction(db, fn) {
  const depth = transactionDepth.get(db) || 0;

  // SQLite has no nested transactions; nested callers join the outer transaction.
  if (depth > 0) {
    transactionDepth.set(db, depth + 1);
    try {
      return fn();
    } finally {
      transactionDepth.set(db, depth);
    }
  }

  db.run('BEGIN');
  transactionDepth.set(db, 1);
  let result;
  try {
    result = fn();
    db.run('COMMIT');
  } catch (err) {
    transactionDepth.set(db, 0);
    try { db.run('ROLLBACK'); } catch (rbErr) { console.error('Rollback failed:', rbErr); }
    throw err;
  }
  transactionDepth.set(db, 0);
  saveDb(db);
  return result;
}

module.exports = {
  getDb,
  saveDb,
  queryAll,
  queryOne,
  runSql,
  transaction,
};
