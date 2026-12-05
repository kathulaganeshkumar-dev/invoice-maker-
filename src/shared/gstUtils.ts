// src/shared/gstUtils.ts - Shared Indian GST Place-of-Supply & Inter-State Resolution
import { INDIAN_STATES } from './constants';

export function normalizeStateCode(code?: string | number | null): string {
  if (code === undefined || code === null) return '';
  const raw = String(code).trim();
  if (!raw) return '';
  if (/^\d{1,2}$/.test(raw)) {
    const normalized = raw.padStart(2, '0');
    return INDIAN_STATES.some((state) => state.code === normalized) ? normalized : '';
  }

  // Older/imported records sometimes contain a state name in state_code, or
  // display it as "36 - Telangana". Resolve those values instead of treating
  // the whole string as a distinct GST code and incorrectly selecting IGST.
  // State names with display prefixes/suffixes (e.g. "36 - Telangana") are
  // handled by the state-name resolver below.
  return stateCodeFromStateName(raw);
}

export function stateCodeFromGstin(gstin?: string | null): string {
  const raw = (gstin || '').trim();
  if (raw.length >= 2 && /^\d{2}/.test(raw)) {
    return raw.slice(0, 2);
  }
  return '';
}

export function stateCodeFromStateName(stateName?: string | null): string {
  const raw = (stateName || '').trim().toLowerCase();
  if (!raw) return '';

  // Exact match first
  const exact = INDIAN_STATES.find((s) => s.name.toLowerCase() === raw);
  if (exact) return exact.code;

  // Common aliases / partial matches (e.g., "Andhra Pradesh" -> "Andhra Pradesh (New)")
  if (raw.includes('andhra')) return '37';
  if (raw.includes('telangana') || raw === 'tg' || raw === 'ts') return '36';
  if (raw.includes('delhi')) return '07';
  if (raw.includes('jammu')) return '01';
  if (raw.includes('dadra') || raw.includes('daman')) return '26';
  if (raw.includes('andaman')) return '35';

  const partial = INDIAN_STATES.find((s) => s.name.toLowerCase().includes(raw) || raw.includes(s.name.toLowerCase()));
  return partial ? partial.code : '';
}

export function stateNameFromCode(code?: string | null): string {
  const norm = normalizeStateCode(code);
  if (!norm) return '';
  const found = INDIAN_STATES.find((s) => s.code === norm);
  return found ? found.name : '';
}

export function resolveSupplierStateCode(
  company?: { state_code?: string | null; state?: string | null; gstin?: string | null } | null,
  branch?: { state_code?: string | null; state?: string | null; gstin?: string | null; is_default?: boolean | number } | null,
  fallback = '23'
): string {
  // Non-default branch overrides company state if it specifies its own state_code
  const useBranchFirst = Boolean(branch && !branch.is_default && normalizeStateCode(branch.state_code));
  const candidates = useBranchFirst
    ? [
        normalizeStateCode(branch?.state_code),
        stateCodeFromGstin(branch?.gstin),
        stateCodeFromStateName(branch?.state),
        normalizeStateCode(company?.state_code),
        stateCodeFromGstin(company?.gstin),
        stateCodeFromStateName(company?.state),
      ]
    : [
        normalizeStateCode(company?.state_code),
        stateCodeFromGstin(company?.gstin),
        stateCodeFromStateName(company?.state),
        normalizeStateCode(branch?.state_code),
        stateCodeFromGstin(branch?.gstin),
        stateCodeFromStateName(branch?.state),
      ];

  for (const c of candidates) {
    if (c) return c;
  }
  return normalizeStateCode(fallback) || '23';
}

export function resolvePlaceOfSupplyStateCode(params: {
  placeOfSupplyCode?: string | null;
  placeOfSupplyState?: string | null;
  customerStateCode?: string | null;
  customerState?: string | null;
  customerGstin?: string | null;
  fallbackStateCode?: string | null;
}): string {
  const candidates = [
    normalizeStateCode(params.placeOfSupplyCode),
    normalizeStateCode(params.customerStateCode),
    stateCodeFromGstin(params.customerGstin),
    stateCodeFromStateName(params.placeOfSupplyState),
    stateCodeFromStateName(params.customerState),
    normalizeStateCode(params.fallbackStateCode),
  ];

  for (const c of candidates) {
    if (c) return c;
  }
  return '';
}

export function isInterStateSupply(
  supplierStateCode?: string | null,
  posStateCode?: string | null,
  supplierStateName?: string | null,
  posStateName?: string | null
): boolean {
  const supCode = normalizeStateCode(supplierStateCode);
  const posCode = normalizeStateCode(posStateCode);

  if (supCode && posCode) {
    return supCode !== posCode;
  }

  const supName = (supplierStateName || '').trim().toLowerCase();
  const posName = (posStateName || '').trim().toLowerCase();
  if (supName && posName) {
    return supName !== posName;
  }

  return false;
}
