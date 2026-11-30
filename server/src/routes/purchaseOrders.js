const express = require('express');
const router = express.Router();
const multer = require('multer');
const XLSX = require('xlsx');
const { v4: uuidv4 } = require('uuid');
const { queryAll, queryOne, runSql, transaction } = require('../db/database');
const { requireRole } = require('./auth');
const { parseSpreadsheet } = require('../services/excelParser');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }
});

// GET /api/purchase-orders - list POs
router.get('/', (req, res) => {
  try {
    const db = req.app.locals.db;
    const { search, status } = req.query;

    let sql = `
      SELECT p.*,
             COUNT(DISTINCT pi.id) as item_count,
             COUNT(DISTINCT i.id) as related_invoice_count
      FROM purchase_orders p
      LEFT JOIN po_items pi ON p.id = pi.po_id
      LEFT JOIN invoices i ON p.po_number = i.po_number
      WHERE 1=1
    `;
    const params = [];

    if (status && status !== 'ALL') {
      sql += ' AND p.status = ?';
      params.push(status);
    }

    if (search) {
      sql += ' AND (p.po_number LIKE ? OR p.supplier LIKE ?)';
      params.push(`%${search}%`, `%${search}%`);
    }

    sql += ' GROUP BY p.id ORDER BY p.order_date DESC';
    const pos = queryAll(db, sql, params);

    res.json({ purchaseOrders: pos });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// GET /api/purchase-orders/:id - single PO
router.get('/:id', (req, res) => {
  try {
    const db = req.app.locals.db;
    const po = queryOne(db, 'SELECT * FROM purchase_orders WHERE id = ?', [req.params.id]);
    if (!po) return res.status(404).json({ error: 'Purchase Order not found' });

    const items = queryAll(db, 'SELECT * FROM po_items WHERE po_id = ?', [po.id]);
    const relatedInvoices = queryAll(db, `
      SELECT i.*, r.status as recon_status
      FROM invoices i
      LEFT JOIN reconciliations r ON i.id = r.invoice_id
      WHERE i.po_number = ?
    `, [po.po_number]);

    res.json({
      ...po,
      items,
      relatedInvoices
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/purchase-orders/parse-file - preview Excel / CSV
router.post('/parse-file', upload.single('file'), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No spreadsheet file uploaded.' });
    }

    const preview = parseSpreadsheet(req.file.buffer, req.file.originalname);
    res.json(preview);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// POST /api/purchase-orders/import - atomically import rows with mapping
router.post('/import', requireRole('Admin', 'Finance Reviewer'), (req, res) => {
  try {
    const db = req.app.locals.db;
    const { rows, mapping = {} } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ error: 'No rows provided for import.' });
    }
    if (!mapping.po_number) {
      return res.status(400).json({ error: 'Map a purchase order number column before importing.' });
    }

    const poGroups = Object.create(null);
    const errors = [];
    const value = (row, key) => key ? row?.[key] : undefined;
    const money = number => Math.round((number + Number.EPSILON) * 100) / 100;

    for (let index = 0; index < rows.length; index++) {
      const row = rows[index];
      const rowNumber = index + 2; // header is spreadsheet row 1
      const poNum = String(value(row, mapping.po_number) || '').trim();
      if (!poNum) {
        errors.push({ row: rowNumber, error: 'Missing purchase order number.' });
        continue;
      }

      const quantity = Number(value(row, mapping.quantity));
      const unitPriceValue = value(row, mapping.unit_price);
      const unitPrice = unitPriceValue === undefined || unitPriceValue === null || unitPriceValue === '' ? 0 : Number(unitPriceValue);
      const lineTotalValue = value(row, mapping.total_amount);
      const hasLineTotal = lineTotalValue !== undefined && lineTotalValue !== null && lineTotalValue !== '';
      const lineTotal = hasLineTotal ? Number(lineTotalValue) : quantity * unitPrice;
      const itemDesc = String(value(row, mapping.item_desc) || '').trim();

      if (!itemDesc || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(unitPrice) || unitPrice < 0 || !Number.isFinite(lineTotal) || lineTotal < 0) {
        errors.push({ row: rowNumber, error: 'Invalid item description, quantity, unit price, or line total.' });
        continue;
      }

      if (!poGroups[poNum]) {
        const orderDate = normalizeOrderDate(value(row, mapping.order_date));
        if (!orderDate) {
          errors.push({ row: rowNumber, error: 'Missing or invalid order date.' });
          continue;
        }
        poGroups[poNum] = {
          po_number: poNum,
          supplier: String(value(row, mapping.supplier) || 'Unknown Supplier').trim(),
          order_date: orderDate,
          currency: String(value(row, mapping.currency) || 'USD').trim().toUpperCase(),
          tax_amount: nonNegativeNumber(value(row, mapping.tax_amount)),
          shipping: nonNegativeNumber(value(row, mapping.shipping)),
          status: String(value(row, mapping.status) || 'Approved').trim(),
          items: []
        };
      }

      poGroups[poNum].items.push({ item_desc: itemDesc, quantity, unit_price: unitPrice, total_price: money(lineTotal) });
    }

    const groups = Object.values(poGroups);
    if (groups.length === 0) return res.status(400).json({ error: 'No valid purchase-order rows to import.', errors });

    let createdCount = 0;
    let updatedCount = 0;
    transaction(db, () => {
      for (const group of groups) {
        const subtotal = money(group.items.reduce((sum, item) => sum + item.total_price, 0));
        const tax = money(group.tax_amount ?? 0);
        const shipping = money(group.shipping ?? 0);
        const total = money(subtotal + tax + shipping);
        const existingPo = queryOne(db, 'SELECT id FROM purchase_orders WHERE po_number = ?', [group.po_number]);
        const poId = existingPo ? existingPo.id : uuidv4();

        if (existingPo) {
          runSql(db, `
            UPDATE purchase_orders
            SET supplier = ?, order_date = ?, subtotal = ?, tax_amount = ?, shipping = ?, total_amount = ?, currency = ?, status = ?
            WHERE id = ?
          `, [group.supplier, group.order_date, subtotal, tax, shipping, total, group.currency, group.status, poId]);
          runSql(db, 'DELETE FROM po_items WHERE po_id = ?', [poId]);
          updatedCount++;
        } else {
          runSql(db, `
            INSERT INTO purchase_orders (id, po_number, supplier, order_date, subtotal, tax_amount, shipping, total_amount, currency, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `, [poId, group.po_number, group.supplier, group.order_date, subtotal, tax, shipping, total, group.currency, group.status]);
          createdCount++;
        }

        for (const item of group.items) {
          runSql(db, `
            INSERT INTO po_items (id, po_id, item_desc, quantity, unit_price, total_price, tax_rate)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `, [uuidv4(), poId, item.item_desc, item.quantity, item.unit_price, item.total_price, 0]);
        }
      }

      runSql(db, `INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, details) VALUES (?, ?, ?, ?, ?, ?)`, [
        uuidv4(), req.user?.name || 'Finance User', req.user?.role || 'Operations', 'PO_IMPORT', 'PURCHASE_ORDER',
        `Imported ${groups.length} Purchase Orders (${createdCount} created, ${updatedCount} updated); ${errors.length} invalid rows skipped.`
      ]);
    });

    res.json({ message: `Successfully processed ${groups.length} purchase orders.`, createdCount, updatedCount, errors });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function nonNegativeNumber(value) {
  if (value === undefined || value === null || value === '') return 0;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function normalizeOrderDate(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (!parsed) return null;
    return `${String(parsed.y).padStart(4, '0')}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
  }
  const raw = String(value).trim();
  let match = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) return validDate(match[1], match[2], match[3]);
  match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) return validDate(match[3], match[1], match[2]);
  return null;
}

function validDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

module.exports = router;
