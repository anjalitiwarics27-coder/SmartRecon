import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Search, ArrowRight, FileText, ShoppingBag, GitCompare, X, Loader, Database } from 'lucide-react';
import { api } from '../services/api';
import { Modal } from './Modal';
import { VarianceChip } from './ui/StatusBadge';

interface GlobalSearchProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigate: (view: string) => void;
}

interface Result {
  id: string;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  view: string;
  amount?: number;
  tone?: string;
}

const lc = (s?: string) => (s || '').toLowerCase();

export const GlobalSearch: React.FC<GlobalSearchProps> = ({ isOpen, onClose, onNavigate }) => {
  const [query, setQuery] = useState('');
  const [all, setAll] = useState<{ invoices: any[]; pOs: any[]; recons: any[] } | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setAll(null);
      return;
    }
    (async () => {
      setLoading(true);
      try {
        const [inv, po, recon] = await Promise.all([
          api.getInvoices({}).catch(() => ({ invoices: [] })),
          api.getPurchaseOrders({}).catch(() => ({ purchaseOrders: [] })),
          api.getReconciliations({}).catch(() => ({ results: [] })),
        ]);
        setAll({ invoices: inv.invoices || [], pOs: po.purchaseOrders || [], recons: recon.results || [] });
      } catch {
        setAll({ invoices: [], pOs: [], recons: [] });
      } finally {
        setLoading(false);
      }
    })();
  }, [isOpen]);

  const results = useMemo(() => {
    const q = lc(query.trim());
    const empty = { invoices: [] as Result[], pOs: [] as Result[], recons: [] as Result[] };
    if (!q || !all) return empty;
    const matches = (...fields: (string | number | undefined)[]) => fields.some((f) => lc(String(f ?? '')).includes(q));

    const invoices = (all.invoices || [])
      .filter((i) => matches(i.invoice_number, i.supplier, i.po_number))
      .slice(0, 6)
      .map((i) => ({
        id: i.id,
        title: i.invoice_number,
        subtitle: `${i.supplier} · ${i.po_number ? `PO ${i.po_number} · ` : ''}${i.total_amount != null ? `$${(i.total_amount as number).toLocaleString('en-US', { maximumFractionDigits: 2 })}` : ''}`,
        icon: <FileText className="w-4 h-4 text-slate-400" />,
        view: 'invoices',
      }));

    const pOs = (all.pOs || [])
      .filter((p) => matches(p.po_number, p.supplier))
      .slice(0, 5)
      .map((p) => ({
        id: p.id,
        title: p.po_number,
        subtitle: `${p.supplier} · ${p.item_count || 0} items · $${(p.total_amount || 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}`,
        icon: <ShoppingBag className="w-4 h-4 text-slate-400" />,
        view: 'purchase-orders',
      }));

    const recons = (all.recons || [])
      .filter((r) => matches(r.invoice_number, r.po_number, r.invoice_supplier))
      .slice(0, 4)
      .map((r) => ({
        id: r.id,
        title: r.invoice_number,
        subtitle: `${r.po_number || 'N/A'} · ${(r.status || '').replace(/_/g, ' ')} · ${r.confidence_score}%`,
        icon: <GitCompare className="w-4 h-4 text-slate-400" />,
        view: 'reconciliation',
        amount: r.discrepancy_amount,
        tone: r.status,
      }));

    return { invoices, pOs, recons };
  }, [query, all]);

  const handleEnter = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key !== 'Enter') return;
      const first = results.invoices[0] || results.pOs[0] || results.recons[0];
      if (first) {
        onNavigate(first.view);
        onClose();
      }
    },
    [results, onNavigate, onClose]
  );

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Global Search" subtitle="Search across invoices, purchase orders, and reconciliations" size="lg">
      <div className="space-y-4">
        <div className="relative">
          <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleEnter}
            placeholder="Search invoices, POs, reconciliations..."
            className="input-primary py-3 pl-10 pr-12 text-sm font-medium text-white placeholder:text-slate-500"
          />
          <button onClick={() => setQuery('')} className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5" title="Clear">
            <X className="w-4 h-4" />
          </button>
          <kbd className="absolute right-12 top-1/2 -translate-y-1/2 text-[10px] bg-slate-800 text-slate-400 px-1.5 py-0.5 rounded border border-slate-700 font-mono">
            ESC
          </kbd>
        </div>

        <div className="space-y-4 max-h-[50vh] overflow-y-auto">
          {loading && (
            <div className="py-10 text-center">
              <Loader className="w-6 h-6 text-slate-400 animate-spin mx-auto" />
            </div>
          )}

          {!loading && query && (
            <>
              {results.invoices.length > 0 && (
                <ResultGroup label="Invoices" items={results.invoices} onPick={(i) => { onNavigate('invoices'); onClose(); }} />
              )}
              {results.pOs.length > 0 && (
                <ResultGroup label="Purchase Orders" items={results.pOs} onPick={() => { onNavigate('purchase-orders'); onClose(); }} />
              )}
              {results.recons.length > 0 && (
                <ResultGroup label="Reconciliation" items={results.recons} onPick={() => { onNavigate('reconciliation'); onClose(); }} />
              )}
              {!results.invoices.length && !results.pOs.length && !results.recons.length && (
                <EmptyHint text="No matches found" />
              )}
            </>
          )}
          {!loading && !query && <EmptyHint text="Start typing to search invoices, POs, and reconciliations" />}
        </div>
      </div>
    </Modal>
  );
};

const ResultGroup: React.FC<{
  label: string;
  items: Result[];
  onPick: (item: Result) => void;
}> = ({ label, items, onPick }) => (
  <div>
    <div className="px-1 text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">{label}</div>
    <div className="space-y-1">
      {items.map((it) => (
        <button
          key={it.id}
          onClick={() => onPick(it)}
          className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl bg-slate-900/60 border border-slate-800 hover:border-slate-700 hover:bg-slate-900 transition-all text-left group"
        >
          {it.icon}
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-white truncate">{it.title}</div>
            <div className="text-[11px] text-slate-400 truncate mt-0.5">{it.subtitle}</div>
          </div>
          {it.amount != null && <VarianceChip amount={it.amount} />}
          <ArrowRight className="w-4 h-4 text-slate-600 group-hover:text-indigo-400 transition-colors shrink-0" />
        </button>
      ))}
    </div>
  </div>
);

const EmptyHint: React.FC<{ text: string }> = ({ text }) => (
  <div className="py-10 text-center text-slate-500 flex flex-col items-center gap-2">
    <Database className="w-8 h-8 opacity-40" />
    <p className="text-xs">{text}</p>
  </div>
);

export default GlobalSearch;
