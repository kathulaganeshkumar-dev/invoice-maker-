import { Company, CustomerBankAccount } from '../../shared/types';

/**
 * Collects the company's primary bank account and all additional bank accounts
 * into a single ordered list for document-level selection.
 */
export function getCompanyBankOptions(comp?: Company | null): CustomerBankAccount[] {
  if (!comp) return [];
  const list: CustomerBankAccount[] = [];
  if (comp.bank_name?.trim() || comp.bank_account_no?.trim() || comp.bank_ifsc?.trim() || comp.bank_branch?.trim()) {
    list.push({
      bank_name: comp.bank_name?.trim() || '',
      bank_account_no: comp.bank_account_no?.trim() || '',
      bank_ifsc: comp.bank_ifsc?.trim().toUpperCase() || '',
      bank_branch: comp.bank_branch?.trim() || '',
    });
  }
  for (const extra of comp.additional_bank_accounts || []) {
    if (extra.bank_name?.trim() || extra.bank_account_no?.trim() || extra.bank_ifsc?.trim() || extra.bank_branch?.trim()) {
      list.push({
        bank_name: extra.bank_name?.trim() || '',
        bank_account_no: extra.bank_account_no?.trim() || '',
        bank_ifsc: extra.bank_ifsc?.trim().toUpperCase() || '',
        bank_branch: extra.bank_branch?.trim() || '',
      });
    }
  }
  return list;
}

/**
 * Finds the string index of the matching bank account in options for an existing document,
 * or returns '' if none is explicitly set on the document.
 */
export function findMatchingBankIndex(
  options: CustomerBankAccount[],
  doc?: { bank_name?: string; bank_account_no?: string } | null
): string {
  if (!doc) return '';
  const docAcc = (doc.bank_account_no || '').trim();
  const docName = (doc.bank_name || '').trim().toLowerCase();
  if (!docAcc && !docName) return '';
  const idx = options.findIndex((opt) => {
    const optAcc = (opt.bank_account_no || '').trim();
    const optName = (opt.bank_name || '').trim().toLowerCase();
    if (docAcc && optAcc) return docAcc === optAcc && (!docName || !optName || docName === optName);
    return Boolean(docName && optName && docName === optName);
  });
  return idx >= 0 ? String(idx) : '';
}

/**
 * Converts the selected dropdown index into bank fields for the document API payload.
 */
export function resolveSelectedBankFields(options: CustomerBankAccount[], selectedIdx: string) {
  if (selectedIdx === '') {
    return {
      bank_name: '',
      bank_account_no: '',
      bank_ifsc: '',
      bank_branch: '',
    };
  }
  const chosen = options[Number(selectedIdx)];
  if (!chosen) {
    return {
      bank_name: '',
      bank_account_no: '',
      bank_ifsc: '',
      bank_branch: '',
    };
  }
  return {
    bank_name: chosen.bank_name || '',
    bank_account_no: chosen.bank_account_no || '',
    bank_ifsc: chosen.bank_ifsc || '',
    bank_branch: chosen.bank_branch || '',
  };
}
