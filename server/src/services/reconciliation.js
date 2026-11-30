const { v4: uuidv4 } = require('uuid');
const { queryOne, queryAll, runSql, transaction } = require('../db/database');

const MONEY_EPSILON = 0.01;
const QUANTITY_EPSILON = 0.001;

function money(value) {
  return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}

function finiteNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function normalizeText(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function normalizePoNumber(value) {
  return normalizeText(value);
}

function normalizeDescription(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function descriptionMatches(invoiceDescription, poDescription, strictItems) {
  const invoice = normalizeDescription(invoiceDescription);
  const po = normalizeDescription(poDescription);
  if (!invoice || !po) return false;
  if (invoice === po) return true;
  return !strictItems && (invoice.includes(po) || po.includes(invoice));
}

function supplierMatches(invoiceSupplier, poSupplier) {
  const invoice = normalizeText(invoiceSupplier);
  const po = normalizeText(poSupplier);
  return Boolean(invoice && po && invoice === po);
}

function parseDateOnly(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  let match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let year;
  let month;
  let day;

  if (match) {
    [, year, month, day] = match;
  } else {
    match = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (!match) return null;
    // Reconciliation accepts ISO dates and unambiguous US slash dates from imports.
    month = match[1].padStart(2, '0');
    day = match[2].padStart(2, '0');
    year = match[3];
  }

  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
  return Date.UTC(y, m - 1, d);
}

function isValidDateOnly(value) {
  return parseDateOnly(value) !== null;
}

function nonNegativeSetting(value, fallback) {
  const parsed = finiteNumber(value);
  return parsed !== null && parsed >= 0 ? parsed : fallback;
}

function discrepancy(fieldName, expected, actual, variance, severity, description) {
  return {
    field_name: fieldName,
    expected_value: String(expected),
    actual_value: String(actual),
    variance_amount: money(variance || 0),
    severity,
    description,
  };
}

function addAmountCheck(discrepancies, fieldName, expected, actual, description, severity = 'LOW') {
  const expectedAmount = finiteNumber(expected) ?? 0;
  const actualAmount = finiteNumber(actual) ?? 0;
  const variance = money(actualAmount - expectedAmount);
  if (Math.abs(variance) <= MONEY_EPSILON) return;
  discrepancies.push(discrepancy(
    fieldName,
    `$${money(expectedAmount).toFixed(2)}`,
    `$${money(actualAmount).toFixed(2)}`,
    variance,
    severity,
    `${description} Variance: $${variance.toFixed(2)}.`
  ));
}

function runReconciliation(db, invoiceId, actorName = 'System Engine', actorRole = 'Automated Agent') {
  return transaction(db, () => runReconciliationInTransaction(db, invoiceId, actorName, actorRole));
}

function runReconciliationInTransaction(db, invoiceId, actorName, actorRole) {
  const invoice = queryOne(db, 'SELECT * FROM invoices WHERE id = ?', [invoiceId]);
  if (!invoice) throw new Error(`Invoice with ID ${invoiceId} not found.`);

  const invoiceItems = queryAll(db, 'SELECT * FROM invoice_items WHERE invoice_id = ?', [invoiceId]);
  const settingsRows = queryAll(db, 'SELECT key, value FROM settings');
  const settings = Object.fromEntries(settingsRows.map(row => [row.key, row.value]));

  const amountTolPct = nonNegativeSetting(settings.amount_tolerance_percent, 1.0);
  const amountTolAbs = nonNegativeSetting(settings.amount_tolerance_absolute, 10.0);
  const qtyTolPct = nonNegativeSetting(settings.quantity_tolerance_percent, 0.0);
  const dateTolDays = Math.floor(nonNegativeSetting(settings.date_tolerance_days, 15));
  const strictItems = settings.strict_line_items === undefined
    ? true
    : String(settings.strict_line_items).toLowerCase() === 'true';

  const discrepancies = [];
  let extractedMeta = {};
  try {
    if (invoice.extracted_raw) extractedMeta = JSON.parse(invoice.extracted_raw);
  } catch {
    extractedMeta = {};
  }

  // Stage 6: document integrity is checked before trusting any amount or match.
  const corruptFlags = Array.isArray(extractedMeta.corruptFlags)
    ? extractedMeta.corruptFlags.filter(Boolean).map(String)
    : [];
  const invalidInvoiceFields = [];
  if (!invoice.invoice_number || !String(invoice.invoice_number).trim()) invalidInvoiceFields.push('missing invoice number');
  if (!invoice.supplier || !String(invoice.supplier).trim()) invalidInvoiceFields.push('missing supplier');
  if (!isValidDateOnly(invoice.invoice_date)) invalidInvoiceFields.push('invalid invoice date');

  for (const field of ['subtotal', 'tax_amount', 'shipping', 'total_amount']) {
    const value = finiteNumber(invoice[field]);
    if (value === null) invalidInvoiceFields.push(`invalid ${field}`);
  }
  if ((finiteNumber(invoice.total_amount) ?? 0) < 0) invalidInvoiceFields.push('negative invoice total');

  for (const item of invoiceItems) {
    if (!item.item_desc || !String(item.item_desc).trim()) invalidInvoiceFields.push('invoice line missing description');
    if (finiteNumber(item.quantity) === null || finiteNumber(item.unit_price) === null || finiteNumber(item.total_price) === null) {
      invalidInvoiceFields.push(`invalid numeric value on invoice line "${item.item_desc || 'unknown'}"`);
    } else if ((finiteNumber(item.quantity) ?? 0) < 0) {
      invalidInvoiceFields.push(`negative quantity on invoice line "${item.item_desc || 'unknown'}"`);
    }
  }

  const calculatedInvoiceTotal = money(
    (finiteNumber(invoice.subtotal) ?? 0) +
    (finiteNumber(invoice.tax_amount) ?? 0) +
    (finiteNumber(invoice.shipping) ?? 0)
  );
  const invoiceTotal = finiteNumber(invoice.total_amount);
  const invoiceArithmeticDifference = invoiceTotal === null ? 0 : money(invoiceTotal - calculatedInvoiceTotal);

  if (extractedMeta.isCorrupt || invoice.invoice_date === '0000-00-00' || invalidInvoiceFields.length > 0 ||
      Math.abs(invoiceArithmeticDifference) > MONEY_EPSILON) {
    for (const flag of [...corruptFlags, ...invalidInvoiceFields]) {
      discrepancies.push(discrepancy(
        'Integrity Check', 'Valid document format', flag, 0, 'CRITICAL', flag
      ));
    }
    if (Math.abs(invoiceArithmeticDifference) > MONEY_EPSILON) {
      discrepancies.push(discrepancy(
        'Invoice Arithmetic',
        `Subtotal + tax + shipping = $${calculatedInvoiceTotal.toFixed(2)}`,
        `Total = $${invoiceTotal?.toFixed(2) ?? invoice.total_amount}`,
        invoiceArithmeticDifference,
        'CRITICAL',
        `Invoice total differs from subtotal + tax + shipping by $${invoiceArithmeticDifference.toFixed(2)}.`
      ));
    }
    if (extractedMeta.isCorrupt && discrepancies.length === 0) {
      discrepancies.push(discrepancy(
        'Integrity Check', 'Valid document format', 'Document marked corrupt', 0, 'CRITICAL', 'Document failed extraction integrity checks.'
      ));
    }

    return saveReconciliationResult(
      db, invoice, null, 'CORRUPT', 15.0, 0, 'QA Sanity assertions applied',
      'Document failed integrity checks: corrupt structures, unparseable dates, or invalid arithmetic.',
      discrepancies, actorName, actorRole
    );
  }

  // Also enforce line arithmetic independently of extraction, including corrected/manual invoices.
  for (const item of invoiceItems) {
    const quantity = finiteNumber(item.quantity);
    const unitPrice = finiteNumber(item.unit_price);
    const totalPrice = finiteNumber(item.total_price);
    if (quantity === null || unitPrice === null || totalPrice === null) continue;
    const lineDifference = money(totalPrice - money(quantity * unitPrice));
    if (Math.abs(lineDifference) > MONEY_EPSILON) {
      discrepancies.push(discrepancy(
        `${item.item_desc} - Line Total`,
        `${quantity} × $${unitPrice.toFixed(2)} = $${money(quantity * unitPrice).toFixed(2)}`,
        `$${totalPrice.toFixed(2)}`, lineDifference, 'CRITICAL',
        `Invoice line total differs from quantity × unit price by $${lineDifference.toFixed(2)}.`
      ));
    }
  }

  // Stage 1: normalized PO reference lookup. A supplier-name guess is not a valid PO match.
  const purchaseOrders = queryAll(db, 'SELECT * FROM purchase_orders');
  const normalizedPo = normalizePoNumber(invoice.po_number);
  const po = purchaseOrders.find(candidate => normalizedPo && normalizePoNumber(candidate.po_number) === normalizedPo) || null;

  if (!po) {
    discrepancies.push(discrepancy(
      'Purchase Order Reference', 'Active registered PO', invoice.po_number || 'Missing PO', invoice.total_amount,
      'CRITICAL', `Invoice references unregistered or orphan PO number "${invoice.po_number || 'NONE'}".`
    ));
    return saveReconciliationResult(
      db, invoice, null, 'MISMATCH', 30.0, invoice.total_amount, 'PO Existence Validation',
      `No matching Purchase Order found in enterprise registry for PO Ref: ${invoice.po_number || 'N/A'}.`,
      discrepancies, actorName, actorRole
    );
  }

  const poItems = queryAll(db, 'SELECT * FROM po_items WHERE po_id = ?', [po.id]);

  // Stage 2: supplier verification.
  if (!supplierMatches(invoice.supplier, po.supplier)) {
    discrepancies.push(discrepancy(
      'Supplier Identity', po.supplier, invoice.supplier, 0, 'CRITICAL',
      `Supplier name mismatch: Invoiced by "${invoice.supplier}" but PO belongs to "${po.supplier}".`
    ));
  }

  // Currency mismatches cannot be safely reconciled without an explicit FX rate.
  if (invoice.currency && po.currency && invoice.currency.toUpperCase() !== po.currency.toUpperCase()) {
    discrepancies.push(discrepancy(
      'Currency', po.currency, invoice.currency, 0, 'CRITICAL',
      `Invoice currency ${invoice.currency} does not match PO currency ${po.currency}.`
    ));
  }

  // Stage 4: one-to-one line matching, quantity/rate checks, and contracted-item completeness.
  const usedPoItemIds = new Set();
  for (const invItem of invoiceItems) {
    const invDesc = invItem.item_desc || '';
    let matchedPoItem = null;
    for (const pItem of poItems) {
      if (usedPoItemIds.has(pItem.id)) continue;
      if (descriptionMatches(invDesc, pItem.item_desc, strictItems)) {
        matchedPoItem = pItem;
        break;
      }
    }

    if (!matchedPoItem) {
      const totalPrice = finiteNumber(invItem.total_price) ?? 0;
      discrepancies.push(discrepancy(
        'Line Item', 'Line item authorized on PO', invDesc, totalPrice, 'HIGH',
        `Uncontracted or unmatched item "${invDesc}" ($${totalPrice.toFixed(2)}) not present on PO ${po.po_number}.`
      ));
      continue;
    }

    usedPoItemIds.add(matchedPoItem.id);
    const invoiceQuantity = finiteNumber(invItem.quantity) ?? 0;
    const invoiceUnitPrice = finiteNumber(invItem.unit_price) ?? 0;
    const poUnitPrice = finiteNumber(matchedPoItem.unit_price) ?? 0;
    const poQuantity = finiteNumber(matchedPoItem.quantity) ?? 0;

    const unitPriceDiff = invoiceUnitPrice - poUnitPrice;
    if (Math.abs(unitPriceDiff) > MONEY_EPSILON) {
      const severity = unitPriceDiff > 0 ? 'CRITICAL' : 'LOW';
      discrepancies.push(discrepancy(
        `${invDesc} - Unit Price`, `$${poUnitPrice.toFixed(2)}`, `$${invoiceUnitPrice.toFixed(2)}`,
        Math.abs(unitPriceDiff) * invoiceQuantity, severity,
        unitPriceDiff > 0
          ? `Unit price inflated by $${unitPriceDiff.toFixed(2)} per unit above PO contracted rate.`
          : `Unit discount of $${Math.abs(unitPriceDiff).toFixed(2)} applied below PO rate.`
      ));
    }

    const qtyDiff = invoiceQuantity - poQuantity;
    const allowedQtyDiff = poQuantity * qtyTolPct / 100;
    if (Math.abs(qtyDiff) > Math.max(QUANTITY_EPSILON, allowedQtyDiff)) {
      const severity = qtyDiff > 0 ? 'HIGH' : 'MEDIUM';
      discrepancies.push(discrepancy(
        `${invDesc} - Quantity`, `${poQuantity} units`, `${invoiceQuantity} units`, Math.abs(qtyDiff) * poUnitPrice, severity,
        qtyDiff > 0
          ? `Quantity overbilled: Invoiced ${invoiceQuantity} units vs PO limit ${poQuantity} units (tolerance ${qtyTolPct}%).`
          : `Quantity underbilled: Invoiced ${invoiceQuantity} units of ${poQuantity} contracted units (tolerance ${qtyTolPct}%).`
      ));
    }
  }

  for (const pItem of poItems) {
    if (usedPoItemIds.has(pItem.id)) continue;
    const poQuantity = finiteNumber(pItem.quantity) ?? 0;
    const poUnitPrice = finiteNumber(pItem.unit_price) ?? 0;
    discrepancies.push(discrepancy(
      `${pItem.item_desc} - Quantity`, `${poQuantity} units`, '0 units invoiced', Math.abs(poQuantity * poUnitPrice), 'HIGH',
      `Contracted PO line "${pItem.item_desc}" is missing from the invoice.`
    ));
  }

  // Stage 3: independent header arithmetic and PO amount/tax/shipping comparisons.
  const invoiceSubtotal = finiteNumber(invoice.subtotal) ?? 0;
  const invoiceTax = finiteNumber(invoice.tax_amount) ?? 0;
  const invoiceShipping = finiteNumber(invoice.shipping) ?? 0;
  const invoiceTotalAmount = finiteNumber(invoice.total_amount) ?? 0;
  const poSubtotal = finiteNumber(po.subtotal) ?? 0;
  const poTax = finiteNumber(po.tax_amount) ?? 0;
  const poShipping = finiteNumber(po.shipping) ?? 0;
  const poTotal = finiteNumber(po.total_amount) ?? 0;

  addAmountCheck(discrepancies, 'Subtotal', poSubtotal, invoiceSubtotal, 'Invoice subtotal differs from PO.');
  addAmountCheck(discrepancies, 'Tax', poTax, invoiceTax, 'Invoice tax differs from PO.');
  addAmountCheck(discrepancies, 'Shipping', poShipping, invoiceShipping, 'Invoice shipping differs from PO.');

  // Stage 5: amount tolerance evaluation against the contracted grand total.
  const amountDiff = invoiceTotalAmount - poTotal;
  const absAmountDiff = Math.abs(amountDiff);
  const pctAmountDiff = poTotal === 0
    ? (absAmountDiff > MONEY_EPSILON ? 100 : 0)
    : (absAmountDiff / Math.abs(poTotal)) * 100;
  const isTotalWithinTolerance = absAmountDiff <= MONEY_EPSILON || absAmountDiff <= amountTolAbs || pctAmountDiff <= amountTolPct;

  if (absAmountDiff > MONEY_EPSILON) {
    discrepancies.push(discrepancy(
      'Total Amount', `$${poTotal.toFixed(2)}`, `$${invoiceTotalAmount.toFixed(2)}`, amountDiff, 'LOW',
      `Invoice total differs from PO total by $${amountDiff.toFixed(2)}.`
    ));
  }

  // Invoice timing checks use calendar days in UTC, avoiding host-timezone shifts.
  const invoiceDate = parseDateOnly(invoice.invoice_date);
  const poDate = parseDateOnly(po.order_date);
  if (invoiceDate !== null && poDate !== null) {
    const diffDays = Math.round((invoiceDate - poDate) / 86400000);
    if (diffDays < -1) {
      discrepancies.push(discrepancy(
        'Invoice Date Timing', `On or after ${po.order_date}`, invoice.invoice_date, 0, 'MEDIUM',
        `Invoice date pre-dates Purchase Order issue date by ${Math.abs(diffDays)} days.`
      ));
    } else if (diffDays > dateTolDays) {
      discrepancies.push(discrepancy(
        'Date Expiration', `Within ${dateTolDays} days of PO`, `${diffDays} days elapsed`, 0, 'LOW',
        `Invoice submitted ${diffDays} days after PO date (tolerance threshold is ${dateTolDays} days).`
      ));
    }
  } else if (poDate === null) {
    discrepancies.push(discrepancy('PO Date', 'Valid PO order date', po.order_date || 'Missing', 0, 'MEDIUM', 'Purchase Order has an invalid order date.'));
  }

  // Final status determination occurs after every check has run.
  const hasCritical = discrepancies.some(item => item.severity === 'CRITICAL');
  const hasHigh = discrepancies.some(item => item.severity === 'HIGH');
  let status;
  let confidenceScore;
  let notes;

  if (hasCritical) {
    status = 'MISMATCH';
    confidenceScore = Math.max(20, 60 - discrepancies.length * 10);
    notes = 'Critical discrepancy detected. Requires manual finance review.';
  } else if (hasHigh) {
    status = 'MISMATCH';
    confidenceScore = Math.max(30, 70 - discrepancies.length * 8);
    notes = 'High-severity variance detected. Quantity, line-item, or contracted-item checks require review.';
  } else if (absAmountDiff > MONEY_EPSILON && !isTotalWithinTolerance) {
    status = 'REVIEW_REQUIRED';
    confidenceScore = 78.0;
    notes = `Variance of $${absAmountDiff.toFixed(2)} exceeds automated tolerance limits. Human approval required.`;
  } else if (discrepancies.length === 0) {
    status = 'MATCHED';
    confidenceScore = 100.0;
    notes = `100% matched against PO ${po.po_number}. All header values, line item rates, quantities, and totals align completely.`;
  } else if (absAmountDiff <= MONEY_EPSILON || isTotalWithinTolerance) {
    status = 'PARTIAL_MATCH';
    confidenceScore = 90.0;
    notes = isTotalWithinTolerance && absAmountDiff > MONEY_EPSILON
      ? `Within acceptable tolerance: Discrepancy of $${absAmountDiff.toFixed(2)} (${pctAmountDiff.toFixed(2)}%) cleared under allowable threshold of ±$${amountTolAbs.toFixed(2)} or ±${amountTolPct}%.`
      : 'All major checks passed with minor non-critical warnings.';
  } else {
    status = 'PARTIAL_MATCH';
    confidenceScore = 90.0;
    notes = 'All major checks passed with minor non-critical warnings.';
  }

  const rulesApplied = `Amount Tol: ±$${amountTolAbs.toFixed(2)} / ±${amountTolPct}%, Qty Tol: ${qtyTolPct}%, Date Tol: ${dateTolDays}d, Strict Items: ${strictItems}`;
  return saveReconciliationResult(db, invoice, po, status, confidenceScore, money(absAmountDiff), rulesApplied, notes, discrepancies, actorName, actorRole);
}

function saveReconciliationResult(db, invoice, po, status, confidenceScore, discrepancyAmount, rulesApplied, notes, discrepancies, actorName, actorRole) {
  const existingRec = queryOne(db, 'SELECT id FROM reconciliations WHERE invoice_id = ?', [invoice.id]);
  const recId = existingRec ? existingRec.id : uuidv4();

  if (existingRec) {
    runSql(db, 'DELETE FROM discrepancies WHERE reconciliation_id = ?', [recId]);
    runSql(db, `
      UPDATE reconciliations
      SET po_id = ?, status = ?, confidence_score = ?, discrepancy_amount = ?,
          tolerance_rules_applied = ?, notes = ?, reconciliation_date = CURRENT_TIMESTAMP
      WHERE id = ?
    `, [po ? po.id : null, status, confidenceScore, discrepancyAmount, rulesApplied, notes, recId]);
  } else {
    runSql(db, `
      INSERT INTO reconciliations (id, invoice_id, po_id, status, confidence_score, discrepancy_amount, tolerance_rules_applied, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [recId, invoice.id, po ? po.id : null, status, confidenceScore, discrepancyAmount, rulesApplied, notes]);
  }

  for (const item of discrepancies) {
    runSql(db, `
      INSERT INTO discrepancies (id, reconciliation_id, field_name, expected_value, actual_value, variance_amount, severity, description)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      uuidv4(), recId, item.field_name, String(item.expected_value), String(item.actual_value),
      finiteNumber(item.variance_amount) ?? 0, item.severity, item.description
    ]);
  }

  let invoiceStatus = 'Reconciled';
  let reviewStatus = 'Reconciled & Cleared';
  if (status === 'CORRUPT') {
    invoiceStatus = 'Failed';
    reviewStatus = 'Corrupt / QA Failure';
  } else if (status === 'MISMATCH') {
    invoiceStatus = 'Review Required';
    reviewStatus = 'Pending Manual Review';
  } else if (status === 'REVIEW_REQUIRED') {
    invoiceStatus = 'Review Required';
    reviewStatus = 'Pending Finance Sign-off';
  } else if (status === 'PARTIAL_MATCH') {
    invoiceStatus = 'Reconciled';
    reviewStatus = 'Auto-Approved Under Tolerance';
  }

  runSql(db, 'UPDATE invoices SET status = ?, review_status = ? WHERE id = ?', [invoiceStatus, reviewStatus, invoice.id]);
  runSql(db, `
    INSERT INTO activity_logs (id, user_name, user_role, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `, [
    uuidv4(), actorName || 'System Engine', actorRole || 'Automated Agent', 'RECONCILIATION_RUN', 'INVOICE', invoice.id,
    `Reconciliation executed for ${invoice.invoice_number}. Result: ${status} (Confidence: ${confidenceScore}%)`
  ]);

  if (status === 'MISMATCH' || status === 'CORRUPT' || status === 'REVIEW_REQUIRED') {
    runSql(db, 'INSERT INTO notifications (id, type, title, message, link) VALUES (?, ?, ?, ?, ?)', [
      uuidv4(), status === 'CORRUPT' ? 'danger' : 'warning', `Reconciliation ${status}: ${invoice.invoice_number}`,
      `Invoice ${invoice.invoice_number} from ${invoice.supplier} flagged with ${discrepancies.length} discrepancy item(s).`, '/review-queue'
    ]);
  }

  return {
    reconciliationId: recId,
    invoiceId: invoice.id,
    poId: po ? po.id : null,
    status,
    confidenceScore,
    discrepancyAmount,
    toleranceRulesApplied: rulesApplied,
    notes,
    discrepancies,
  };
}

module.exports = { runReconciliation };
