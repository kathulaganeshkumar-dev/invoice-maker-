import React, { useState, useEffect, useMemo } from 'react';
import { TermsPoint } from '../../shared/types';
import { api } from '../services/api';
import { Plus, Trash2 } from 'lucide-react';

const DOC_TYPE_LABELS: { value: string; label: string }[] = [
  { value: 'INVOICE', label: 'Tax Invoice' },
  { value: 'QUOTATION', label: 'Quotation' },
  { value: 'CREDIT_NOTE', label: 'Credit Note' },
  { value: 'DEBIT_NOTE', label: 'Debit Note' },
  { value: 'PROFORMA_INVOICE', label: 'Proforma Invoice' },
  { value: 'BILL_OF_SUPPLY', label: 'Bill of Supply' },
  { value: 'DELIVERY_CHALLAN', label: 'Delivery Challan' },
  { value: 'STANDARD_INVOICE', label: 'Standard Invoice' },
  { value: 'COMMERCIAL_INVOICE', label: 'Commercial Invoice' },
];

function getDocTypeLabel(code: string): string {
  const norm = (code || '').trim().toUpperCase();
  return DOC_TYPE_LABELS.find((d) => d.value === norm)?.label || norm || 'General';
}

interface Props {
  companyId: string;
}

export const TermsLibraryManager: React.FC<Props> = ({ companyId }) => {
  const [points, setPoints] = useState<TermsPoint[]>([]);
  const [filterDocType, setFilterDocType] = useState<string>('ALL');
  const [newDocType, setNewDocType] = useState<string>('INVOICE');
  const [newText, setNewText] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  const loadAll = () => {
    if (!companyId) return;
    api
      .getTermsPoints(companyId)
      .then((res) => setPoints(Array.isArray(res) ? res : []))
      .catch((err) => console.error('Failed to load all terms points:', err));
  };

  useEffect(() => {
    loadAll();
    window.addEventListener('eim-terms-changed', loadAll);
    return () => window.removeEventListener('eim-terms-changed', loadAll);
  }, [companyId]);

  const filtered = useMemo(() => {
    if (filterDocType === 'ALL') return points;
    return points.filter((p) => (p.doc_type || '').trim().toUpperCase() === filterDocType);
  }, [points, filterDocType]);

  const handleAdd = async () => {
    const clean = newText.trim().replace(/^\d+[\.\)]\s*/, '');
    if (!clean || !companyId) return;
    setSaving(true);
    try {
      const created = await api.createTermsPoint(companyId, clean, newDocType);
      setPoints((prev) => {
        if (
          prev.some(
            (p) =>
              p.id === created.id ||
              (p.doc_type === created.doc_type && p.text.toLowerCase() === created.text.toLowerCase())
          )
        ) {
          return prev;
        }
        return [...prev, created];
      });
      setNewText('');
      window.dispatchEvent(new Event('eim-terms-changed'));
    } catch (err: any) {
      alert(err.message || 'Could not save term point');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await api.deleteTermsPoint(companyId, id);
      setPoints((prev) => prev.filter((p) => p.id !== id));
      window.dispatchEvent(new Event('eim-terms-changed'));
    } catch (err: any) {
      alert(err.message || 'Could not delete term point');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-bold text-xs text-black dark:text-slate-100">
            Saved Terms &amp; Conditions Library (All Document Types)
          </h4>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            All saved points across Invoices, Quotations, Credit Notes, Debit Notes, and other documents appear here. Each document type only shows its own points.
          </p>
        </div>
        <select
          value={filterDocType}
          onChange={(e) => setFilterDocType(e.target.value)}
          className="border border-slate-300 dark:border-slate-600 rounded px-2.5 py-1 text-xs bg-white dark:bg-slate-700 text-black dark:text-slate-100 outline-none"
        >
          <option value="ALL">All Document Types ({points.length})</option>
          {DOC_TYPE_LABELS.map((dt) => {
            const count = points.filter((p) => (p.doc_type || '').toUpperCase() === dt.value).length;
            return (
              <option key={dt.value} value={dt.value}>
                {dt.label} ({count})
              </option>
            );
          })}
        </select>
      </div>

      <div className="border border-slate-200 dark:border-slate-700 rounded-lg divide-y divide-slate-100 dark:divide-slate-700 max-h-60 overflow-y-auto bg-white dark:bg-slate-900/40">
        {filtered.length === 0 ? (
          <div className="px-3 py-3 text-[11px] text-slate-500">
            No saved terms points for this filter.
          </div>
        ) : (
          filtered.map((pt) => (
            <div
              key={pt.id}
              className="px-3 py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-50 dark:hover:bg-slate-800/50"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-100 dark:bg-slate-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-600 shrink-0">
                  {getDocTypeLabel(pt.doc_type)}
                </span>
                <span className="text-[11px] text-black dark:text-slate-200 break-words">{pt.text}</span>
              </div>
              <button
                type="button"
                onClick={() => handleDelete(pt.id)}
                className="text-slate-400 hover:text-rose-600 p-1 rounded shrink-0"
                title="Delete term point"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={newDocType}
          onChange={(e) => setNewDocType(e.target.value)}
          className="border border-slate-300 dark:border-slate-600 rounded px-2.5 py-1.5 text-xs bg-white dark:bg-slate-700 text-black dark:text-slate-100 outline-none"
        >
          {DOC_TYPE_LABELS.map((dt) => (
            <option key={dt.value} value={dt.value}>
              {dt.label}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={newText}
          onChange={(e) => setNewText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleAdd();
            }
          }}
          placeholder="Add a term point for the selected document type..."
          className="flex-1 min-w-[200px] border border-slate-300 dark:border-slate-600 rounded px-2.5 py-1.5 text-xs bg-white dark:bg-slate-700 text-black dark:text-slate-100 outline-none focus:ring-1 focus:ring-brand-500"
        />
        <button
          type="button"
          disabled={saving || !newText.trim()}
          onClick={handleAdd}
          className="inline-flex items-center space-x-1 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-xs font-semibold text-black dark:text-slate-100 disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{saving ? 'Saving...' : 'Save Point'}</span>
        </button>
      </div>
    </div>
  );
};
