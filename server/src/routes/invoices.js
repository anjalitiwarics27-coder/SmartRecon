const express = require('express');
const router = express.Router();
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const { queryAll, queryOne, runSql, transaction } = require('../db/database');
const { extractDocument } = require('../services/extractor');
const { runReconciliation } = require('../services/reconciliation');
const { requireRole } = require('./auth');

// Multer storage for uploaded invoice files
const uploadDir = path.join(__dirname, '../../uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `invoice_${Date.now()}_${uuidv4().slice(0, 8)}${ext}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB limit
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf'];
    if (allowed.includes(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Invalid file format. Only text-based PDF files are supported.'));
    }
  }
});

// GET /api/invoices - list invoices
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const { status, search, limit = 50, offset = 0 } = req.query;

    let where = ' WHERE 1=1';
    const params = [];
    if (status && status !== 'ALL') {
      where += ' AND (i.status = ? OR r.status = ?)';
      params.push(status, status);
    }
    if (search) {
      where += ' AND (i.invoice_number LIKE ? OR i.supplier LIKE ? OR i.po_number LIKE ?)';
      const s = `%${search}%`;
      params.push(s, s, s);
    }

    const from = ' FROM invoices i LEFT JOIN reconciliations r ON i.id = r.invoice_id';
    const safeLimit = Math.min(500, Math.max(1, Number.parseInt(limit, 10) || 50));
    const safeOffset = Math.max(0, Number.parseInt(offset, 10) || 0);
    const invoices = queryAll(db, `SELECT i.*, r.status as recon_status, r.confidence_score, r.discrepancy_amount${from}${where} ORDER BY i.created_at DESC LIMIT ? OFFSET ?`, [...params, safeLimit, safeOffset]);
    const countRow = queryOne(db, `SELECT COUNT(DISTINCT i.id) as total${from}${where}`, params);

    res.json({ invoices, total: countRow?.total ?? invoices.length });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/invoices/:id - single invoice details
router.get('/:id', (req, res) => {
  try {
    const db = req.app.locals.db;
    const invoice = queryOne(db, `
      SELECT i.*, 
             r.id as recon_id,
             r.status as recon_status,
             r.confidence_score,
             r.discrepancy_amount,
             r.tolerance_rules_applied,
             r.notes as recon_notes,
             r.reconciliation_date,
             p.id as po_db_id,
             p.order_date as po_date,
             p.total_amount as po_total
      FROM invoices i
      LEFT JOIN reconciliations r ON i.id = r.invoice_id
      LEFT JOIN purchase_orders p ON r.po_id = p.id OR i.po_number = p.po_number
      WHERE i.id = ?
    `, [req.params.id]);

    if (!invoice) return res.status(404).json({ error: 'Invoice not found' });

    const items = queryAll(db, 'SELECT * FROM invoice_items WHERE invoice_id = ?', [invoice.id]);
    const discrepancies = invoice.recon_id
      ? queryAll(db, 'SELECT * FROM discrepancies WHERE reconciliation_id = ?', [invoice.recon_id])
      : [];
    const reviews = queryAll(db, 'SELECT * FROM reviews WHERE invoice_id = ? ORDER BY created_at DESC', [invoice.id]);

    res.json({
      ...invoice,
      items,
      discrepancies,
      reviews
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/invoices/upload - upload file, extract, and atomically persist + reconcile
function receivePdf(req, res, next) {
  upload.single('file')(req, res, err => {
    if (!err) return next();
    if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'PDF exceeds the 15 MB upload limit.' });
    return res.status(400).json({ error: err.message || 'Invalid file format. Only text-based PDF files are supported.' });
  });
}

router.post('/upload', requireRole('Admin', 'Finance Reviewer'), receivePdf, async (req, res) => {
  let uploadedPath = null;
  let keepUploadedFile = false;
  try {
    if (!req.file) return res.status(400).json({ error: 'No invoice file uploaded.' });
    uploadedPath = req.file.path;

    const db = req.app.locals.db;
    const fileBuffer = fs.readFileSync(uploadedPath);
    if (fileBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      return res.status(400).json({ error: 'Invalid PDF file. Only text-based PDF invoices are supported.' });
    }

    const originalName = req.file.originalname;
    const mimeType = req.file.mimetype;
    const extracted = await extractDocument(fileBuffer, mimeType, originalName);
    const invoiceId = uuidv4();
    const documentUrl = `/uploads/${req.file.filename}`;
    let reconResult = null;

    transaction(db, () => {
      runSql(db, `
        INSERT INTO invoices (
          id, invoice_number, po_number, supplier, invoice_date, due_date,
          subtotal, tax_amount, shipping, total_amount, currency,
          status, extracted_raw, document_url, file_type, review_status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        invoiceId, extracted.invoice_number, extracted.po_number || null, extracted.supplier,
        extracted.invoice_date, extracted.due_date || null, extracted.subtotal, extracted.tax_amount,
        extracted.shipping, extracted.total_amount, extracted.currency || 'USD', 'Uploaded',
        JSON.stringify(extracted), documentUrl, mimeType, 'Pending Review'
      ]);

      for (const item of extracted.items || []) {
        runSql(db, `
          INSERT INTO invoice_items (id, invoice_id, item_desc, quantity, unit_price, total_price)
          VALUES (?, ?, ?, ?, ?, ?)
        `, [uuidv4(), invoiceId, item.item_desc, item.quantity, item.unit_price, item.total_price]);
      }

      const autoMatchSetting = queryOne(db, "SELECT value FROM settings WHERE key = 'auto_match_on_upload'");
      if (!autoMatchSetting || autoMatchSetting.value === 'true') {
        reconResult = runReconciliation(db, invoiceId, req.user?.name || 'Upload Processing Agent', req.user?.role || 'System');
      }

      runSql(db, `
        INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, entity_id, details, ip_address)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, [
        uuidv4(), req.user?.name || 'Upload Processing Agent', req.user?.role || 'System', 'INVOICE_UPLOAD', 'INVOICE', invoiceId,
        `Uploaded ${originalName}. Extracted Invoice ${extracted.invoice_number} from ${extracted.supplier} ($${extracted.total_amount})`, req.ip || '127.0.0.1'
      ]);
    });

    keepUploadedFile = true;
    res.status(201).json({ message: 'Invoice uploaded and processed successfully', invoiceId, extracted, reconciliation: reconResult });
  } catch (err) {
    console.error('Upload processing error:', err);
    res.status(500).json({ error: err.message || 'Error processing uploaded file' });
  } finally {
    // A rejected or partially processed upload must not leave an orphan file behind.
    if (uploadedPath && !keepUploadedFile && fs.existsSync(uploadedPath)) {
      try { fs.unlinkSync(uploadedPath); } catch { /* preserve the original processing result */ }
    }
  }
});

// POST /api/invoices/:id/correct - user manual field correction
router.post('/:id/correct', requireRole('Admin', 'Finance Reviewer'), (req, res) => {
  try {
    const db = req.app.locals.db;
    const { id } = req.params;
    const { invoice_number, po_number, supplier, invoice_date, subtotal, tax_amount, shipping, total_amount, items } = req.body;

    const existing = queryOne(db, 'SELECT id FROM invoices WHERE id = ?', [id]);
    if (!existing) return res.status(404).json({ error: 'Invoice not found' });
    if (!invoice_number || !supplier || !invoice_date) return res.status(400).json({ error: 'Invoice number, supplier, and invoice date are required.' });
    if (items !== undefined && !Array.isArray(items)) return res.status(400).json({ error: 'items must be an array.' });

    const amounts = [subtotal, tax_amount, shipping, total_amount].map(strictFiniteNumber);
    if (amounts.some(value => value === null)) return res.status(400).json({ error: 'All monetary fields must be finite numbers.' });

    let reconResult;
    transaction(db, () => {
      runSql(db, `
        UPDATE invoices
        SET invoice_number = ?, po_number = ?, supplier = ?, invoice_date = ?,
            subtotal = ?, tax_amount = ?, shipping = ?, total_amount = ?
        WHERE id = ?
      `, [invoice_number, po_number || null, supplier, invoice_date, ...amounts, id]);

      if (Array.isArray(items)) {
        runSql(db, 'DELETE FROM invoice_items WHERE invoice_id = ?', [id]);
        for (const item of items) {
          const quantity = strictFiniteNumber(item.quantity);
          const unitPrice = strictFiniteNumber(item.unit_price);
          const totalPrice = strictFiniteNumber(item.total_price);
          if (!item.item_desc || quantity === null || unitPrice === null || totalPrice === null) {
            throw new Error('Every invoice line requires a description and finite quantity, unit price, and total price.');
          }
          runSql(db, `
            INSERT INTO invoice_items (id, invoice_id, item_desc, quantity, unit_price, total_price)
            VALUES (?, ?, ?, ?, ?, ?)
          `, [uuidv4(), id, item.item_desc, quantity, unitPrice, totalPrice]);
        }
      }

      reconResult = runReconciliation(db, id, req.user?.name || 'Reviewer', req.user?.role || 'Manual Correction');
    });

    res.json({ message: 'Invoice fields updated and re-reconciled', reconciliation: reconResult });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

function strictFiniteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

// DELETE /api/invoices/:id - delete record
router.delete('/:id', requireRole('Admin'), (req, res) => {
  try {
    const db = req.app.locals.db;
    const { id } = req.params;
    transaction(db, () => {
      runSql(db, 'DELETE FROM discrepancies WHERE reconciliation_id IN (SELECT id FROM reconciliations WHERE invoice_id = ?)', [id]);
      runSql(db, 'DELETE FROM reconciliations WHERE invoice_id = ?', [id]);
      runSql(db, 'DELETE FROM invoice_items WHERE invoice_id = ?', [id]);
      runSql(db, 'DELETE FROM reviews WHERE invoice_id = ?', [id]);
      runSql(db, 'DELETE FROM invoices WHERE id = ?', [id]);
    });

    res.json({ message: 'Invoice removed successfully' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
