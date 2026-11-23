const express = require('express');
const router = express.Router();
const { queryAll, queryOne } = require('../db/database');

// GET /api/dashboard/stats - real-time KPI metrics & chart data
router.get('/stats', (req, res) => {
  try {
    const db = req.app.locals.db;

    // 1. KPI Counts
    const totalInvoicesRow = queryOne(db, 'SELECT COUNT(*) as count, SUM(total_amount) as total_val FROM invoices');
    const totalInvoices = totalInvoicesRow ? (totalInvoicesRow.count || 0) : 0;
    const totalVolume = totalInvoicesRow ? (totalInvoicesRow.total_val || 0) : 0;

    const matchedRow = queryOne(db, "SELECT COUNT(*) as count, SUM(i.total_amount) as val FROM reconciliations r JOIN invoices i ON r.invoice_id = i.id WHERE r.status = 'MATCHED'");
    const partialRow = queryOne(db, "SELECT COUNT(*) as count, SUM(i.total_amount) as val FROM reconciliations r JOIN invoices i ON r.invoice_id = i.id WHERE r.status = 'PARTIAL_MATCH'");
    const mismatchRow = queryOne(db, "SELECT COUNT(*) as count, SUM(i.total_amount) as val FROM reconciliations r JOIN invoices i ON r.invoice_id = i.id WHERE r.status = 'MISMATCH'");
    const pendingReviewsRow = queryOne(db, "SELECT COUNT(*) as count, SUM(i.total_amount) as val FROM reconciliations r JOIN invoices i ON r.invoice_id = i.id WHERE r.status IN ('MISMATCH', 'REVIEW_REQUIRED', 'CORRUPT')");

    const kpi = {
      totalInvoices,
      totalVolume,
      matched: {
        count: matchedRow ? (matchedRow.count || 0) : 0,
        value: matchedRow ? (matchedRow.val || 0) : 0,
        rate: totalInvoices > 0 ? Math.round(((matchedRow ? matchedRow.count : 0) / totalInvoices) * 100) : 0
      },
      partial: {
        count: partialRow ? (partialRow.count || 0) : 0,
        value: partialRow ? (partialRow.val || 0) : 0
      },
      mismatch: {
        count: mismatchRow ? (mismatchRow.count || 0) : 0,
        value: mismatchRow ? (mismatchRow.val || 0) : 0
      },
      pendingReviews: {
        count: pendingReviewsRow ? (pendingReviewsRow.count || 0) : 0,
        value: pendingReviewsRow ? (pendingReviewsRow.val || 0) : 0
      }
    };

    // 2. Status Distribution (Donut chart data)
    const statusCounts = queryAll(db, `
      SELECT status, COUNT(*) as count
      FROM reconciliations
      GROUP BY status
    `);

    const statusColors = {
      MATCHED: '#10B981',       // Emerald
      PARTIAL_MATCH: '#F59E0B', // Amber
      MISMATCH: '#EF4444',      // Red
      REVIEW_REQUIRED: '#8B5CF6',// Purple
      CORRUPT: '#EC4899'        // Pink
    };

    const distribution = statusCounts.map(s => ({
      name: s.status.replace('_', ' '),
      status: s.status,
      value: s.count,
      color: statusColors[s.status] || '#64748B'
    }));

    // 3. Monthly Trends — computed from real invoice + reconciliation data
    const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthlyTrends = queryAll(db, `
      SELECT
        substr(i.created_at, 1, 7) as month_key,
        COUNT(i.id) as invoices,
        COALESCE(SUM(i.total_amount), 0) as volume,
        COALESCE(SUM(CASE WHEN r.status = 'MATCHED' THEN 1 ELSE 0 END), 0) as matched,
        COALESCE(SUM(CASE WHEN (r.discrepancy_amount || 0) > 0 THEN (r.discrepancy_amount || 0) ELSE 0 END), 0) as discrepancies
      FROM invoices i
      LEFT JOIN reconciliations r ON i.id = r.invoice_id
      WHERE i.created_at IS NOT NULL AND i.created_at <> ''
      GROUP BY month_key
      ORDER BY month_key
    `).map(r => {
      const [y, mm] = String(r.month_key || '').split('-');
      const month = `${MONTH_NAMES[(parseInt(mm, 10) - 1 + 12) % 12] || ''} ${y || ''}`.trim();
      return { month, volume: r.volume, matched: r.matched, discrepancies: r.discrepancies, invoices: r.invoices };
    });

    // 4. Discrepancy Breakdown by category — computed from real discrepancy rows
    const severityColor = (severity) => ({
      CRITICAL: '#EF4444', HIGH: '#F97316', MEDIUM: '#8B5CF6', LOW: '#F59E0B',
    }[(severity || '').toUpperCase()] || '#64748B');
    const categoryDiscrepancies = queryAll(db, `
      SELECT d.field_name as category,
             COUNT(*) as count,
             MAX(d.severity) as severity
      FROM discrepancies d
      GROUP BY d.field_name
      ORDER BY count DESC, category
      LIMIT 8
    `).map(r => ({ category: r.category, count: r.count, severity: r.severity, color: severityColor(r.severity) }));

    // 5. Recent Activity Events
    const recentActivity = queryAll(db, `
      SELECT * FROM activity_logs
      ORDER BY timestamp DESC
      LIMIT 8
    `);

    // 6. Top Suppliers
    const topSuppliers = queryAll(db, `
      SELECT supplier, COUNT(*) as invoice_count, SUM(total_amount) as total_spend
      FROM invoices
      GROUP BY supplier
      ORDER BY total_spend DESC
      LIMIT 5
    `);

    res.json({
      kpi,
      distribution,
      monthlyTrends,
      categoryDiscrepancies,
      recentActivity,
      topSuppliers
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
