import React, { useState, useEffect, useMemo } from 'react';
import { TermsPoint } from '../../shared/types';
import { api } from '../services/api';
import { Plus, Trash2, Check } from 'lucide-react';

interface TermsSelectorBoxProps {
  companyId: string;
  docType: string;
  label?: string;
  value: string;
  onChange: (nextTerms: string) => void;
  onResetDefault?: () => void;
  placeholder?: string;
  helperText?: string;
}

/** Strips leading numbering like "1. " or "2) " for clean comparison. */
function normalizeTermText(line: string): string {
  return line.trim().replace(/^\d+[\.\)]\s*/, '').trim();
}

/** Parses non-empty lines from the terms textarea, keeping optional non-numbered header lines intact. */
function parseTermLines(termsText: string): { headers: string[]; points: string[] } {
  const rawLines = (termsText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const headers: string[] = [];
  const points: string[] = [];
  for (const line of rawLines) {
    if (/^\d+[\.\)]\s+/.test(line) || points.length > 0) {
      points.push(normalizeTermText(line));
    } else if (/^terms\b/i.test(line) || /^thanking you/i.test(line)) {
      headers.push(line);
    } else {
      points.push(line);
    }
  }
  return { headers, points };
}

/** Rebuilds numbered terms text from header lines and point lines. */
function formatTermLines(headers: string[], points: string[]): string {
  const numbered = points.map((pt, idx) => `${idx + 1}. ${pt}`);
  return [...headers, ...numbered].join('\n');
}

export const TermsSelectorBox: React.FC<TermsSelectorBoxProps> = ({
  companyId,
  docType,
  label = 'Terms & Conditions',
  value,
  onChange,
  onResetDefault,
  placeholder = 'Enter terms and conditions...',
  helperText = 'Select points above or add & save new terms to your library. You can also edit the text directly.',
}) => {
  const [savedPoints, setSavedPoints] = useState<TermsPoint[]>([]);
  const [newTermInput, setNewTermInput] = useState<string>('');
  const [savingTerm, setSavingTerm] = useState<boolean>(false);
  const [searchTerm, setSearchTerm] = useState<string>('');

  useEffect(() => {
    if (!companyId) return;
    const loadPoints = () => {
      api
        .getTermsPoints(companyId, docType)
        .then((pts) => setSavedPoints(Array.isArray(pts) ? pts : []))
        .catch((err) => console.error('Failed to load terms points:', err));
    };
    loadPoints();
    window.addEventListener('eim-terms-changed', loadPoints);
    return () => window.removeEventListener('eim-terms-changed', loadPoints);
  }, [companyId, docType]);

  const parsed = useMemo(() => parseTermLines(value), [value]);
  const activePointSet = useMemo(
    () => new Set(parsed.points.map((p) => p.toLowerCase())),
    [parsed.points]
  );

  const visiblePoints = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    const targetType = (docType || '').trim().toUpperCase();
    const scoped = savedPoints
      .filter((p) => (p.doc_type || '').trim().toUpperCase() === targetType)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    if (!q) return scoped;
    return scoped.filter((p) => p.text.toLowerCase().includes(q));
  }, [savedPoints, docType, searchTerm]);

  const handleTogglePoint = (pointText: string) => {
    const clean = normalizeTermText(pointText);
    const key = clean.toLowerCase();
    const exists = activePointSet.has(key);
    const nextPoints = exists
      ? parsed.points.filter((p) => p.toLowerCase() !== key)
      : [...parsed.points, clean];
    onChange(formatTermLines(parsed.headers, nextPoints));
  };

  const handleSaveAndAddTerm = async () => {
    const clean = normalizeTermText(newTermInput);
    if (!clean || !companyId) return;
    setSavingTerm(true);
    try {
      const created = await api.createTermsPoint(companyId, clean, docType);
      setSavedPoints((prev) => {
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
      window.dispatchEvent(new Event('eim-terms-changed'));
      if (!activePointSet.has(clean.toLowerCase())) {
        onChange(formatTermLines(parsed.headers, [...parsed.points, clean]));
      }
      setNewTermInput('');
    } catch (err: any) {
      alert(err.message || 'Could not save term point');
    } finally {
      setSavingTerm(false);
    }
  };

  const handleDeleteSavedPoint = async (e: React.MouseEvent, pointId: string) => {
    e.stopPropagation();
    try {
      await api.deleteTermsPoint(companyId, pointId);
      setSavedPoints((prev) => prev.filter((p) => p.id !== pointId));
      window.dispatchEvent(new Event('eim-terms-changed'));
    } catch (err: any) {
      alert(err.message || 'Could not delete term point');
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block font-semibold text-black dark:text-slate-300">{label}</label>
        {onResetDefault && (
          <button
            type="button"
            onClick={onResetDefault}
            className="text-[11px] text-black hover:text-black dark:text-slate-400 dark:hover:text-slate-200 font-semibold cursor-pointer"
            title="Reset terms to Settings defaults"
          >
            Reset to Settings Default
          </button>
        )}
      </div>

      {/* Selector Box for Saved Terms & Conditions Points */}
      <div className="border border-slate-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-800 overflow-hidden">
        <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-700 flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold text-black dark:text-slate-200">
            Select Terms Points ({parsed.points.length} selected)
          </span>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter points..."
            className="w-36 border border-slate-300 dark:border-slate-600 rounded px-2 py-0.5 text-[11px] bg-white dark:bg-slate-700 text-black dark:text-slate-100 outline-none"
          />
        </div>

        <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-700/70">
          {visiblePoints.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-slate-500">No saved terms points found. Add one below.</div>
          ) : (
            visiblePoints.map((pt) => {
              const isSelected = activePointSet.has(normalizeTermText(pt.text).toLowerCase());
              return (
                <div
                  key={pt.id}
                  onClick={() => handleTogglePoint(pt.text)}
                  className={`px-2.5 py-1.5 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors ${
                    isSelected
                      ? 'bg-slate-100 dark:bg-slate-700/70 font-medium text-black dark:text-white'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-700/40 text-black dark:text-slate-300'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <span
                      className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-black border-black text-white dark:bg-brand-600 dark:border-brand-600'
                          : 'border-slate-300 dark:border-slate-500 bg-white dark:bg-slate-800'
                      }`}
                    >
                      {isSelected && <Check className="w-3 h-3" />}
                    </span>
                    <span className="text-[11px] leading-snug break-words">{pt.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleDeleteSavedPoint(e, pt.id)}
                    className="text-slate-400 hover:text-rose-600 p-0.5 rounded shrink-0"
                    title="Delete from saved terms library"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Add & Save New Term Point */}
        <div className="p-2 bg-slate-50 dark:bg-slate-900/50 border-t border-slate-200 dark:border-slate-700 flex items-center gap-1.5">
          <input
            type="text"
            value={newTermInput}
            onChange={(e) => setNewTermInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveAndAddTerm();
              }
            }}
            placeholder="Enter new term & click Save..."
            className="flex-1 border border-slate-300 dark:border-slate-600 rounded px-2.5 py-1 text-xs bg-white dark:bg-slate-700 text-black dark:text-slate-100 outline-none focus:ring-1 focus:ring-brand-500"
          />
          <button
            type="button"
            disabled={savingTerm || !newTermInput.trim()}
            onClick={handleSaveAndAddTerm}
            className="inline-flex items-center space-x-1 px-2.5 py-1 rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 text-xs font-semibold text-black dark:text-slate-100 cursor-pointer shrink-0"
            title="Save new term point to library and add to document"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{savingTerm ? 'Saving...' : 'Save'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
