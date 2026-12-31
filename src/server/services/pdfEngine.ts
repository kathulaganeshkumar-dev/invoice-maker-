// src/server/services/pdfEngine.ts - High-Fidelity Dual-Mode PDF & Print Overlay Engine
import { PDFDocument, rgb, StandardFonts, PDFPage } from 'pdf-lib';
import fs from 'fs';
import path from 'path';
import Decimal from 'decimal.js';
import { Invoice, Quotation, LetterheadTemplate, Company, Branch } from '../../shared/types';
import { formatIndianCurrency } from '../finance/decimalCalc';
import {
  resolveSupplierStateCode,
  resolvePlaceOfSupplyStateCode,
  isInterStateSupply,
} from '../../shared/gstUtils';

function resolveDocumentBankDetails(doc: any, company?: any, branch?: any) {
  const docHasBank = Boolean((doc?.bank_name || '').trim() || (doc?.bank_account_no || '').trim());
  const branchBank =
    branch &&
    !branch.use_company_bank &&
    (branch.bank_name || branch.bank_account_no);
  const bankSource: any = docHasBank ? doc : (branchBank ? branch : company);

  return {
    bankName: (bankSource?.bank_name || doc?.bank_name || '').trim(),
    bankBranch: (bankSource?.bank_branch || doc?.bank_branch || '').trim(),
    bankAccNo: (bankSource?.bank_account_no || doc?.bank_account_no || '').trim(),
    bankIfsc: (bankSource?.bank_ifsc || doc?.bank_ifsc || '').trim().toUpperCase(),
  };
}

function getLocalFontPaths(): { regular?: string; bold?: string } {
  const resourcesPath = (process as any).resourcesPath || '';
  const candidatesRegular = [
    path.join(process.cwd(), 'assets', 'fonts', 'AppFont-Regular.ttf'),
    path.join(resourcesPath, 'assets', 'fonts', 'AppFont-Regular.ttf'),
    'C:\\Windows\\Fonts\\segoeui.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
  ];
  const candidatesBold = [
    path.join(process.cwd(), 'assets', 'fonts', 'AppFont-Bold.ttf'),
    path.join(resourcesPath, 'assets', 'fonts', 'AppFont-Bold.ttf'),
    'C:\\Windows\\Fonts\\segoeuib.ttf',
    'C:\\Windows\\Fonts\\arialbd.ttf',
  ];
  const regular = candidatesRegular.find((p) => fs.existsSync(p));
  const bold = candidatesBold.find((p) => fs.existsSync(p));
  return { regular, bold };
}

function getHandwritingFontPath(): string | undefined {
  const resourcesPath = (process as any).resourcesPath || '';
  const candidates = [
    path.join(process.cwd(), 'assets', 'fonts', 'LucidaHandwriting.ttf'),
    path.join(resourcesPath, 'assets', 'fonts', 'LucidaHandwriting.ttf'),
    'C:\\Windows\\Fonts\\LHANDW.TTF',
    'C:\\Windows\\Fonts\\lhandw.ttf',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

// 28 States & 8 Union Territories mapping for Indian GST invoices & quotations
const STATE_INITIALS_MAP: Record<string, string> = {
  // 28 States & Common Variants
  'ANDHRA PRADESH': 'AP',
  'ANDHRA PRADESH (NEW)': 'AP',
  'ANDHRA PRADESH (OLD)': 'AP',
  'ANDHRA': 'AP',
  'ARUNACHAL PRADESH': 'AR',
  'ASSAM': 'AS',
  'BIHAR': 'BR',
  'CHHATTISGARH': 'CG',
  'CHATTISGARH': 'CG',
  'GOA': 'GA',
  'GUJARAT': 'GJ',
  'HARYANA': 'HR',
  'HIMACHAL PRADESH': 'HP',
  'JHARKHAND': 'JH',
  'KARNATAKA': 'KA',
  'KERALA': 'KL',
  'MADHYA PRADESH': 'MP',
  'MAHARASHTRA': 'MH',
  'MAHARASTRA': 'MH',
  'MANIPUR': 'MN',
  'MEGHALAYA': 'ML',
  'MIZORAM': 'MZ',
  'NAGALAND': 'NL',
  'ODISHA': 'OD',
  'ORISSA': 'OD',
  'PUNJAB': 'PB',
  'RAJASTHAN': 'RJ',
  'SIKKIM': 'SK',
  'TAMIL NADU': 'TN',
  'TAMILNADU': 'TN',
  'TELANGANA': 'TG',
  'TELENGANA': 'TG',
  'TRIPURA': 'TR',
  'UTTAR PRADESH': 'UP',
  'UTTARAKHAND': 'UK',
  'UTTRANCHAL': 'UK',
  'UTTARANCHAL': 'UK',
  'WEST BENGAL': 'WB',
  'BENGAL': 'WB',
  // 8 Union Territories & Variants
  'ANDAMAN AND NICOBAR ISLANDS': 'AN',
  'ANDAMAN AND NICOBAR': 'AN',
  'ANDAMAN & NICOBAR': 'AN',
  'CHANDIGARH': 'CH',
  'DADRA AND NAGAR HAVELI AND DAMAN AND DIU': 'DD',
  'DADRA AND NAGAR HAVELI': 'DD',
  'DAMAN AND DIU': 'DD',
  'DELHI': 'DL',
  'DELHI (NCT)': 'DL',
  'NEW DELHI': 'DL',
  'NATIONAL CAPITAL TERRITORY OF DELHI': 'DL',
  'JAMMU AND KASHMIR': 'JK',
  'JAMMU & KASHMIR': 'JK',
  'J&K': 'JK',
  'LADAKH': 'LA',
  'LAKSHADWEEP': 'LD',
  'PUDUCHERRY': 'PY',
  'PONDICHERRY': 'PY',
  // GST State Numeric Codes (first 2 digits of GSTIN)
  '01': 'JK',
  '02': 'HP',
  '03': 'PB',
  '04': 'CH',
  '05': 'UK',
  '06': 'HR',
  '07': 'DL',
  '08': 'RJ',
  '09': 'UP',
  '10': 'BR',
  '11': 'SK',
  '12': 'AR',
  '13': 'NL',
  '14': 'MN',
  '15': 'MZ',
  '16': 'TR',
  '17': 'ML',
  '18': 'AS',
  '19': 'WB',
  '20': 'JH',
  '21': 'OD',
  '22': 'CG',
  '23': 'MP',
  '24': 'GJ',
  '26': 'DD',
  '27': 'MH',
  '28': 'AP',
  '29': 'KA',
  '30': 'GA',
  '31': 'LD',
  '32': 'KL',
  '33': 'TN',
  '34': 'PY',
  '35': 'AN',
  '36': 'TG',
  '37': 'AP',
  '38': 'LA',
};

function getStateInitials(stateName?: string, stateCode?: string, gstin?: string): string {
  // 1. Direct state name check
  if (stateName) {
    const clean = stateName.trim().toUpperCase();
    if (STATE_INITIALS_MAP[clean]) return STATE_INITIALS_MAP[clean];
    // Check partial / substring matches
    for (const [k, v] of Object.entries(STATE_INITIALS_MAP)) {
      if (isNaN(Number(k)) && (clean.includes(k) || k.includes(clean))) {
        return v;
      }
    }
  }
  // 2. Direct state numeric code check (e.g. '27', '36', '37')
  if (stateCode) {
    const cleanCode = stateCode.toString().trim().padStart(2, '0');
    if (STATE_INITIALS_MAP[cleanCode]) return STATE_INITIALS_MAP[cleanCode];
  }
  // 3. GSTIN prefix check (if first 2 digits are numeric)
  if (gstin && gstin.trim().length >= 2) {
    const prefix = gstin.trim().substring(0, 2);
    if (STATE_INITIALS_MAP[prefix]) return STATE_INITIALS_MAP[prefix];
  }
  return 'AP';
}

export interface PdfGenerationOptions {
  mode: 'DIGITAL_LETTERHEAD' | 'PREPRINTED_STATIONERY';
  template?: LetterheadTemplate;
  letterheadTemplate?: LetterheadTemplate;
  stampTemplate?: LetterheadTemplate;
  company: Company;
  branch?: Branch;
}

/**
 * Extracts the company display name from a letterhead template name, e.g.
 * "Shree Sowjanya Infra Projects — Letterhead" -> "Shree Sowjanya Infra Projects"
 */
export function extractCompanyNameFromLetterhead(tpl?: LetterheadTemplate | null): string {
  const raw = (tpl?.name || '').trim();
  if (!raw) return '';
  let base = raw.split(/\s+[—–]\s+/)[0].trim();
  base = base
    .replace(/\s*\((?:PDF|JPG|PNG|Built-in|Print On|Vijayawada)\)\s*/gi, ' ')
    .replace(/\s+(?:Letterhead|Supporting Letterhead|SLH|Stamp\s*&\s*Signature|Stamp)$/i, '')
    .trim();
  return base || raw;
}

/**
 * Resolves the "For <Company Name>" sign-off string:
 * 1. Explicit document sign_off_company if provided
 * 2. Company name derived from the selected letterhead (when a letterhead is active)
 * 3. Uploaded/configured company legal_name or name
 */
export function resolveSignOffCompanyName(
  docSignOff?: string | null,
  company?: Partial<Company> | null,
  activeBgTemplate?: LetterheadTemplate | null
): string {
  // If a letterhead is active, always use the company name from the letterhead
  const lhName = extractCompanyNameFromLetterhead(activeBgTemplate);
  if (lhName) {
    return lhName.toUpperCase();
  }
  const trimmedDoc = (docSignOff || '').trim();
  const compName = (company?.legal_name || company?.name || '').trim();
  // Ignore legacy hardcoded 'For VARUN SYSTEMS.' default if the active company is different
  const isLegacyDefault = /^for\s+varun\s+systems\.?$/i.test(trimmedDoc);
  if (trimmedDoc && (!isLegacyDefault || !compName || /varun\s+systems/i.test(compName))) {
    return trimmedDoc;
  }
  return compName ? compName.toUpperCase() : '';
}

export class PdfEngine {
  /**
   * Resolves the background letterhead image/PDF overlay ONLY when an actual letterhead
   * template is provided. Never falls back to built-in document format sample PDFs
   * (builtin-varun-gst, builtin-varun-nogst, builtin-varun-invoice-*, builtin-varun-shree-invoice-*)
   * or stamps, which would double-render sample forms underneath generated vector text.
   */
  private static resolveActiveLetterheadBackground(
    doc: any,
    options: PdfGenerationOptions
  ): LetterheadTemplate | undefined {
    if (options.mode === 'PREPRINTED_STATIONERY') return undefined;
    if (options.letterheadTemplate) {
      return options.letterheadTemplate.applies_to === 'STAMP'
        ? undefined
        : options.letterheadTemplate;
    }
    const tpl = options.template;
    if (!tpl) return undefined;
    const isDocumentFormatSample =
      tpl.id === 'builtin-varun-gst' ||
      tpl.id === 'builtin-varun-nogst' ||
      tpl.id === 'builtin-varun-invoice-gst' ||
      tpl.id === 'builtin-varun-invoice-normal-gst' ||
      tpl.id === 'builtin-varun-shree-invoice-normal-gst' ||
      tpl.id === 'builtin-varun-shree-igst-invoice' ||
      tpl.applies_to === 'STAMP';
    if (isDocumentFormatSample) return undefined;
    if (tpl.applies_to === 'LETTERHEAD' || tpl.id === 'builtin-varun-shree-letterhead') {
      return tpl;
    }
    if (doc?.print_letterhead_overlay || (options as any).showOverlay) {
      return tpl;
    }
    return undefined;
  }

  /**
   * Draws a PDF/PNG/JPG letterhead template as a full-page background behind document content.
   */
  private static async drawLetterheadBackground(
    pdfDoc: PDFDocument,
    page: PDFPage,
    bgTemplate?: LetterheadTemplate
  ): Promise<boolean> {
    if (!bgTemplate?.file_path || !fs.existsSync(bgTemplate.file_path)) {
      return false;
    }
    try {
      const { width, height } = page.getSize();
      const tplPath = bgTemplate.file_path;
      const ext = tplPath.toLowerCase();
      const bgBytes = fs.readFileSync(tplPath);

      if (bgTemplate.file_type === 'PDF' || ext.endsWith('.pdf')) {
        const bgDoc = await PDFDocument.load(bgBytes, { ignoreEncryption: true });
        if (bgDoc.getPageCount() > 0) {
          const [bgPage] = await pdfDoc.embedPages([bgDoc.getPages()[0]]);
          page.drawPage(bgPage, { x: 0, y: 0, width, height });
          return true;
        }
      } else if (
        bgTemplate.file_type === 'PNG' ||
        bgTemplate.file_type === 'JPG' ||
        ext.endsWith('.png') ||
        ext.endsWith('.jpg') ||
        ext.endsWith('.jpeg')
      ) {
        const embeddedImg =
          bgTemplate.file_type === 'PNG' || ext.endsWith('.png')
            ? await pdfDoc.embedPng(bgBytes)
            : await pdfDoc.embedJpg(bgBytes);
        page.drawImage(embeddedImg, { x: 0, y: 0, width, height });
        return true;
      }
    } catch {
      // Background overlay fallback ignored
    }
    return false;
  }

  /**
   * Wraps text into lines within maxWidth using the provided font and size.
   */
  private static wrapTextLines(text: string, maxWidth: number, font: any, size: number): string[] {
    const words = String(text || '').trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) return [];
    const lines: string[] = [];
    let currentLine = '';
    for (const w of words) {
      // A single long reference / email / unbroken product code must not escape its cell.
      const pieces: string[] = [];
      if (font.widthOfTextAtSize(w, size) > maxWidth) {
        let piece = '';
        for (const char of w) {
          if (piece && font.widthOfTextAtSize(piece + char, size) > maxWidth) {
            pieces.push(piece);
            piece = char;
          } else piece += char;
        }
        if (piece) pieces.push(piece);
      } else pieces.push(w);

      for (const part of pieces) {
        const testLine = currentLine ? `${currentLine} ${part}` : part;
        if (font.widthOfTextAtSize(testLine, size) <= maxWidth) {
          currentLine = testLine;
        } else {
          if (currentLine) lines.push(currentLine);
          currentLine = part;
        }
      }
    }
    if (currentLine) lines.push(currentLine);
    return lines;
  }

  /**
   * Builds separated description lines so item_name always renders in bold at the top
   * and any specification/warranty notes (description) always start below it in regular text.
   */
  private static buildItemDescriptionLines(params: {
    itemName?: string;
    description?: string;
    maxWidth: number;
    fontBold: any;
    fontRegular: any;
    titleSize: number;
    descSize: number;
  }): Array<{ text: string; isTitle: boolean; size: number }> {
    const { itemName, description, maxWidth, fontBold, fontRegular, titleSize, descSize } = params;
    const result: Array<{ text: string; isTitle: boolean; size: number }> = [];
    const titleRaw = (itemName || 'Item').trim();
    for (const part of titleRaw.split(/[\r\n]+/)) {
      for (const line of this.wrapTextLines(part, maxWidth, fontBold, titleSize)) {
        result.push({ text: line, isTitle: true, size: titleSize });
      }
    }
    if (result.length === 0) {
      result.push({ text: 'Item', isTitle: true, size: titleSize });
    }
    const descRaw = (description || '').trim();
    if (descRaw) {
      for (const part of descRaw.split(/[\r\n]+/)) {
        const trimmed = part.trim();
        if (!trimmed) continue;
        for (const line of this.wrapTextLines(trimmed, maxWidth, fontRegular, descSize)) {
          result.push({ text: line, isTitle: false, size: descSize });
        }
      }
    }
    return result;
  }

  /**
   * Density presets for item rows:
   * - Preset 0 (spacious) is always preserved for <= 5 items so small invoices/quotations keep classic generous spacing.
   * - Presets 1..4 progressively compact fonts and vertical padding so 6..10 items fit cleanly on Page 1.
   */
  private static readonly ROW_DENSITY_PRESETS = [
    { titleSize: 8, descSize: 7, titleAdv: 10.5, descAdv: 9.5, rowPad: 8, minRowH: 20, textBaseOffset: 11, cellFontSize: 8, subCellFontSize: 7.5 },
    { titleSize: 7.5, descSize: 6.5, titleAdv: 9.2, descAdv: 8.2, rowPad: 5, minRowH: 17, textBaseOffset: 9.5, cellFontSize: 7.5, subCellFontSize: 7 },
    { titleSize: 7, descSize: 6, titleAdv: 8.2, descAdv: 7.2, rowPad: 3.5, minRowH: 15, textBaseOffset: 8.5, cellFontSize: 7.2, subCellFontSize: 6.8 },
    { titleSize: 6.5, descSize: 5.5, titleAdv: 7.4, descAdv: 6.4, rowPad: 2.5, minRowH: 13.5, textBaseOffset: 7.8, cellFontSize: 6.8, subCellFontSize: 6.5 },
    { titleSize: 6, descSize: 5.2, titleAdv: 6.8, descAdv: 5.8, rowPad: 2, minRowH: 12.5, textBaseOffset: 7.2, cellFontSize: 6.5, subCellFontSize: 6.2 },
    { titleSize: 5.6, descSize: 4.9, titleAdv: 6.2, descAdv: 5.3, rowPad: 1.5, minRowH: 11.5, textBaseOffset: 6.6, cellFontSize: 6.2, subCellFontSize: 6.0 },
    { titleSize: 5.2, descSize: 4.5, titleAdv: 5.7, descAdv: 4.8, rowPad: 1.2, minRowH: 10.5, textBaseOffset: 6.1, cellFontSize: 5.9, subCellFontSize: 5.7 },
  ] as const;

  private static selectAdaptiveRowPreset(params: {
    items: Array<{ item_name?: string; description?: string }>;
    maxWidth: number;
    availablePage1Height: number;
    fontBold: any;
    fontRegular: any;
    spaciousMinRowH?: number;
  }) {
    const { items, maxWidth, availablePage1Height, fontBold, fontRegular, spaciousMinRowH } = params;
    const targetCount = Math.min(items.length, 10);

    const buildRowsForPreset = (presetIdx: number) => {
      const base = this.ROW_DENSITY_PRESETS[presetIdx];
      const minRowH = presetIdx === 0 && spaciousMinRowH !== undefined ? spaciousMinRowH : base.minRowH;
      const preset = { ...base, minRowH };
      const rows = items.map((it) => {
        const wrappedLines = this.buildItemDescriptionLines({
          itemName: it.item_name,
          description: it.description,
          maxWidth,
          fontBold,
          fontRegular,
          titleSize: preset.titleSize,
          descSize: preset.descSize,
        });
        let textH = 0;
        for (const wl of wrappedLines) {
          textH += wl.isTitle ? preset.titleAdv : preset.descAdv;
        }
        const rowHeight = Math.max(textH + preset.rowPad, preset.minRowH);
        return { wrappedLines, rowHeight };
      });
      return { preset, rows };
    };

    // Try Preset 0 (spacious) first. If all items fit on Page 1, always preserve classic generous spacing.
    // If <= 10 items overflow Preset 0 (e.g. 4 items with long multi-line descriptions or 6..10 items),
    // progressively compact fonts and padding so all <= 10 items + footer fit cleanly on Page 1.
    let chosen = buildRowsForPreset(0);
    if (items.length <= 5 && availablePage1Height > 0) {
      const spaciousSum = chosen.rows.reduce((acc, r) => acc + r.rowHeight, 0);
      if (spaciousSum <= availablePage1Height) {
        return chosen;
      }
    }

    // For 1..10 items (fit all on Page 1) or > 10 items (fit first 10 on Page 1),
    // pick the most readable preset whose first targetCount items fit within availablePage1Height.
    for (let pIdx = 0; pIdx < this.ROW_DENSITY_PRESETS.length; pIdx++) {
      const candidate = buildRowsForPreset(pIdx);
      const firstPageSum = candidate.rows
        .slice(0, targetCount)
        .reduce((acc, r) => acc + r.rowHeight, 0);
      chosen = candidate;
      if (firstPageSum <= availablePage1Height) {
        return chosen;
      }
    }

    // If <= 10 items still slightly exceed availablePage1Height (e.g. narrower CGST+SGST description column
    // or multi-line service descriptions), proportionally scale vertical spacing so all items + footer fit on Page 1.
    if (availablePage1Height > 0 && items.length <= 10) {
      const currentSum = chosen.rows.slice(0, targetCount).reduce((acc, r) => acc + r.rowHeight, 0);
      if (currentSum > availablePage1Height) {
        const ratio = Math.max(0.45, (availablePage1Height - 2) / currentSum);
        const scaledPreset = {
          ...chosen.preset,
          titleAdv: chosen.preset.titleAdv * ratio,
          descAdv: chosen.preset.descAdv * ratio,
          rowPad: Math.max(0.8, chosen.preset.rowPad * ratio),
          minRowH: Math.max(8, chosen.preset.minRowH * ratio),
          textBaseOffset: Math.max(5.0, chosen.preset.textBaseOffset * ratio),
        };
        const scaledRows = chosen.rows.map((r) => ({
          wrappedLines: r.wrappedLines,
          rowHeight: Math.max(r.rowHeight * ratio, scaledPreset.minRowH),
        }));
        return { preset: scaledPreset, rows: scaledRows };
      }
    }
    return chosen;
  }

  /**
   * Formats numeric currency values using Indian numbering grouping with 2 decimals.
   */
  private static formatAmt(val: any): string {
    const n = Number(val || 0);
    return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  /**
   * Draws single-line cell text fitted strictly within [colLeftX + padX, colRightX - padX]
   * so numeric values never touch or overflow vertical table divider lines.
   */
  private static drawFittedCellText(params: {
    page: PDFPage;
    text: string;
    colLeftX: number;
    colRightX: number;
    y: number;
    font: any;
    baseSize: number;
    minSize?: number;
    align?: 'left' | 'center' | 'right';
    padX?: number;
    color?: any;
  }): void {
    const {
      page,
      text,
      colLeftX,
      colRightX,
      y,
      font,
      baseSize,
      minSize = 5.0,
      align = 'right',
      padX = 4,
      color = rgb(0, 0, 0),
    } = params;
    const safeText = String(text ?? '');
    if (!safeText) return;
    const maxW = Math.max(4, colRightX - colLeftX - padX * 2);
    let size = baseSize;
    let textW = font.widthOfTextAtSize(safeText, size);
    while (textW > maxW && size > minSize) {
      size = Math.max(minSize, Number((size - 0.25).toFixed(2)));
      textW = font.widthOfTextAtSize(safeText, size);
    }
    let x = colLeftX + padX;
    if (align === 'right') {
      x = colRightX - padX - textW;
    } else if (align === 'center') {
      x = colLeftX + (colRightX - colLeftX - textW) / 2;
    }
    page.drawText(safeText, { x, y, size, font, color });
  }

  /**
   * Draws a small right-aligned continuation notice directly below the table's bottom border
   * before breaking onto the next page.
   */
  private static drawContinuedNotice(params: {
    page: PDFPage;
    rightX: number;
    y: number;
    font: any;
    label: string;
    size?: number;
  }): void {
    const { page, rightX, y, font, label, size = 7.5 } = params;
    const w = font.widthOfTextAtSize(label, size);
    page.drawText(label, {
      x: rightX - w,
      y,
      size,
      font,
      color: rgb(0.25, 0.25, 0.25),
    });
  }

  /**
   * Derives cumulative vertical divider X coordinates directly from column definitions
   * (expanding any subCols) so table headers, rows, and subtotal dividers stay synchronized.
   */
  private static computeColDividers(leftX: number, cols: Array<{ width: number; subCols?: Array<{ width: number }> }>): number[] {
    const dividers: number[] = [leftX];
    let accX = leftX;
    for (const c of cols) {
      if (c.subCols && c.subCols.length > 0) {
        for (const sc of c.subCols) {
          accX += sc.width;
          dividers.push(accX);
        }
      } else {
        accX += c.width;
        dividers.push(accX);
      }
    }
    return dividers;
  }

  /**
   * Formats the "For <Company Name>." sign-off line consistently across invoices and quotations.
   */
  private static formatSignOffCompanyLine(
    docSignOff?: string | null,
    company?: Partial<Company> | null,
    activeBgTemplate?: LetterheadTemplate | null
  ): string {
    const rawCompany = resolveSignOffCompanyName(docSignOff, company, activeBgTemplate);
    let clean = rawCompany.trim();
    if (clean.toLowerCase().startsWith('for ')) {
      clean = clean.substring(4).trim();
    }
    if (clean && !clean.endsWith('.')) {
      clean = `${clean}.`;
    }
    return `For ${clean || 'Company.'}`;
  }

  /**
   * Draws "Yours truly," left-aligned directly above "For <Company>." and right-anchored
   * to the document margin, along with any attached company stamp overlay.
   */
  private static async drawYoursTrulySignOff(params: {
    pdfDoc: PDFDocument;
    page: PDFPage;
    fontRegular: any;
    fontBold: any;
    toPdfY: (y: number) => number;
    signY: number;
    minLeftX: number;
    rightAlignX: number;
    forCompanyText: string;
    yoursSize: number;
    companySize: number;
    gapY: number;
    stampTemplate?: LetterheadTemplate;
    stampOffsetY?: number;
    subLabel?: string;
    color?: any;
  }): Promise<void> {
    const {
      pdfDoc,
      page,
      fontRegular,
      fontBold,
      toPdfY,
      signY,
      minLeftX,
      rightAlignX,
      forCompanyText,
      yoursSize,
      companySize,
      gapY,
      stampTemplate,
      stampOffsetY = gapY / 2,
      subLabel,
      color = rgb(0, 0, 0),
    } = params;

    const yoursTrulyText = 'Yours truly,';
    const yoursW = fontRegular.widthOfTextAtSize(yoursTrulyText, yoursSize);
    const forW = fontBold.widthOfTextAtSize(forCompanyText, companySize);
    const blockW = Math.max(forW, yoursW);
    const signStartX = Math.max(minLeftX, rightAlignX - blockW);

    page.drawText(yoursTrulyText, {
      x: signStartX,
      y: toPdfY(signY),
      size: yoursSize,
      font: fontRegular,
      color,
    });

    page.drawText(forCompanyText, {
      x: signStartX,
      y: toPdfY(signY + gapY),
      size: companySize,
      font: fontBold,
      color,
    });

    if (subLabel) {
      page.drawText(subLabel, {
        x: signStartX,
        y: toPdfY(signY + gapY + 12),
        size: 7.5,
        font: fontRegular,
        color: rgb(0.45, 0.5, 0.55),
      });
    }

    const stampSpan = Math.max(blockW, 80);
    const stampCenterX =
      signStartX + blockW <= rightAlignX
        ? rightAlignX - stampSpan / 2
        : signStartX + stampSpan / 2;

    await this.drawSignatureStamp(
      pdfDoc,
      page,
      stampTemplate,
      stampCenterX,
      toPdfY(signY + stampOffsetY)
    );
  }

  /**
   * Draws an attached company stamp / signature image or PDF centered on top of the business signature block.
   */
  private static async drawSignatureStamp(
    pdfDoc: PDFDocument,
    page: PDFPage,
    stampTemplate: LetterheadTemplate | undefined,
    centerX: number,
    centerY: number,
    maxBoxSize: number = 74
  ): Promise<void> {
    if (!stampTemplate?.file_path || !fs.existsSync(stampTemplate.file_path)) {
      return;
    }
    try {
      const tplPath = stampTemplate.file_path;
      const ext = tplPath.toLowerCase();
      const stampBytes = fs.readFileSync(tplPath);

      if (stampTemplate.file_type === 'PDF' || ext.endsWith('.pdf')) {
        const stampDoc = await PDFDocument.load(stampBytes, { ignoreEncryption: true });
        if (stampDoc.getPageCount() > 0) {
          const srcPage = stampDoc.getPages()[0];
          const { width: sw, height: sh } = srcPage.getSize();
          const scale = Math.min(maxBoxSize / Math.max(sw, 1), maxBoxSize / Math.max(sh, 1));
          const drawW = sw * scale;
          const drawH = sh * scale;
          const [embeddedPage] = await pdfDoc.embedPages([srcPage]);
          page.drawPage(embeddedPage, {
            x: centerX - drawW / 2,
            y: centerY - drawH / 2,
            width: drawW,
            height: drawH,
            opacity: 0.88,
          });
        }
      } else if (
        stampTemplate.file_type === 'PNG' ||
        stampTemplate.file_type === 'JPG' ||
        ext.endsWith('.png') ||
        ext.endsWith('.jpg') ||
        ext.endsWith('.jpeg')
      ) {
        const embeddedImg =
          stampTemplate.file_type === 'PNG' || ext.endsWith('.png')
            ? await pdfDoc.embedPng(stampBytes)
            : await pdfDoc.embedJpg(stampBytes);
        const { width: iw, height: ih } = embeddedImg.scale(1);
        const scale = Math.min(maxBoxSize / Math.max(iw, 1), maxBoxSize / Math.max(ih, 1));
        const drawW = iw * scale;
        const drawH = ih * scale;
        page.drawImage(embeddedImg, {
          x: centerX - drawW / 2,
          y: centerY - drawH / 2,
          width: drawW,
          height: drawH,
          opacity: 0.88,
        });
      }
    } catch {
      // Stamp overlay fallback ignored
    }
  }
  /**
   * Generates a vector-accurate PDF invoice supporting both Digital letterhead backgrounds
   * and Preprinted stationery overlay.
   */
  static async generateInvoicePdf(invoice: Invoice, options: PdfGenerationOptions): Promise<Uint8Array> {
    const templateId = options.template?.id || invoice.letterhead_template_id || '';
    const templateName = (options.template?.name || '').toLowerCase();
    const layout = options.template?.layout_config;

    const isVarunShree =
      layout?.detected_archetype === 'VARUN_SHREE' ||
      templateId === 'builtin-varun-shree-igst-invoice' ||
      templateId === 'builtin-varun-shree-invoice-normal-gst' ||
      templateName.includes('varun shree') ||
      templateName.includes('varun sree');

    if (isVarunShree) {
      const isNormalGst =
        layout?.is_igst === false ||
        templateId === 'builtin-varun-shree-invoice-normal-gst' ||
        (templateName.includes('normal gst') && (templateName.includes('varun shree') || templateName.includes('varun sree')));
      return this.generateVarunShreeInvoicePdf(invoice, options, isNormalGst);
    }

    const isVarunInvoice =
      layout?.detected_archetype === 'VARUN_SYSTEMS' ||
      templateId === 'builtin-varun-invoice-normal-gst' ||
      templateId === 'builtin-varun-invoice-gst' ||
      templateName.includes('normal gst') ||
      templateName.includes('varun systems named gst invoice') ||
      (templateName.includes('varun') && templateName.includes('invoice')) ||
      (templateName.includes('varun') && templateName.includes('gst'));

    if (isVarunInvoice) {
      return this.generateVarunInvoicePdf(invoice, options);
    }

    const isDigital = options.mode === 'DIGITAL_LETTERHEAD';
    const template = options.template;
    const bgTemplate = options.letterheadTemplate || template;

    let pdfDoc: PDFDocument;
    let page: PDFPage;
    let hasFileBackground = false;

    // Check if background template file (PDF / PNG / JPG) exists
    const tplPath = bgTemplate?.file_path;
    const hasValidPath = Boolean(tplPath && fs.existsSync(tplPath));

    if (isDigital && hasValidPath && tplPath) {
      const ext = tplPath.toLowerCase();
      const templateBytes = fs.readFileSync(tplPath);

      if (bgTemplate?.file_type === 'PDF' || ext.endsWith('.pdf')) {
        pdfDoc = await PDFDocument.load(templateBytes, { ignoreEncryption: true });
        if (pdfDoc.getPageCount() > 0) {
          page = pdfDoc.getPage(0);
        } else {
          page = pdfDoc.addPage(
            bgTemplate?.orientation === 'LANDSCAPE' ? [841.89, 595.28] : [595.28, 841.89]
          );
        }
        hasFileBackground = true;
      } else if (
        bgTemplate?.file_type === 'PNG' ||
        bgTemplate?.file_type === 'JPG' ||
        ext.endsWith('.png') ||
        ext.endsWith('.jpg') ||
        ext.endsWith('.jpeg')
      ) {
        pdfDoc = await PDFDocument.create();
        const isLandscape = bgTemplate?.orientation === 'LANDSCAPE';
        page = pdfDoc.addPage(isLandscape ? [841.89, 595.28] : [595.28, 841.89]);
        const { width: pW, height: pH } = page.getSize();
        const embeddedImg =
          bgTemplate?.file_type === 'PNG' || ext.endsWith('.png')
            ? await pdfDoc.embedPng(templateBytes)
            : await pdfDoc.embedJpg(templateBytes);
        page.drawImage(embeddedImg, { x: 0, y: 0, width: pW, height: pH });
        hasFileBackground = true;
      } else {
        pdfDoc = await PDFDocument.create();
        page = pdfDoc.addPage(
          template?.orientation === 'LANDSCAPE' ? [841.89, 595.28] : [595.28, 841.89]
        );
      }
    } else {
      pdfDoc = await PDFDocument.create();
      page = pdfDoc.addPage(
        template?.orientation === 'LANDSCAPE' ? [841.89, 595.28] : [595.28, 841.89]
      );
    }

    let fontRegular: any;
    let fontBold: any;
    let currencySymbol = 'Rs.';

    const fontPaths = getLocalFontPaths();
    if (fontPaths.regular && fontPaths.bold) {
      try {
        const fontkit = require('@pdf-lib/fontkit');
        pdfDoc.registerFontkit(fontkit);
        const regBytes = fs.readFileSync(fontPaths.regular);
        const boldBytes = fs.readFileSync(fontPaths.bold);
        fontRegular = await pdfDoc.embedFont(regBytes);
        fontBold = await pdfDoc.embedFont(boldBytes);
        currencySymbol = '₹';
      } catch {
        fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
        fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        currencySymbol = 'Rs.';
      }
    } else {
      fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      currencySymbol = 'Rs.';
    }

    const { width, height } = page.getSize();

    // Helper: convert top-down Y coordinates to pdf-lib bottom-up Y coordinates
    const toPdfY = (topY: number) => height - topY;

    const leftX = layout?.customer_name?.x || 45;
    const tableWidth = Math.max(460, width - leftX * 2);

    // If no custom template background exists, draw clean, professional GST header & metadata
    if (!hasFileBackground) {
      // 1. Company Brand Header
      page.drawText(options.company.name || 'Enterprise Business', {
        x: leftX,
        y: toPdfY(32),
        size: 15,
        font: fontBold,
        color: rgb(0.08, 0.15, 0.28),
      });

      const compAddr = [
        options.company.registered_address,
        options.company.state ? `${options.company.state}${options.company.pin_code ? ` - ${options.company.pin_code}` : ''}` : '',
      ]
        .filter(Boolean)
        .join(', ');

      if (compAddr) {
        page.drawText(compAddr.slice(0, 75), {
          x: leftX,
          y: toPdfY(48),
          size: 8,
          font: fontRegular,
          color: rgb(0.3, 0.35, 0.4),
        });
      }

      const compContact = [
        options.company.phone ? `Phone: ${options.company.phone}` : '',
        options.company.email ? `Email: ${options.company.email}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      if (compContact) {
        page.drawText(compContact.slice(0, 75), {
          x: leftX,
          y: toPdfY(60),
          size: 7.5,
          font: fontRegular,
          color: rgb(0.35, 0.4, 0.45),
        });
      }

      const compTax = [
        `GSTIN: ${options.company.gstin || 'N/A'}`,
        options.company.pan ? `PAN: ${options.company.pan}` : '',
        options.branch?.name ? `Branch: ${options.branch.name}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      page.drawText(compTax, {
        x: leftX,
        y: toPdfY(72),
        size: 8,
        font: fontBold,
        color: rgb(0.12, 0.22, 0.38),
      });

      // Right Header: Document Title & Origin
      const docTypeStr = String(invoice.document_type || '');
      const docTitle =
        docTypeStr === 'QUOTATION'
          ? 'QUOTATION'
          : docTypeStr === 'PROFORMA_INVOICE'
          ? 'PROFORMA INVOICE'
          : docTypeStr === 'DELIVERY_CHALLAN'
          ? 'DELIVERY CHALLAN'
          : docTypeStr === 'CREDIT_NOTE'
          ? 'CREDIT NOTE'
          : docTypeStr === 'DEBIT_NOTE'
          ? 'DEBIT NOTE'
          : 'TAX INVOICE';

      page.drawText(docTitle, {
        x: width - 185,
        y: toPdfY(32),
        size: 14,
        font: fontBold,
        color: rgb(0.12, 0.35, 0.72),
      });

      page.drawText('ORIGINAL FOR RECIPIENT', {
        x: width - 185,
        y: toPdfY(47),
        size: 7.5,
        font: fontBold,
        color: rgb(0.45, 0.5, 0.55),
      });

      page.drawText(`State: ${options.company.state || ''} (${options.company.state_code || ''})`, {
        x: width - 185,
        y: toPdfY(59),
        size: 7.5,
        font: fontRegular,
        color: rgb(0.4, 0.45, 0.5),
      });

      // Header Rule
      page.drawLine({
        start: { x: leftX, y: toPdfY(84) },
        end: { x: leftX + tableWidth, y: toPdfY(84) },
        thickness: 1,
        color: rgb(0.2, 0.38, 0.68),
      });
    }

    // Print dynamic document values (respects uploaded preprinted-box templates when column X coords exist;
    // blank digital letterheads get full bordered table, headers, labels, bank details & terms!)
    const preprintedCols = layout?.table_columns;
    const isPreprintedOverlay =
      options.mode === 'PREPRINTED_STATIONERY' || Boolean(hasFileBackground && preprintedCols?.item_name?.x);
    const drawChrome = !isPreprintedOverlay;

    const baseMetaY = hasFileBackground ? (layout?.invoice_number?.y || 168) : 98;
    const invNumX = Math.min(drawChrome && hasFileBackground ? 390 : (layout?.invoice_number?.x || 390), width - 195);

    // Centered document title on blank digital letterheads (mirrors Quotations' clean title)
    if (hasFileBackground && drawChrome) {
      const docTitleMap: Record<string, string> = {
        TAX_INVOICE: 'TAX INVOICE',
        PROFORMA_INVOICE: 'PROFORMA INVOICE',
        CREDIT_NOTE: 'CREDIT NOTE',
        DEBIT_NOTE: 'DEBIT NOTE',
        DELIVERY_CHALLAN: 'DELIVERY CHALLAN',
      };
      const titleText = docTitleMap[String(invoice.document_type || 'TAX_INVOICE')] || 'TAX INVOICE';
      const titleSize = 13;
      const titleW = fontBold.widthOfTextAtSize(titleText, titleSize);
      const titleY = Math.max(148, baseMetaY - 16);
      page.drawText(titleText, {
        x: (width - titleW) / 2,
        y: toPdfY(titleY),
        size: titleSize,
        font: fontBold,
        color: rgb(0.08, 0.15, 0.28),
      });
    }

    // 1. Document Meta Information (respects detected template coordinates)
    const invNoStr = drawChrome ? `No: ${invoice.invoice_number}` : invoice.invoice_number;
    page.drawText(invNoStr, {
      x: invNumX,
      y: toPdfY(baseMetaY),
      size: 9.5,
      font: fontBold,
    });

    const invDateY = hasFileBackground && !drawChrome ? (layout?.invoice_date?.y || baseMetaY + 15) : baseMetaY + 14;
    const invDateStr = drawChrome ? `Date: ${invoice.invoice_date}` : invoice.invoice_date;
    page.drawText(invDateStr, {
      x: hasFileBackground && !drawChrome && layout?.invoice_date?.x ? layout.invoice_date.x : invNumX,
      y: toPdfY(invDateY),
      size: 8.5,
      font: fontRegular,
    });

    if (hasFileBackground && !drawChrome) {
      if (layout?.po_number && invoice.po_number) {
        page.drawText(invoice.po_number, {
          x: layout.po_number.x,
          y: toPdfY(layout.po_number.y),
          size: 8.5,
          font: fontRegular,
        });
      }
      if (layout?.po_date && invoice.po_date) {
        page.drawText(invoice.po_date, {
          x: layout.po_date.x,
          y: toPdfY(layout.po_date.y),
          size: 8.5,
          font: fontRegular,
        });
      }
      if (layout?.challan_number) {
        const challanVal = (invoice as any).challan_number || (invoice as any).reference_number || '';
        if (challanVal) {
          page.drawText(challanVal, {
            x: layout.challan_number.x,
            y: toPdfY(layout.challan_number.y),
            size: 8.5,
            font: fontRegular,
          });
        }
      }
      if (layout?.due_date) {
        page.drawText(invoice.due_date, {
          x: layout.due_date.x,
          y: toPdfY(layout.due_date.y),
          size: 8.5,
          font: fontRegular,
        });
      }
      if (layout?.place_of_supply) {
        page.drawText(`${invoice.place_of_supply_state} (${invoice.place_of_supply_code})`, {
          x: layout.place_of_supply.x,
          y: toPdfY(layout.place_of_supply.y),
          size: 8.5,
          font: fontRegular,
        });
      }
    } else {
      const dueDateY = invDateY + 14;
      page.drawText(`Due: ${invoice.due_date}`, {
        x: invNumX,
        y: toPdfY(dueDateY),
        size: 8.5,
        font: fontRegular,
      });

      const pos = dueDateY + 14;
      page.drawText(`POS: ${invoice.place_of_supply_state} (${invoice.place_of_supply_code})`, {
        x: invNumX,
        y: toPdfY(pos),
        size: 8.5,
        font: fontRegular,
      });

      if (invoice.created_by_device_name) {
        page.drawText(`Prepared By: ${invoice.created_by_device_name.slice(0, 24)}`, {
          x: invNumX,
          y: toPdfY(pos + 13),
          size: 7.5,
          font: fontRegular,
          color: rgb(0.4, 0.45, 0.5),
        });
      }
    }

    // 2. Customer Details
    const custX = layout?.customer_name?.x || leftX;
    const custY = hasFileBackground ? (drawChrome ? baseMetaY : (layout?.customer_name?.y || Math.max(baseMetaY + 10, 145))) : baseMetaY;

    if (drawChrome) {
      page.drawText('BILLED TO / CUSTOMER:', {
        x: custX,
        y: toPdfY(custY),
        size: 7.5,
        font: fontBold,
        color: rgb(0.35, 0.4, 0.45),
      });
    }

    const custNameY = drawChrome ? custY + 13 : custY;
    const custMaxW = drawChrome ? Math.max(120, invNumX - custX - 14) : 260;
    this.drawFittedCellText({
      page,
      text: invoice.customer_name,
      colLeftX: custX,
      colRightX: custX + custMaxW,
      y: toPdfY(custNameY),
      font: fontBold,
      baseSize: 9.5,
      minSize: 5.5,
      align: 'left',
      padX: 0,
    });

    let nextCustY = custNameY + 13;
    if (invoice.billing_address) {
      const addrY = hasFileBackground && layout?.billing_address?.y ? layout.billing_address.y : custNameY + 13;
      const addrX = hasFileBackground && layout?.billing_address?.x ? layout.billing_address.x : custX;
      const addrMaxW = hasFileBackground ? (layout?.billing_address?.width || 260) : custMaxW;
      const addrLines = invoice.billing_address
        .slice(0, 240)
        .replace(/\r/g, '')
        .split('\n')
        .map((ln) => ln.trim())
        .filter(Boolean)
        .flatMap((ln) => this.wrapTextLines(ln, addrMaxW, fontRegular, 8));
      let cursorAddrY = addrY;
      for (const ln of addrLines.slice(0, 4)) {
        page.drawText(ln, {
          x: addrX,
          y: toPdfY(cursorAddrY),
          size: 8,
          font: fontRegular,
        });
        cursorAddrY += 10.5;
      }
      nextCustY = cursorAddrY + 2;
    }

    if (invoice.customer_gstin) {
      const gstinY = drawChrome ? nextCustY : (hasFileBackground && layout?.customer_gstin?.y ? Math.max(layout.customer_gstin.y, nextCustY) : nextCustY);
      const gstinX = drawChrome ? custX : (hasFileBackground && layout?.customer_gstin?.x ? layout.customer_gstin.x : custX);
      const gstinLabel = drawChrome ? `GSTIN: ${invoice.customer_gstin}` : invoice.customer_gstin;
      page.drawText(gstinLabel, {
        x: gstinX,
        y: toPdfY(gstinY),
        size: 8,
        font: fontBold,
      });
    }

    if (hasFileBackground) {
      if (layout?.customer_state && invoice.place_of_supply_state) {
        page.drawText(invoice.place_of_supply_state, {
          x: layout.customer_state.x,
          y: toPdfY(layout.customer_state.y),
          size: 8,
          font: fontRegular,
        });
      }
      if (layout?.customer_state_code && invoice.place_of_supply_code) {
        page.drawText(String(invoice.place_of_supply_code), {
          x: layout.customer_state_code.x,
          y: toPdfY(layout.customer_state_code.y),
          size: 8,
          font: fontRegular,
        });
      }
    }

    // 3. Line Items Table (supports detected template columns and standard layout)
    const tCols = layout?.table_columns;
    const hasDetectedColumns = Boolean(
      tCols && (tCols.sr_no || tCols.item_name || tCols.total || tCols.taxable || tCols.rate)
    );

    const tableTop = drawChrome
      ? Math.max(hasFileBackground ? 225 : 172, nextCustY + 26)
      : Math.max(layout?.table_top_y || 230, custY + 50);
    let currentY = tableTop;
    let stdTableStartTopY = tableTop;
    const stdColDividers = [
      leftX,
      leftX + 24,
      leftX + 185,
      leftX + 240,
      leftX + 282,
      leftX + 344,
      leftX + 412,
      leftX + 444,
      leftX + tableWidth,
    ];

    const drawStdTableHeader = (yTop: number): number => {
      stdTableStartTopY = yTop;
      if (drawChrome) {
        page.drawRectangle({
          x: leftX,
          y: toPdfY(yTop + 20),
          width: tableWidth,
          height: 20,
          color: rgb(0.93, 0.95, 0.98),
          borderColor: rgb(0.25, 0.3, 0.38),
          borderWidth: 0.75,
        });

        const stdCols = [
          { name: '#', left: stdColDividers[0], right: stdColDividers[1], align: 'center' as const },
          { name: 'Item Description', left: stdColDividers[1], right: stdColDividers[2], align: 'left' as const },
          { name: 'HSN/SAC', left: stdColDividers[2], right: stdColDividers[3], align: 'center' as const },
          { name: 'Qty', left: stdColDividers[3], right: stdColDividers[4], align: 'center' as const },
          { name: 'Rate (Rs)', left: stdColDividers[4], right: stdColDividers[5], align: 'right' as const },
          { name: 'Taxable (Rs)', left: stdColDividers[5], right: stdColDividers[6], align: 'right' as const },
          { name: 'GST %', left: stdColDividers[6], right: stdColDividers[7], align: 'center' as const },
          { name: 'Total (Rs)', left: stdColDividers[7], right: stdColDividers[8], align: 'right' as const },
        ];

        for (const c of stdCols) {
          this.drawFittedCellText({
            page,
            text: c.name,
            colLeftX: c.left,
            colRightX: c.right,
            y: toPdfY(yTop + 13),
            font: fontBold,
            baseSize: 8,
            align: c.align,
            padX: 4,
            color: rgb(0.12, 0.18, 0.28),
          });
        }

        // Draw crisp vertical dividers inside the table header
        for (const divX of stdColDividers) {
          page.drawLine({
            start: { x: divX, y: toPdfY(yTop) },
            end: { x: divX, y: toPdfY(yTop + 20) },
            thickness: 0.6,
            color: rgb(0.45, 0.5, 0.58),
          });
        }

        return yTop + 32;
      }
      return yTop + 5;
    };

    currentY = drawStdTableHeader(currentY);

    const stdItemCount = invoice.items.length;
    const bottomReserve = hasFileBackground ? 230 : 175;
    const stdDescMaxW =
      hasDetectedColumns && tCols?.item_name?.width != null
        ? Math.max(tCols.item_name.width - 6, 80)
        : 153;
    const stdAvailablePage1H =
      stdItemCount <= 10
        ? height - bottomReserve - 15 - currentY
        : height - 55 - currentY;

    const { preset: stdPreset, rows: stdPrecomputedRows } = PdfEngine.selectAdaptiveRowPreset({
      items: invoice.items,
      maxWidth: stdDescMaxW,
      availablePage1Height: stdAvailablePage1H,
      fontBold,
      fontRegular,
    });

    let stdPageNumber = 1;
    let stdItemsOnPage = 0;

    // Render Items
    for (let i = 0; i < invoice.items.length; i++) {
      const it = invoice.items[i];
      const { wrappedLines: stdLines, rowHeight: estRowH } = stdPrecomputedRows[i];

      const stdMaxBottomY =
        stdItemCount <= 10 ? height - bottomReserve - 15 : height - 55;
      const stdOverflows =
        (stdItemCount > 10 && stdItemsOnPage >= 10) ||
        (currentY + estRowH > stdMaxBottomY && stdItemsOnPage > 0);

      if (stdOverflows) {
        this.drawContinuedNotice({
          page,
          rightX: leftX + tableWidth,
          y: toPdfY(currentY + 10),
          font: fontBold,
          label: `${invoice.invoice_number} (Continued)`,
          size: 7.5,
        });
        page = pdfDoc.addPage([width, height]);
        if (hasFileBackground && bgTemplate) {
          await this.drawLetterheadBackground(pdfDoc, page, bgTemplate);
        }
        const contTitleY = hasFileBackground ? Math.max(130, (layout?.table_top_y || 230) - 35) : 35;
        page.drawText(`${invoice.invoice_number}`, {
          x: leftX,
          y: toPdfY(contTitleY),
          size: 10,
          font: fontBold,
          color: rgb(0.15, 0.2, 0.25),
        });
        currentY = drawStdTableHeader(contTitleY + 14);
        stdPageNumber++;
        stdItemsOnPage = 0;
      }

      const rowY = currentY;

      if (hasDetectedColumns && tCols) {
        // Dynamic Column Alignment matching uploaded template
        if (tCols.sr_no && tCols.sr_no.x != null) {
          page.drawText(String(i + 1), {
            x: tCols.sr_no.x + 3,
            y: toPdfY(rowY),
            size: stdPreset.cellFontSize,
            font: fontRegular,
          });
        }

        const itemX = tCols.item_name && tCols.item_name.x != null ? tCols.item_name.x + 3 : leftX + 30;
        let dynLineY = rowY;
        for (let lIdx = 0; lIdx < stdLines.length; lIdx++) {
          const dl = stdLines[lIdx];
          if (lIdx > 0) dynLineY += dl.isTitle ? stdPreset.titleAdv : stdPreset.descAdv;
          page.drawText(dl.text, {
            x: itemX,
            y: toPdfY(dynLineY),
            size: dl.size,
            font: dl.isTitle ? fontBold : fontRegular,
            color: dl.isTitle ? rgb(0, 0, 0) : rgb(0.35, 0.35, 0.35),
          });
        }

        if (tCols.hsn_sac && tCols.hsn_sac.x != null) {
          page.drawText(it.hsn_or_sac || '', {
            x: tCols.hsn_sac.x + 3,
            y: toPdfY(rowY),
            size: stdPreset.cellFontSize,
            font: fontRegular,
          });
        }

        if (tCols.qty && tCols.qty.x != null) {
          const qtyStr = tCols.unit ? String(it.quantity) : `${it.quantity} ${it.unit}`;
          page.drawText(qtyStr, {
            x: tCols.qty.x + 3,
            y: toPdfY(rowY),
            size: stdPreset.cellFontSize,
            font: fontRegular,
          });
        }

        if (tCols.unit && tCols.unit.x != null && it.unit) {
          page.drawText(it.unit, {
            x: tCols.unit.x + 3,
            y: toPdfY(rowY),
            size: stdPreset.cellFontSize,
            font: fontRegular,
          });
        }

        if (tCols.rate && tCols.rate.x != null) {
          this.drawFittedCellText({
            page,
            text: String(it.rate ?? ''),
            colLeftX: tCols.rate.x,
            colRightX: tCols.rate.x + (tCols.rate.width || 58),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.cellFontSize,
            align: 'right',
            padX: 3,
          });
        }

        if (tCols.taxable && tCols.taxable.x != null) {
          this.drawFittedCellText({
            page,
            text: String(it.taxable_value ?? ''),
            colLeftX: tCols.taxable.x,
            colRightX: tCols.taxable.x + (tCols.taxable.width || 64),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.cellFontSize,
            align: 'right',
            padX: 3,
          });
        }

        if (tCols.cgst_rate && tCols.cgst_rate.x != null) {
          const halfRate = (Number(it.gst_rate || 0) / 2).toFixed(1).replace('.0', '');
          this.drawFittedCellText({
            page,
            text: `${halfRate}%`,
            colLeftX: tCols.cgst_rate.x,
            colRightX: tCols.cgst_rate.x + (tCols.cgst_rate.width || 24),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.subCellFontSize,
            align: 'center',
            padX: 2,
          });
        }
        if (tCols.cgst_amt && tCols.cgst_amt.x != null) {
          const halfAmt = (Number(it.taxable_value || 0) * Number(it.gst_rate || 0) / 200).toFixed(2);
          this.drawFittedCellText({
            page,
            text: halfAmt,
            colLeftX: tCols.cgst_amt.x,
            colRightX: tCols.cgst_amt.x + (tCols.cgst_amt.width || 44),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.subCellFontSize,
            align: 'right',
            padX: 2,
          });
        }

        if (tCols.sgst_rate && tCols.sgst_rate.x != null) {
          const halfRate = (Number(it.gst_rate || 0) / 2).toFixed(1).replace('.0', '');
          this.drawFittedCellText({
            page,
            text: `${halfRate}%`,
            colLeftX: tCols.sgst_rate.x,
            colRightX: tCols.sgst_rate.x + (tCols.sgst_rate.width || 24),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.subCellFontSize,
            align: 'center',
            padX: 2,
          });
        }
        if (tCols.sgst_amt && tCols.sgst_amt.x != null) {
          const halfAmt = (Number(it.taxable_value || 0) * Number(it.gst_rate || 0) / 200).toFixed(2);
          this.drawFittedCellText({
            page,
            text: halfAmt,
            colLeftX: tCols.sgst_amt.x,
            colRightX: tCols.sgst_amt.x + (tCols.sgst_amt.width || 44),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.subCellFontSize,
            align: 'right',
            padX: 2,
          });
        }

        if (tCols.igst_rate && tCols.igst_rate.x != null) {
          this.drawFittedCellText({
            page,
            text: `${it.gst_rate}%`,
            colLeftX: tCols.igst_rate.x,
            colRightX: tCols.igst_rate.x + (tCols.igst_rate.width || 26),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.subCellFontSize,
            align: 'center',
            padX: 2,
          });
        }
        if (tCols.igst_amt && tCols.igst_amt.x != null) {
          const igstAmt = (Number(it.taxable_value || 0) * Number(it.gst_rate || 0) / 100).toFixed(2);
          this.drawFittedCellText({
            page,
            text: igstAmt,
            colLeftX: tCols.igst_amt.x,
            colRightX: tCols.igst_amt.x + (tCols.igst_amt.width || 52),
            y: toPdfY(rowY),
            font: fontRegular,
            baseSize: stdPreset.subCellFontSize,
            align: 'right',
            padX: 2,
          });
        }

        if (tCols.total && tCols.total.x != null) {
          this.drawFittedCellText({
            page,
            text: String(it.line_total ?? ''),
            colLeftX: tCols.total.x,
            colRightX: tCols.total.x + (tCols.total.width || 65),
            y: toPdfY(rowY),
            font: fontBold,
            baseSize: stdPreset.cellFontSize,
            align: 'right',
            padX: 3,
          });
        }

        const noteBottomY = dynLineY;

        if (!hasFileBackground) {
          page.drawLine({
            start: { x: leftX, y: toPdfY(noteBottomY + 2.5) },
            end: { x: leftX + tableWidth, y: toPdfY(noteBottomY + 2.5) },
            thickness: 0.5,
            color: rgb(0.88, 0.88, 0.88),
          });
        }

        currentY = noteBottomY + (stdItemCount <= 5 ? 16 : Math.max(stdPreset.titleAdv + 3.5, stdPreset.rowPad + 5));
      } else {
        this.drawFittedCellText({ page, text: (i + 1).toString(), colLeftX: leftX, colRightX: leftX + 24, y: toPdfY(rowY), font: fontRegular, baseSize: stdPreset.cellFontSize, align: 'center', padX: 2 });
        let stdLineY = rowY;
        for (let lIdx = 0; lIdx < stdLines.length; lIdx++) {
          const dl = stdLines[lIdx];
          if (lIdx > 0) stdLineY += dl.isTitle ? stdPreset.titleAdv : stdPreset.descAdv;
          page.drawText(dl.text, {
            x: leftX + 28,
            y: toPdfY(stdLineY),
            size: dl.size,
            font: dl.isTitle ? fontBold : fontRegular,
            color: dl.isTitle ? rgb(0, 0, 0) : rgb(0.35, 0.35, 0.35),
          });
        }
        this.drawFittedCellText({ page, text: it.hsn_or_sac || '-', colLeftX: leftX + 185, colRightX: leftX + 240, y: toPdfY(rowY), font: fontRegular, baseSize: stdPreset.cellFontSize, align: 'center', padX: 3 });
        this.drawFittedCellText({ page, text: `${it.quantity} ${it.unit}`, colLeftX: leftX + 240, colRightX: leftX + 282, y: toPdfY(rowY), font: fontRegular, baseSize: stdPreset.cellFontSize, align: 'center', padX: 2 });
        this.drawFittedCellText({ page, text: PdfEngine.formatAmt(it.rate), colLeftX: leftX + 282, colRightX: leftX + 344, y: toPdfY(rowY), font: fontRegular, baseSize: stdPreset.cellFontSize, align: 'right', padX: 4 });
        this.drawFittedCellText({ page, text: PdfEngine.formatAmt(it.taxable_value), colLeftX: leftX + 344, colRightX: leftX + 412, y: toPdfY(rowY), font: fontRegular, baseSize: stdPreset.cellFontSize, align: 'right', padX: 4 });
        this.drawFittedCellText({ page, text: `${it.gst_rate}%`, colLeftX: leftX + 412, colRightX: leftX + 444, y: toPdfY(rowY), font: fontRegular, baseSize: stdPreset.cellFontSize, align: 'center', padX: 2 });
        this.drawFittedCellText({ page, text: PdfEngine.formatAmt(it.line_total), colLeftX: leftX + 444, colRightX: leftX + tableWidth, y: toPdfY(rowY), font: fontBold, baseSize: stdPreset.cellFontSize, align: 'right', padX: 4 });

        const noteBottomY = stdLineY;

        if (drawChrome) {
          page.drawLine({
            start: { x: leftX, y: toPdfY(noteBottomY + 6) },
            end: { x: leftX + tableWidth, y: toPdfY(noteBottomY + 6) },
            thickness: 0.5,
            color: rgb(0.72, 0.76, 0.82),
          });
        }

        currentY = noteBottomY + (stdItemCount <= 5 ? 18 : Math.max(stdPreset.titleAdv + 3.5, stdPreset.rowPad + 6));
      }
      stdItemsOnPage++;
    }

    // Close the table with crisp outer & vertical column borders right after the last item row!
    if (drawChrome) {
      const tableBodyCloseY = currentY - (stdItemCount <= 5 ? 12 : 4);
      for (const divX of stdColDividers) {
        page.drawLine({
          start: { x: divX, y: toPdfY(stdTableStartTopY + 20) },
          end: { x: divX, y: toPdfY(tableBodyCloseY) },
          thickness: 0.6,
          color: rgb(0.45, 0.5, 0.58),
        });
      }
      page.drawLine({
        start: { x: leftX, y: toPdfY(tableBodyCloseY) },
        end: { x: leftX + tableWidth, y: toPdfY(tableBodyCloseY) },
        thickness: 0.75,
        color: rgb(0.25, 0.3, 0.38),
      });
      currentY = tableBodyCloseY;
    }

    // Ensure footer/totals have room on last page
    if (currentY + 15 > height - bottomReserve) {
      page = pdfDoc.addPage([width, height]);
      if (hasFileBackground && bgTemplate) {
        await this.drawLetterheadBackground(pdfDoc, page, bgTemplate);
      }
      currentY = hasFileBackground ? Math.max(130, (layout?.table_top_y || 230) - 20) : 45;
    }

    // 4. Totals Section — flow immediately after the last item row (respect uploaded preprinted-box coordinates when present)
    const totalsY = hasFileBackground && layout?.table_bottom_margin
      ? Math.min(Math.max(currentY + 18, height - layout.table_bottom_margin), height - bottomReserve)
      : Math.min(currentY + 22, height - bottomReserve);

    if (invoice.amount_in_words) {
      const wordsX = hasFileBackground && layout?.amount_in_words?.x ? layout.amount_in_words.x : leftX;
      const wordsY = hasFileBackground && layout?.amount_in_words?.y ? layout.amount_in_words.y : totalsY + 8;
      page.drawText(invoice.amount_in_words, {
        x: wordsX,
        y: toPdfY(wordsY),
        size: 8.5,
        font: fontBold,
        maxWidth: hasFileBackground ? 360 : 300,
        lineHeight: 11,
      });
    }

    const totLabelX = width - 220;
    const totValLeftX = totLabelX + 75;
    const totValRightX = leftX + tableWidth;

    page.drawText('Taxable Value:', { x: totLabelX, y: toPdfY(totalsY), size: 8.5, font: fontRegular });
    this.drawFittedCellText({ page, text: `${currencySymbol} ${PdfEngine.formatAmt(invoice.total_taxable_value)}`, colLeftX: totValLeftX, colRightX: totValRightX, y: toPdfY(totalsY), font: fontRegular, baseSize: 8.5, align: 'right', padX: 4 });

    if (invoice.is_inter_state) {
      page.drawText('IGST:', { x: totLabelX, y: toPdfY(totalsY + 15), size: 8.5, font: fontRegular });
      this.drawFittedCellText({ page, text: `${currencySymbol} ${PdfEngine.formatAmt(invoice.total_igst)}`, colLeftX: totValLeftX, colRightX: totValRightX, y: toPdfY(totalsY + 15), font: fontRegular, baseSize: 8.5, align: 'right', padX: 4 });
    } else {
      page.drawText('CGST:', { x: totLabelX, y: toPdfY(totalsY + 15), size: 8.5, font: fontRegular });
      this.drawFittedCellText({ page, text: `${currencySymbol} ${PdfEngine.formatAmt(invoice.total_cgst)}`, colLeftX: totValLeftX, colRightX: totValRightX, y: toPdfY(totalsY + 15), font: fontRegular, baseSize: 8.5, align: 'right', padX: 4 });

      page.drawText('SGST:', { x: totLabelX, y: toPdfY(totalsY + 30), size: 8.5, font: fontRegular });
      this.drawFittedCellText({ page, text: `${currencySymbol} ${PdfEngine.formatAmt(invoice.total_sgst)}`, colLeftX: totValLeftX, colRightX: totValRightX, y: toPdfY(totalsY + 30), font: fontRegular, baseSize: 8.5, align: 'right', padX: 4 });
    }

    if (Number(invoice.round_off) !== 0) {
      page.drawText('Round Off:', { x: totLabelX, y: toPdfY(totalsY + 45), size: 8.5, font: fontRegular });
      this.drawFittedCellText({ page, text: `${currencySymbol} ${Number(invoice.round_off).toFixed(2)}`, colLeftX: totValLeftX, colRightX: totValRightX, y: toPdfY(totalsY + 45), font: fontRegular, baseSize: 8.5, align: 'right', padX: 4 });
    }

    page.drawLine({
      start: { x: totLabelX, y: toPdfY(totalsY + 56) },
      end: { x: totValRightX, y: toPdfY(totalsY + 56) },
      thickness: 0.75,
      color: rgb(0.65, 0.65, 0.65),
    });

    page.drawText('Grand Total:', {
      x: totLabelX,
      y: toPdfY(totalsY + 72),
      size: 11,
      font: fontBold,
      color: rgb(0.08, 0.15, 0.25),
    });

    this.drawFittedCellText({
      page,
      text: `${currencySymbol} ${PdfEngine.formatAmt(invoice.grand_total)}`,
      colLeftX: totValLeftX,
      colRightX: totValRightX,
      y: toPdfY(totalsY + 72),
      font: fontBold,
      baseSize: 11,
      align: 'right',
      padX: 4,
      color: rgb(0.08, 0.15, 0.25),
    });

    if (drawChrome) {
      // Bank details for payment (leave clearance below wrapped amount_in_words)
      const { bankName: compBankName, bankAccNo: compBankAccNo, bankIfsc: compBankIfsc } = resolveDocumentBankDetails(
        invoice,
        options.company,
        options.branch
      );
      if (compBankName || compBankAccNo) {
        page.drawText('BANK PAYMENT DETAILS:', {
          x: leftX,
          y: toPdfY(totalsY + 38),
          size: 7.5,
          font: fontBold,
          color: rgb(0.3, 0.35, 0.4),
        });
        page.drawText(
          `Bank: ${compBankName || '-'} | A/C: ${compBankAccNo || '-'} | IFSC: ${compBankIfsc || '-'}`,
          {
            x: leftX,
            y: toPdfY(totalsY + 50),
            size: 7.5,
            font: fontRegular,
            color: rgb(0.3, 0.35, 0.4),
          }
        );
      }

      // Terms & notes if any
      const terms = invoice.terms_conditions || options.company.default_invoice_terms;
      if (terms) {
        page.drawText('TERMS & CONDITIONS:', {
          x: leftX,
          y: toPdfY(totalsY + 64),
          size: 7,
          font: fontBold,
          color: rgb(0.4, 0.45, 0.5),
        });
        const termLines = String(terms)
          .replace(/\r/g, '')
          .split('\n')
          .map((ln) => ln.trim())
          .filter(Boolean)
          .flatMap((ln) => this.wrapTextLines(ln, 315, fontRegular, 6.5));
        let tY = totalsY + 74;
        for (const tLine of termLines.slice(0, 7)) {
          page.drawText(tLine, {
            x: leftX,
            y: toPdfY(tY),
            size: 6.5,
            font: fontRegular,
            color: rgb(0.4, 0.45, 0.5),
          });
          tY += 9;
        }
      }

      // Bottom computer generated footnote (only on blank white pages — avoids colliding with company letterhead footers)
      if (!hasFileBackground) {
        page.drawText('This is a computer generated document and does not require a physical signature.', {
          x: leftX,
          y: toPdfY(height - 18),
          size: 6.5,
          font: fontRegular,
          color: rgb(0.55, 0.6, 0.65),
        });
      }
    }

    const forCompanyText = this.formatSignOffCompanyLine(
      invoice.sign_off_company,
      options.company,
      hasFileBackground ? bgTemplate || null : null
    );
    await this.drawYoursTrulySignOff({
      pdfDoc,
      page,
      fontRegular,
      fontBold,
      toPdfY,
      signY: totalsY + 98,
      minLeftX: leftX + 150,
      rightAlignX: leftX + tableWidth - 5,
      forCompanyText,
      yoursSize: 8.5,
      companySize: 9.5,
      gapY: 30,
      stampTemplate: options.stampTemplate,
      stampOffsetY: 16,
      subLabel: !hasFileBackground ? '[ Authorized Signatory ]' : undefined,
      color: rgb(0.1, 0.15, 0.2),
    });

    return await pdfDoc.save();
  }

  /**
   * Generates a 1-page Physical Letterhead Ruler Calibration PDF
   * Contains millimeter and point grid lines so users can print directly onto their
   * physical stationery and measure exact topMarginMm and bottomMarginMm clearances.
   */
  static async generateLetterheadCalibrationPdf(): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    let fontRegular: any;
    let fontBold: any;

    try {
      fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    } catch {
      fontRegular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
      fontBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
    }

    const page = pdfDoc.addPage([595.28, 841.89]);
    const { width, height } = page.getSize();
    const MM_TO_PT = 2.83464567;
    const toPdfY = (topY: number) => height - topY;

    // Background subtle border
    page.drawRectangle({
      x: 10,
      y: 10,
      width: width - 20,
      height: height - 20,
      borderColor: rgb(0.85, 0.85, 0.85),
      borderWidth: 0.5,
    });

    // 1. Top Ruler (0 mm to 100 mm from top edge)
    const topMaxMm = 100;
    for (let mm = 0; mm <= topMaxMm; mm++) {
      const y = toPdfY(mm * MM_TO_PT);
      const is10 = mm % 10 === 0;
      const is5 = mm % 5 === 0;
      const isDefault = mm === 55;
      const tickW = isDefault ? 28 : is10 ? 20 : is5 ? 12 : 6;

      // Left tick
      page.drawLine({
        start: { x: 0, y },
        end: { x: tickW, y },
        thickness: isDefault ? 1.5 : is10 ? 1 : 0.5,
        color: isDefault ? rgb(0.85, 0.1, 0.1) : rgb(0.2, 0.2, 0.2),
      });

      // Right tick
      page.drawLine({
        start: { x: width - tickW, y },
        end: { x: width, y },
        thickness: isDefault ? 1.5 : is10 ? 1 : 0.5,
        color: isDefault ? rgb(0.85, 0.1, 0.1) : rgb(0.2, 0.2, 0.2),
      });

      // Label every 10 mm
      if (is10 || isDefault) {
        const lbl = isDefault ? '55 mm (DEFAULT TOP)' : `${mm} mm`;
        const f = isDefault ? fontBold : fontRegular;
        const color = isDefault ? rgb(0.85, 0.1, 0.1) : rgb(0.3, 0.3, 0.3);
        const lblSize = isDefault ? 7.5 : mm === 100 ? 5.5 : 6.5;
        const lblX = isDefault ? 47 : tickW + 3;
        const lblY = isDefault ? y + 4 : mm === 0 ? y - 8 : y - 2.5;
        page.drawText(lbl, {
          x: lblX,
          y: lblY,
          size: lblSize,
          font: f,
          color,
        });
      }
    }

    // Default Top Clearance Guide Line (55 mm)
    const topGuideY = toPdfY(55 * MM_TO_PT);
    page.drawLine({
      start: { x: 30, y: topGuideY },
      end: { x: width - 30, y: topGuideY },
      thickness: 1,
      color: rgb(0.85, 0.15, 0.15),
    });
    page.drawText('--- DEFAULT TOP LETTERHEAD CLEARANCE (55 mm / 155.9 pt) ---', {
      x: 160,
      y: topGuideY + 4,
      size: 7.5,
      font: fontBold,
      color: rgb(0.85, 0.15, 0.15),
    });

    // 2. Bottom Ruler (0 mm to 60 mm from bottom edge upwards)
    const botMaxMm = 60;
    for (let mm = 0; mm <= botMaxMm; mm++) {
      const y = mm * MM_TO_PT;
      const is10 = mm % 10 === 0;
      const is5 = mm % 5 === 0;
      const isDefault = mm === 32;
      const tickW = isDefault ? 28 : is10 ? 20 : is5 ? 12 : 6;

      // Left tick
      page.drawLine({
        start: { x: 0, y },
        end: { x: tickW, y },
        thickness: isDefault ? 1.5 : is10 ? 1 : 0.5,
        color: isDefault ? rgb(0.1, 0.4, 0.85) : rgb(0.2, 0.2, 0.2),
      });

      // Right tick
      page.drawLine({
        start: { x: width - tickW, y },
        end: { x: width, y },
        thickness: isDefault ? 1.5 : is10 ? 1 : 0.5,
        color: isDefault ? rgb(0.1, 0.4, 0.85) : rgb(0.2, 0.2, 0.2),
      });

      // Label every 10 mm or at default (32 mm)
      if (is10 || isDefault) {
        const lbl = isDefault ? '32 mm (DEFAULT BOTTOM)' : `${mm} mm`;
        const f = isDefault ? fontBold : fontRegular;
        const color = isDefault ? rgb(0.1, 0.4, 0.85) : rgb(0.3, 0.3, 0.3);
        const lblSize = isDefault ? 7.5 : 6.5;
        const lblX = isDefault ? 47 : tickW + 3;
        const lblY = isDefault ? y + 4 : mm === 0 ? y + 3 : y - 2.5;
        page.drawText(lbl, {
          x: lblX,
          y: lblY,
          size: lblSize,
          font: f,
          color,
        });
      }
    }

    // Default Bottom Clearance Guide Line (32 mm)
    const botGuideY = 32 * MM_TO_PT;
    page.drawLine({
      start: { x: 30, y: botGuideY },
      end: { x: width - 30, y: botGuideY },
      thickness: 1,
      color: rgb(0.1, 0.4, 0.85),
    });
    page.drawText('--- DEFAULT BOTTOM LETTERHEAD FOOTER CLEARANCE (32 mm / 90.7 pt) ---', {
      x: 158,
      y: botGuideY + 4,
      size: 7.5,
      font: fontBold,
      color: rgb(0.1, 0.4, 0.85),
    });

    // 3. Side Margins Guide (15 mm Left & Right)
    const leftMarginX = 15 * MM_TO_PT;
    const rightMarginX = width - (15 * MM_TO_PT);

    page.drawLine({
      start: { x: leftMarginX, y: botGuideY },
      end: { x: leftMarginX, y: topGuideY },
      thickness: 0.5,
      color: rgb(0.2, 0.65, 0.3),
    });
    page.drawLine({
      start: { x: rightMarginX, y: botGuideY },
      end: { x: rightMarginX, y: topGuideY },
      thickness: 0.5,
      color: rgb(0.2, 0.65, 0.3),
    });

    // 4. Instructions in the Center
    const centerY = (topGuideY + botGuideY) / 2;

    page.drawText('ENTERPRISE MANAGEMENT', {
      x: 230,
      y: centerY + 130,
      size: 16,
      font: fontBold,
      color: rgb(0.1, 0.15, 0.25),
    });
    page.drawText('PHYSICAL LETTERHEAD RULER CALIBRATION SHEET', {
      x: 140,
      y: centerY + 110,
      size: 11,
      font: fontBold,
      color: rgb(0.25, 0.3, 0.4),
    });

    const instructions = [
      'HOW TO CALIBRATE YOUR PRE-PRINTED PHYSICAL STATIONERY:',
      '',
      '1. Feed your pre-printed physical letterhead paper into your printer.',
      '2. Print this calibration page at 100% scale (Do NOT choose "Fit to Printable Area").',
      '3. Hold the printed sheet against light or inspect the top header:',
      '   - Look at the top ruler to find where your printed logo/header ends.',
      '   - The default clearance is set to 55 mm (red dashed line).',
      '4. Inspect the bottom footer address block:',
      '   - Look at the bottom ruler to find where your printed footer/contact details begin.',
      '   - The default clearance is set to 32 mm (blue dashed line).',
      '5. Side margins are set to 15 mm on both left and right (green lines).',
      '6. Enter these exact millimeter measurements in the Quotation form or Software Settings',
      '   to achieve 100% laser-precise alignment on your physical letterhead stationery.',
      '',
      'NOTE: The software does NOT print any digital company logo or header banner by default,',
      'ensuring your pre-printed stationery is never double-printed or smudged.',
    ];

    let instY = centerY + 75;
    for (const line of instructions) {
      const isHeader = line.startsWith('HOW') || line.startsWith('NOTE');
      page.drawText(line, {
        x: 65,
        y: instY,
        size: isHeader ? 8.5 : 8,
        font: isHeader ? fontBold : fontRegular,
        color: isHeader ? rgb(0.1, 0.1, 0.1) : rgb(0.3, 0.35, 0.4),
      });
      instY -= 14;
    }

    return await pdfDoc.save();
  }

  /**
   * Generates a vector-accurate PDF matching the Varun Systems GST Invoice format
   * Matches the exact layout, grid headers, table styling, terms and bank details
   */
  static async generateVarunInvoicePdf(
    invoice: Invoice,
    options: PdfGenerationOptions
  ): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    let fontRegular: any;
    let fontBold: any;
    let fontItalic: any;
    let fontHandwriting: any = null;

    let fontkitLoaded = false;
    try {
      const fontkit = require('@pdf-lib/fontkit');
      pdfDoc.registerFontkit(fontkit);
      fontkitLoaded = true;
    } catch {}

    const fontPaths = getLocalFontPaths();
    if (fontkitLoaded && fontPaths.regular && fontPaths.bold) {
      try {
        const regBytes = fs.readFileSync(fontPaths.regular);
        const boldBytes = fs.readFileSync(fontPaths.bold);
        fontRegular = await pdfDoc.embedFont(regBytes);
        fontBold = await pdfDoc.embedFont(boldBytes);
        fontItalic = fontRegular;
      } catch {
        fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
        fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
      }
    } else {
      fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
    }

    if (fontkitLoaded) {
      const hwPath = getHandwritingFontPath();
      if (hwPath && fs.existsSync(hwPath)) {
        try {
          const hwBytes = fs.readFileSync(hwPath);
          fontHandwriting = await pdfDoc.embedFont(hwBytes);
        } catch (err) {
          console.warn('Could not embed handwriting font:', err);
        }
      }
    }

    const formatAmt = (val: any) => PdfEngine.formatAmt(val);

    const formatInvoiceDate = (d?: string) => {
      if (!d) return '';
      const clean = d.split('T')[0];
      const parts = clean.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
      }
      return d;
    };

    const formatPoDate = (d?: string) => {
      if (!d) return '';
      const clean = d.split('T')[0];
      const parts = clean.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const monthIdx = parseInt(parts[1], 10) - 1;
        const monthStr = months[monthIdx] || parts[1];
        return `${parts[2]}-${monthStr}-${parts[0]}`;
      }
      return d;
    };

    const MM_TO_PT = 2.83464567;
    const activeBgTemplateForMargins = PdfEngine.resolveActiveLetterheadBackground(invoice, options);
    const hasBgOverlayForMargins = Boolean(
      activeBgTemplateForMargins?.file_path && fs.existsSync(activeBgTemplateForMargins.file_path)
    );
    // Configurable clearances (when letterhead background is active, ensure >=40mm top & >=40mm bottom to clear logo and footer)
    const rawTopMarginMm = invoice.top_margin_mm !== undefined ? Number(invoice.top_margin_mm) : 40.0;
    const rawBottomMarginMm = invoice.bottom_margin_mm !== undefined ? Number(invoice.bottom_margin_mm) : 30.0;
    const topMarginMm = hasBgOverlayForMargins ? Math.max(Math.min(rawTopMarginMm, 42.0), 38.0) : rawTopMarginMm;
    const bottomMarginMm = hasBgOverlayForMargins ? Math.max(rawBottomMarginMm, 54.0) : rawBottomMarginMm;
    const leftMarginMm = invoice.left_margin_mm !== undefined ? Number(invoice.left_margin_mm) : 15.0;
    const rightMarginMm = invoice.right_margin_mm !== undefined ? Number(invoice.right_margin_mm) : 15.0;

    const topMarginPt = topMarginMm * MM_TO_PT;
    const bottomMarginPt = bottomMarginMm * MM_TO_PT;
    const leftX = leftMarginMm * MM_TO_PT;
    const rightMarginPt = rightMarginMm * MM_TO_PT;

    const pageWidthPt = 595.28;
    const pageHeightPt = 841.89;
    const tableWidth = pageWidthPt - leftX - rightMarginPt; // 510.24 pt on A4
    const rightX = leftX + tableWidth; // 552.76 pt

    // Determine GST tax mode: Inter-state (IGST) vs Intra-state (CGST + SGST)
    const templateId = options.template?.id || invoice.letterhead_template_id || '';
    const templateName = (options.template?.name || '').toLowerCase();
    const isNormalGstTemplate =
      templateId === 'builtin-varun-invoice-normal-gst' ||
      templateName.includes('normal gst');

    const companyGstin = (options.company?.gstin || options.branch?.gstin || '').trim();
    const companyState = (options.company?.state || options.branch?.state || '').trim();
    const companyStateCode = resolveSupplierStateCode(options.company, options.branch, '');

    const customerGstin = (invoice.customer_gstin || '').trim();
    const gstinStateCode = customerGstin.length >= 2 ? customerGstin.substring(0, 2) : '';

    const receiverState = (
      invoice.place_of_supply_state ||
      (invoice as any).customer_state ||
      companyState ||
      ''
    ).trim();

    const receiverStateCode = resolvePlaceOfSupplyStateCode({
      placeOfSupplyCode: invoice.place_of_supply_code,
      placeOfSupplyState: receiverState,
      customerStateCode: (invoice as any).customer_state_code,
      customerState: (invoice as any).customer_state,
      customerGstin,
      fallbackStateCode: companyStateCode,
    });

    const hasStateCodes = Boolean(companyStateCode && receiverStateCode);
    const isInterState = hasStateCodes
      ? isInterStateSupply(companyStateCode, receiverStateCode, companyState, receiverState)
      : isNormalGstTemplate
      ? (Number(invoice.total_igst || 0) > 0 && Number(invoice.total_cgst || 0) === 0)
      : Boolean(invoice.is_inter_state || Number(invoice.total_igst || 0) > 0);

    // Columns structure (generous numeric widths so large Indian currency totals never touch vertical dividers)
    const cols = isInterState
      ? [
          { name: 'S No', key: 'sr', width: 22, align: 'center' },
          { name: 'Description of Goods', key: 'desc', width: tableWidth - (22 + 48 + 26 + 58 + 64 + 18 + 58 + 68), align: 'left' },
          { name: 'HSN/SAC Code', key: 'hsn', width: 48, align: 'center' },
          { name: 'Qty', key: 'qty', width: 26, align: 'center' },
          { name: 'Base Rate', key: 'rate', width: 58, align: 'right' },
          { name: 'Taxable Amount', key: 'taxable', width: 64, align: 'right' },
          { name: 'IGST', key: 'igst', width: 76, subCols: [{ name: '%', width: 18 }, { name: 'Amt.', width: 58 }] },
          { name: 'Total Amount', key: 'total', width: 68, align: 'right' },
        ]
      : [
          { name: 'S No', key: 'sr', width: 18, align: 'center' },
          // Match the IGST description width; the extra tax columns are balanced by
          // compacting HSN and quantity slightly so both variants wrap rows identically.
          { name: 'Description of Goods', key: 'desc', width: tableWidth - (18 + 41 + 21 + 50 + 56 + 56 + 56 + 64), align: 'left' },
          { name: 'HSN/SAC Code', key: 'hsn', width: 41, align: 'center' },
          { name: 'Qty', key: 'qty', width: 21, align: 'center' },
          { name: 'Base Rate', key: 'rate', width: 50, align: 'right' },
          { name: 'Taxable Amount', key: 'taxable', width: 56, align: 'right' },
          { name: 'CGST', key: 'cgst', width: 56, subCols: [{ name: '%', width: 15 }, { name: 'Amt.', width: 41 }] },
          { name: 'SGST', key: 'sgst', width: 56, subCols: [{ name: '%', width: 15 }, { name: 'Amt.', width: 41 }] },
          { name: 'Total Amount', key: 'total', width: 64, align: 'right' },
        ];

    let page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    const { width, height } = page.getSize();
    const toPdfY = (topY: number) => height - topY;

    // Optional Digital Letterhead Overlay (never falls back to sample invoice format PDFs)
    const activeBgTemplate = PdfEngine.resolveActiveLetterheadBackground(invoice, options);
    if (activeBgTemplate) {
      await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
    }

    const drawHeaderAndBoxes = (isContinuation: boolean = false) => {
      const startContentY = topMarginPt;

      // 1. Centered GST-INVOICE Title with Underline
      const titleText = 'GST-INVOICE';
      const titleSize = 14;
      const titleWidth = fontBold.widthOfTextAtSize(titleText, titleSize);
      const titleX = (width - titleWidth) / 2;
      const titleY = startContentY + 2;

      page.drawText(titleText, {
        x: titleX,
        y: toPdfY(titleY),
        size: titleSize,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      page.drawLine({
        start: { x: titleX, y: toPdfY(titleY + 3) },
        end: { x: titleX + titleWidth, y: toPdfY(titleY + 3) },
        thickness: 1.2,
        color: rgb(0, 0, 0),
      });

      if (isContinuation) {
        return startContentY + 24;
      }

      // 2. Structured Header Box Grid (Top row 28 pt, Second row 58 pt)
      const boxStartY = titleY + 16;
      const row1H = 28;
      const row2H = 58;
      const boxTotalH = row1H + row2H;

      const col1W = 185;
      const col2W = 150;

      const divX1 = leftX + col1W;
      const divX2 = leftX + col1W + col2W; // 335 pt from leftX

      // Outer border around the header box
      page.drawLine({ start: { x: leftX, y: toPdfY(boxStartY) }, end: { x: rightX, y: toPdfY(boxStartY) }, thickness: 0.75, color: rgb(0, 0, 0) });
      page.drawLine({ start: { x: leftX, y: toPdfY(boxStartY + boxTotalH) }, end: { x: rightX, y: toPdfY(boxStartY + boxTotalH) }, thickness: 0.75, color: rgb(0, 0, 0) });
      page.drawLine({ start: { x: leftX, y: toPdfY(boxStartY) }, end: { x: leftX, y: toPdfY(boxStartY + boxTotalH) }, thickness: 0.75, color: rgb(0, 0, 0) });
      page.drawLine({ start: { x: rightX, y: toPdfY(boxStartY) }, end: { x: rightX, y: toPdfY(boxStartY + boxTotalH) }, thickness: 0.75, color: rgb(0, 0, 0) });

      // Horizontal line separating row 1 & row 2
      page.drawLine({ start: { x: leftX, y: toPdfY(boxStartY + row1H) }, end: { x: rightX, y: toPdfY(boxStartY + row1H) }, thickness: 0.75, color: rgb(0, 0, 0) });

      // Row 1 vertical dividers
      page.drawLine({ start: { x: divX1, y: toPdfY(boxStartY) }, end: { x: divX1, y: toPdfY(boxStartY + row1H) }, thickness: 0.75, color: rgb(0, 0, 0) });
      page.drawLine({ start: { x: divX2, y: toPdfY(boxStartY) }, end: { x: divX2, y: toPdfY(boxStartY + boxTotalH) }, thickness: 0.75, color: rgb(0, 0, 0) });

      // --- Row 1 Texts (auto-fitted strictly inside column widths) ---
      // Col 1: Invoice No & Date
      this.drawFittedCellText({ page, text: `Invoice No : ${invoice.invoice_number}`, colLeftX: leftX, colRightX: divX1, y: toPdfY(boxStartY + 11), font: fontBold, baseSize: 8.5, minSize: 5.0, align: 'left', padX: 5 });
      this.drawFittedCellText({ page, text: `Date of invoice :${formatInvoiceDate(invoice.invoice_date)}`, colLeftX: leftX, colRightX: divX1, y: toPdfY(boxStartY + 23), font: fontBold, baseSize: 8.5, minSize: 5.0, align: 'left', padX: 5 });

      // Col 2: PO No & PO Date
      const poNum = invoice.purchase_order_number || invoice.reference_number || '';
      this.drawFittedCellText({ page, text: `PO No:${poNum}`, colLeftX: divX1, colRightX: divX2, y: toPdfY(boxStartY + 11), font: fontBold, baseSize: 8.5, minSize: 5.0, align: 'left', padX: 5 });
      const poDateStr = formatPoDate(invoice.purchase_order_date || (invoice as any).po_date);
      this.drawFittedCellText({ page, text: `PO Date: ${poDateStr}`, colLeftX: divX1, colRightX: divX2, y: toPdfY(boxStartY + 23), font: fontBold, baseSize: 8.5, minSize: 5.0, align: 'left', padX: 5 });

      // Col 3: GST Registration No & State
      this.drawFittedCellText({ page, text: `GST Registration No: ${companyGstin}`, colLeftX: divX2, colRightX: rightX, y: toPdfY(boxStartY + 11), font: fontBold, baseSize: 8.5, minSize: 5.0, align: 'left', padX: 5 });
      this.drawFittedCellText({ page, text: `State : ${companyState}, State Code : ${companyStateCode}`, colLeftX: divX2, colRightX: rightX, y: toPdfY(boxStartY + 23), font: fontBold, baseSize: 8.5, minSize: 5.0, align: 'left', padX: 5 });

      // --- Row 2 Texts ---
      // Billed To (Left side, spanning col1 + col2)
      page.drawText('Billed To:', {
        x: leftX + 5,
        y: toPdfY(boxStartY + row1H + 11),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      const custName = invoice.customer_name || 'Customer';
      page.drawText(custName, {
        x: leftX + 5,
        y: toPdfY(boxStartY + row1H + 22),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      let addrY = boxStartY + row1H + 33;
      if (invoice.billing_address) {
        const addrLines = invoice.billing_address
          .split(/[\r\n]+/)
          .map((l) => l.trim())
          .filter(Boolean);
        for (const line of addrLines.slice(0, 3)) {
          page.drawText(line.slice(0, 68), {
            x: leftX + 5,
            y: toPdfY(addrY),
            size: 8,
            font: fontRegular,
            color: rgb(0, 0, 0),
          });
          addrY += 11;
        }
      }

      // Details of Receiver (Right side)
      page.drawText('Details of Receiver :', {
        x: divX2 + 5,
        y: toPdfY(boxStartY + row1H + 11),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      page.drawText(`State : ${receiverState}`, {
        x: divX2 + 5,
        y: toPdfY(boxStartY + row1H + 22),
        size: 8,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
      page.drawText(`State Code : ${receiverStateCode}`, {
        x: divX2 + 5,
        y: toPdfY(boxStartY + row1H + 33),
        size: 8,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
      page.drawText(`GSTIN/Unique ID : ${customerGstin}`, {
        x: divX2 + 5,
        y: toPdfY(boxStartY + row1H + 44),
        size: 8,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });

      return boxStartY + boxTotalH;
    };

    const splitTextToLines = (text: string, maxWidth: number, font: any, size: number): string[] => {
      const words = text.split(/\s+/);
      const lines: string[] = [];
      let currentLine = '';

      for (const w of words) {
        const testLine = currentLine ? `${currentLine} ${w}` : w;
        const testW = font.widthOfTextAtSize(testLine, size);
        if (testW <= maxWidth) {
          currentLine = testLine;
        } else {
          if (currentLine) lines.push(currentLine);
          currentLine = w;
        }
      }
      if (currentLine) lines.push(currentLine);
      return lines;
    };

    const drawTableHeader = (startY: number) => {
      const headerH = 26;

      page.drawLine({ start: { x: leftX, y: toPdfY(startY) }, end: { x: rightX, y: toPdfY(startY) }, thickness: 0.75, color: rgb(0, 0, 0) });
      page.drawLine({ start: { x: leftX, y: toPdfY(startY + headerH) }, end: { x: rightX, y: toPdfY(startY + headerH) }, thickness: 0.75, color: rgb(0, 0, 0) });

      let curX = leftX;
      page.drawLine({ start: { x: leftX, y: toPdfY(startY) }, end: { x: leftX, y: toPdfY(startY + headerH) }, thickness: 0.75, color: rgb(0, 0, 0) });

      for (const c of cols) {
        if ((c as any).subCols) {
          const tierH = 13;
          const topLabel = c.name;
          const topW = fontBold.widthOfTextAtSize(topLabel, 8);
          page.drawText(topLabel, {
            x: curX + (c.width - topW) / 2,
            y: toPdfY(startY + 9.5),
            size: 8,
            font: fontBold,
            color: rgb(0, 0, 0),
          });
          page.drawLine({ start: { x: curX, y: toPdfY(startY + tierH) }, end: { x: curX + c.width, y: toPdfY(startY + tierH) }, thickness: 0.75, color: rgb(0, 0, 0) });

          let subX = curX;
          for (let sIdx = 0; sIdx < (c as any).subCols.length; sIdx++) {
            const sc = (c as any).subCols[sIdx];
            const scW = fontBold.widthOfTextAtSize(sc.name, 7.5);
            page.drawText(sc.name, {
              x: subX + (sc.width - scW) / 2,
              y: toPdfY(startY + tierH + 9.5),
              size: 7.5,
              font: fontBold,
              color: rgb(0, 0, 0),
            });
            subX += sc.width;
            if (sIdx < (c as any).subCols.length - 1) {
              page.drawLine({ start: { x: subX, y: toPdfY(startY + tierH) }, end: { x: subX, y: toPdfY(startY + headerH) }, thickness: 0.75, color: rgb(0, 0, 0) });
            }
          }
        } else {
          let lines = [c.name];
          if (c.name === 'S No') lines = ['S', 'No'];
          else if (c.name === 'HSN/SAC Code') lines = ['HSN/SAC', 'Code'];
          else if (c.name === 'Base Rate') lines = ['Base', 'Rate'];
          else if (c.name === 'Taxable Amount') lines = ['Taxable', 'Amount'];
          else if (c.name === 'Total Amount') lines = ['Total', 'Amount'];

          if (lines.length === 2) {
            const w1 = fontBold.widthOfTextAtSize(lines[0], 7.5);
            const w2 = fontBold.widthOfTextAtSize(lines[1], 7.5);
            page.drawText(lines[0], {
              x: curX + (c.width - w1) / 2,
              y: toPdfY(startY + 10),
              size: 7.5,
              font: fontBold,
              color: rgb(0, 0, 0),
            });
            page.drawText(lines[1], {
              x: curX + (c.width - w2) / 2,
              y: toPdfY(startY + 20),
              size: 7.5,
              font: fontBold,
              color: rgb(0, 0, 0),
            });
          } else {
            const w = fontBold.widthOfTextAtSize(lines[0], 8);
            page.drawText(lines[0], {
              x: c.align === 'left' ? curX + 5 : curX + (c.width - w) / 2,
              y: toPdfY(startY + 16),
              size: 8,
              font: fontBold,
              color: rgb(0, 0, 0),
            });
          }
        }

        curX += c.width;
        page.drawLine({ start: { x: curX, y: toPdfY(startY) }, end: { x: curX, y: toPdfY(startY + headerH) }, thickness: 0.75, color: rgb(0, 0, 0) });
      }

      return startY + headerH;
    };

    const colDividers = this.computeColDividers(leftX, cols);

    const midDividerX = isInterState ? colDividers[5] : colDividers[6];

    let currentY = drawHeaderAndBoxes(false);
    currentY = drawTableHeader(currentY);
    let tableBodyStartY = currentY;

    const descW = cols.find((c) => c.key === 'desc')?.width || 170;
    const itemCount = invoice.items.length;
    const singlePageFooterReserve = 154;
    const multiPageBreakReserve = 14;
    const page1AvailableBodyH =
      itemCount <= 10
        ? height - bottomMarginPt - singlePageFooterReserve - tableBodyStartY
        : height - bottomMarginPt - multiPageBreakReserve - tableBodyStartY;

    const { preset: rowPreset, rows: precomputedRows } = PdfEngine.selectAdaptiveRowPreset({
      items: invoice.items,
      maxWidth: descW - 10,
      availablePage1Height: page1AvailableBodyH,
      fontBold,
      fontRegular,
    });

    let totalQty = new Decimal(0);
    let totalTaxable = new Decimal(0);
    let totalTaxAmt = new Decimal(0);
    let totalLineAmt = new Decimal(0);
    let pageNumber = 1;
    let itemsOnPage = 0;

    for (let i = 0; i < invoice.items.length; i++) {
      const it = invoice.items[i];
      const { wrappedLines, rowHeight } = precomputedRows[i];

      const maxBottomYForItems = height - bottomMarginPt - multiPageBreakReserve;
      const overflowsCurrentPage =
        (itemCount > 10 && itemsOnPage >= 10) ||
        (currentY + rowHeight > maxBottomYForItems && itemsOnPage > 0);

      if (overflowsCurrentPage) {
        const boxBottomY = Math.max(currentY, maxBottomYForItems);
        for (const divX of colDividers) {
          page.drawLine({ start: { x: divX, y: toPdfY(tableBodyStartY) }, end: { x: divX, y: toPdfY(boxBottomY) }, thickness: 0.75, color: rgb(0, 0, 0) });
        }
        page.drawLine({ start: { x: leftX, y: toPdfY(boxBottomY) }, end: { x: rightX, y: toPdfY(boxBottomY) }, thickness: 0.75, color: rgb(0, 0, 0) });
        this.drawContinuedNotice({
          page,
          rightX,
          y: toPdfY(boxBottomY + 11),
          font: fontBold,
          label: 'GST-INVOICE (Continued)',
          size: 7.5,
        });

        page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
        if (activeBgTemplate) {
          await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
        }
        currentY = drawHeaderAndBoxes(true);
        currentY = drawTableHeader(currentY);
        tableBodyStartY = currentY;
        pageNumber++;
        itemsOnPage = 0;
      }

      const rowTopY = currentY;
      const textBaseY = rowTopY + rowPreset.textBaseOffset;

      // Col 0: S No
      this.drawFittedCellText({ page, text: String(i + 1), colLeftX: colDividers[0], colRightX: colDividers[1], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'center', padX: 2 });

      // Col 1: Description lines (bold item_name above, regular warranty/spec description below)
      let curLineY = textBaseY;
      for (const wl of wrappedLines) {
        page.drawText(wl.text, {
          x: colDividers[1] + 5,
          y: toPdfY(curLineY),
          size: wl.size,
          font: wl.isTitle ? fontBold : fontRegular,
          color: wl.isTitle ? rgb(0, 0, 0) : rgb(0.25, 0.25, 0.25),
        });
        curLineY += wl.isTitle ? rowPreset.titleAdv : rowPreset.descAdv;
      }

      // Col 2: HSN/SAC
      this.drawFittedCellText({ page, text: String(it.hsn_or_sac || ''), colLeftX: colDividers[2], colRightX: colDividers[3], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'center', padX: 2 });

      // Col 3: Qty
      this.drawFittedCellText({ page, text: String(it.quantity || '1'), colLeftX: colDividers[3], colRightX: colDividers[4], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'center', padX: 2 });
      totalQty = totalQty.add(new Decimal(it.quantity || 0));

      // Col 4: Base Rate
      this.drawFittedCellText({ page, text: formatAmt(it.rate), colLeftX: colDividers[4], colRightX: colDividers[5], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'right', padX: 4 });

      // Col 5: Taxable Amount
      const taxVal = it.taxable_value || (new Decimal(it.quantity || 1).mul(new Decimal(it.rate || 0)).toFixed(2));
      this.drawFittedCellText({ page, text: formatAmt(taxVal), colLeftX: colDividers[5], colRightX: colDividers[6], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'right', padX: 4 });
      totalTaxable = totalTaxable.add(new Decimal(taxVal || 0));

      if (isInterState) {
        // Col 6: IGST %
        const igstRateText = String(Math.round(Number(it.gst_rate || it.igst_rate || 18)));
        this.drawFittedCellText({ page, text: igstRateText, colLeftX: colDividers[6], colRightX: colDividers[7], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'center', padX: 2 });

        // Col 7: IGST Amt
        const igstAmt = it.igst_amount || it.total_tax || (new Decimal(taxVal).mul(new Decimal(it.gst_rate || 18).div(100)).toFixed(2));
        this.drawFittedCellText({ page, text: formatAmt(igstAmt), colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'right', padX: 4 });
        totalTaxAmt = totalTaxAmt.add(new Decimal(igstAmt || 0));

        // Col 8: Total Amount
        const lineTotal = it.line_total || (new Decimal(taxVal).add(new Decimal(igstAmt)).toFixed(2));
        this.drawFittedCellText({ page, text: formatAmt(lineTotal), colLeftX: colDividers[8], colRightX: rightX, y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'right', padX: 4 });
        totalLineAmt = totalLineAmt.add(new Decimal(lineTotal || 0));
      } else {
        // Intra-state (CGST + SGST)
        const halfGst = (Number(it.gst_rate || 18) / 2).toFixed(1).replace(/\.0$/, '');
        const cgstAmt = it.cgst_amount || (new Decimal(taxVal).mul(new Decimal(halfGst).div(100)).toFixed(2));
        const sgstAmt = it.sgst_amount || cgstAmt;

        // CGST %
        this.drawFittedCellText({ page, text: halfGst, colLeftX: colDividers[6], colRightX: colDividers[7], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.subCellFontSize, align: 'center', padX: 2 });
        // CGST Amt
        this.drawFittedCellText({ page, text: formatAmt(cgstAmt), colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.subCellFontSize, align: 'right', padX: 3 });

        // SGST %
        this.drawFittedCellText({ page, text: halfGst, colLeftX: colDividers[8], colRightX: colDividers[9], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.subCellFontSize, align: 'center', padX: 2 });
        // SGST Amt
        this.drawFittedCellText({ page, text: formatAmt(sgstAmt), colLeftX: colDividers[9], colRightX: colDividers[10], y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.subCellFontSize, align: 'right', padX: 3 });
        totalTaxAmt = totalTaxAmt.add(new Decimal(cgstAmt).add(new Decimal(sgstAmt)));

        // Total Amount
        const lineTotal = it.line_total || (new Decimal(taxVal).add(new Decimal(cgstAmt)).add(new Decimal(sgstAmt)).toFixed(2));
        this.drawFittedCellText({ page, text: formatAmt(lineTotal), colLeftX: colDividers[10], colRightX: rightX, y: toPdfY(textBaseY), font: fontBold, baseSize: rowPreset.cellFontSize, align: 'right', padX: 4 });
        totalLineAmt = totalLineAmt.add(new Decimal(lineTotal || 0));
      }

      currentY += rowHeight;
      itemsOnPage++;
    }

    // Ensure enough room on the last page for Subtotal + Summary + BottomBox before drawing footer
    if (currentY + singlePageFooterReserve > height - bottomMarginPt) {
      const boxBottomY = Math.max(currentY, height - bottomMarginPt - multiPageBreakReserve);
      for (const divX of colDividers) {
        page.drawLine({ start: { x: divX, y: toPdfY(tableBodyStartY) }, end: { x: divX, y: toPdfY(boxBottomY) }, thickness: 0.75, color: rgb(0, 0, 0) });
      }
      page.drawLine({ start: { x: leftX, y: toPdfY(boxBottomY) }, end: { x: rightX, y: toPdfY(boxBottomY) }, thickness: 0.75, color: rgb(0, 0, 0) });
      this.drawContinuedNotice({
        page,
        rightX,
        y: toPdfY(boxBottomY + 11),
        font: fontBold,
        label: 'GST-INVOICE (Continued)',
        size: 7.5,
      });

      page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
      if (activeBgTemplate) {
        await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
      }
      currentY = drawHeaderAndBoxes(true);
      currentY = drawTableHeader(currentY);
      tableBodyStartY = currentY;
      pageNumber++;
    }

    // End table immediately after the last item row — never stretch empty space to the bottom of the page.
    // Leave a compact minimum pad only when there are zero items.
    if ((invoice.items || []).length === 0) {
      currentY = Math.max(currentY, tableBodyStartY + 24);
    }

    // Draw all vertical column divider lines running through the table body
    for (const divX of colDividers) {
      page.drawLine({ start: { x: divX, y: toPdfY(tableBodyStartY) }, end: { x: divX, y: toPdfY(currentY) }, thickness: 0.75, color: rgb(0, 0, 0) });
    }

    // Horizontal line closing item rows / opening subtotal row
    page.drawLine({ start: { x: leftX, y: toPdfY(currentY) }, end: { x: rightX, y: toPdfY(currentY) }, thickness: 0.75, color: rgb(0, 0, 0) });

    // --- Subtotal Row (height 18 pt) ---
    const subtotalH = 18;
    const subtotalY = currentY;

    // Draw vertical dividers for subtotal row
    for (const divX of colDividers) {
      page.drawLine({ start: { x: divX, y: toPdfY(subtotalY) }, end: { x: divX, y: toPdfY(subtotalY + subtotalH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    }

    // Qty total
    this.drawFittedCellText({ page, text: totalQty.toString(), colLeftX: colDividers[3], colRightX: colDividers[4], y: toPdfY(subtotalY + 12), font: fontBold, baseSize: 8, align: 'center', padX: 2 });

    // Taxable total
    this.drawFittedCellText({ page, text: formatAmt(totalTaxable.toFixed(2)), colLeftX: colDividers[5], colRightX: colDividers[6], y: toPdfY(subtotalY + 12), font: fontBold, baseSize: 8, align: 'right', padX: 4 });

    if (isInterState) {
      // IGST total
      this.drawFittedCellText({ page, text: formatAmt(totalTaxAmt.toFixed(2)), colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(subtotalY + 12), font: fontBold, baseSize: 8, align: 'right', padX: 4 });

      // Total Amount total before round-off
      this.drawFittedCellText({ page, text: formatAmt(totalLineAmt.toFixed(2)), colLeftX: colDividers[8], colRightX: rightX, y: toPdfY(subtotalY + 12), font: fontBold, baseSize: 8, align: 'right', padX: 4 });
    } else {
      // Intra-state CGST & SGST totals
      const halfTax = totalTaxAmt.div(2).toFixed(2);
      const halfTaxText = formatAmt(halfTax);
      this.drawFittedCellText({ page, text: halfTaxText, colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(subtotalY + 12), font: fontBold, baseSize: 7.5, align: 'right', padX: 3 });
      this.drawFittedCellText({ page, text: halfTaxText, colLeftX: colDividers[9], colRightX: colDividers[10], y: toPdfY(subtotalY + 12), font: fontBold, baseSize: 7.5, align: 'right', padX: 3 });

      this.drawFittedCellText({ page, text: formatAmt(totalLineAmt.toFixed(2)), colLeftX: colDividers[10], colRightX: rightX, y: toPdfY(subtotalY + 12), font: fontBold, baseSize: 8, align: 'right', padX: 4 });
    }

    // Horizontal line closing subtotal row
    page.drawLine({ start: { x: leftX, y: toPdfY(subtotalY + subtotalH) }, end: { x: rightX, y: toPdfY(subtotalY + subtotalH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    currentY = subtotalY + subtotalH;

    // --- Summary Rows (height 36 pt = two 18 pt rows) ---
    const summaryH = 36;
    const summaryStartY = currentY;

    // Outer & inner borders of summary box
    page.drawLine({ start: { x: leftX, y: toPdfY(summaryStartY) }, end: { x: leftX, y: toPdfY(summaryStartY + summaryH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: rightX, y: toPdfY(summaryStartY) }, end: { x: rightX, y: toPdfY(summaryStartY + summaryH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: midDividerX, y: toPdfY(summaryStartY) }, end: { x: midDividerX, y: toPdfY(summaryStartY + summaryH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: leftX, y: toPdfY(summaryStartY + summaryH) }, end: { x: rightX, y: toPdfY(summaryStartY + summaryH) }, thickness: 0.75, color: rgb(0, 0, 0) });

    // Vertical line between summary labels (Round Off/Grand Total) and values (aligns with Total Amount column left line)
    const summaryValDividerX = colDividers[colDividers.length - 2];
    page.drawLine({ start: { x: summaryValDividerX, y: toPdfY(summaryStartY) }, end: { x: summaryValDividerX, y: toPdfY(summaryStartY + summaryH) }, thickness: 0.75, color: rgb(0, 0, 0) });

    // Horizontal line between round-off and grand total on right side only
    page.drawLine({ start: { x: midDividerX, y: toPdfY(summaryStartY + 18) }, end: { x: rightX, y: toPdfY(summaryStartY + 18) }, thickness: 0.75, color: rgb(0, 0, 0) });

    // Left Cell: Total Amount (In words)
    const wordsPrefix = 'Total Amount (In words) ';
    const wordsValue = invoice.amount_in_words || '';
    const prefixW = fontBold.widthOfTextAtSize(wordsPrefix, 8.5);
    page.drawText(wordsPrefix, {
      x: leftX + 5,
      y: toPdfY(summaryStartY + 16),
      size: 8.5,
      font: fontBold,
      color: rgb(0, 0, 0),
    });
    // Wrapped words if needed
    const wordsLines = splitTextToLines(wordsValue, (midDividerX - leftX) - prefixW - 12, fontBold, 8.5);
    if (wordsLines.length > 0) {
      page.drawText(wordsLines[0], {
        x: leftX + 5 + prefixW,
        y: toPdfY(summaryStartY + 16),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      if (wordsLines.length > 1) {
        page.drawText(wordsLines.slice(1).join(' '), {
          x: leftX + 5,
          y: toPdfY(summaryStartY + 28),
          size: 8.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });
      }
    }

    // Right Cell Row 1: Round Off label and value
    const roLabel = 'Round Off';
    const roLabelW = fontBold.widthOfTextAtSize(roLabel, 8.5);
    page.drawText(roLabel, {
      x: midDividerX + (summaryValDividerX - midDividerX - roLabelW) / 2,
      y: toPdfY(summaryStartY + 12.5),
      size: 8.5,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    const roundOffVal = Number(invoice.round_off || 0);
    const roundOffStr = roundOffVal === 0 ? '0.00' : (roundOffVal > 0 ? `+${roundOffVal.toFixed(2)}` : roundOffVal.toFixed(2));
    this.drawFittedCellText({
      page,
      text: roundOffStr,
      colLeftX: summaryValDividerX,
      colRightX: rightX,
      y: toPdfY(summaryStartY + 12.5),
      font: fontBold,
      baseSize: 8.5,
      align: 'right',
      padX: 4,
    });

    // Right Cell Row 2: Grand Total label and value
    const gtLabel = 'Grand Total';
    const gtLabelW = fontBold.widthOfTextAtSize(gtLabel, 9.5);
    page.drawText(gtLabel, {
      x: midDividerX + (summaryValDividerX - midDividerX - gtLabelW) / 2,
      y: toPdfY(summaryStartY + 30),
      size: 9.5,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    this.drawFittedCellText({
      page,
      text: formatAmt(invoice.grand_total),
      colLeftX: summaryValDividerX,
      colRightX: rightX,
      y: toPdfY(summaryStartY + 30),
      font: fontBold,
      baseSize: 9.5,
      align: 'right',
      padX: 4,
    });

    currentY = summaryStartY + summaryH;

    // --- Bottom Box (Terms & Conditions + Bank Details) (height: 94 pt) ---
    const bottomBoxH = 94;
    const bottomBoxStartY = currentY;

    // Outer & inner borders of bottom box
    page.drawLine({ start: { x: leftX, y: toPdfY(bottomBoxStartY) }, end: { x: rightX, y: toPdfY(bottomBoxStartY) }, thickness: 0.75, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: leftX, y: toPdfY(bottomBoxStartY + bottomBoxH) }, end: { x: rightX, y: toPdfY(bottomBoxStartY + bottomBoxH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: leftX, y: toPdfY(bottomBoxStartY) }, end: { x: leftX, y: toPdfY(bottomBoxStartY + bottomBoxH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: rightX, y: toPdfY(bottomBoxStartY) }, end: { x: rightX, y: toPdfY(bottomBoxStartY + bottomBoxH) }, thickness: 0.75, color: rgb(0, 0, 0) });
    page.drawLine({ start: { x: midDividerX, y: toPdfY(bottomBoxStartY) }, end: { x: midDividerX, y: toPdfY(bottomBoxStartY + bottomBoxH) }, thickness: 0.75, color: rgb(0, 0, 0) });

    // Left Column: Terms & Conditions (exact 6 points + thank you line)
    const defaultTerms = [
      '1. Goods once sold will not be taken back.',
      '2. Provider as per OEM Terms & Conditions.',
      '3. Standard warranty 11 months from the date of invoice.',
      '4. Warranty provided by Manufacturer\'s Authorized Service.',
      '5. Payments should be sent through A/C payee only.',
      '6. Payments should be made within 14 days otherwise interest will be charged @24% P.A.',
      'Thanking you and assuring of our best services and attention at all times.',
    ];

    const rawTerms =
      (invoice.terms_conditions && invoice.terms_conditions.trim()) ||
      ((invoice as any).terms_and_conditions && (invoice as any).terms_and_conditions.trim()) ||
      (options.company?.default_invoice_terms && options.company.default_invoice_terms.trim());

    const rawTermsList = rawTerms
      ? rawTerms.split(/[\r\n]+/).map((l: string) => l.trim()).filter(Boolean)
      : defaultTerms;

    const termMaxW = midDividerX - leftX - 10;
    const termsToRender: string[] = [];
    for (const rLine of rawTermsList) {
      termsToRender.push(...splitTextToLines(rLine, termMaxW, fontRegular, 7.5));
    }

    const totalLines = termsToRender.length;
    const termFontSize = totalLines > 7 ? 6.5 : 7.5;
    const lineSpacing = totalLines > 7 ? Math.min(12, Math.max(8.5, Math.floor((bottomBoxH - 12) / totalLines))) : 12;

    let termLineY = bottomBoxStartY + 10;
    for (const tLine of termsToRender) {
      if (termLineY > bottomBoxStartY + bottomBoxH - 6) break;
      page.drawText(tLine, {
        x: leftX + 5,
        y: toPdfY(termLineY),
        size: termFontSize,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
      termLineY += lineSpacing;
    }

    // Right Column: Bank Details
    const {
      bankName: bName,
      bankBranch: bBranch,
      bankAccNo: bAcc,
      bankIfsc: bIfsc,
    } = resolveDocumentBankDetails(invoice, options.company, options.branch);

    const bankRows = [
      { label: 'Bank Name', val: bName },
      { label: 'Branch', val: bBranch },
      { label: 'Account No', val: bAcc },
      { label: 'RTGS/NEFT/ IFSC', val: bIfsc },
    ];

    let bankLineY = bottomBoxStartY + 14;
    for (const bRow of bankRows) {
      this.drawFittedCellText({
        page,
        text: `${bRow.label} : ${bRow.val}`,
        colLeftX: midDividerX,
        colRightX: rightX,
        y: toPdfY(bankLineY),
        font: fontBold,
        baseSize: 8,
        minSize: 5,
        align: 'left',
        padX: 5,
      });
      bankLineY += 16;
    }

    currentY = bottomBoxStartY + bottomBoxH;

    // --- Sign-Off Block (bottom right) ---
    const signY = currentY + 16;
    const forCompanyText = this.formatSignOffCompanyLine(
      invoice.sign_off_company,
      options.company,
      activeBgTemplate || null
    );
    await this.drawYoursTrulySignOff({
      pdfDoc,
      page,
      fontRegular,
      fontBold,
      toPdfY,
      signY,
      minLeftX: leftX + 150,
      rightAlignX: rightX - 5,
      forCompanyText,
      yoursSize: 8.5,
      companySize: 9.5,
      gapY: 28,
      stampTemplate: options.stampTemplate,
      stampOffsetY: 16,
    });

    return await pdfDoc.save();
  }

  /**
   * Generates a vector-accurate PDF matching the Varun Shree Infotech PVT LTD GST invoice templates.
   * Supports both:
   * 1. Varun Shree Infotech Normal GST Template (Intra-state with CGST & SGST columns)
   * 2. Varun Sree Infotech IGST Invoice Template (Inter-state with IGST columns)
   * - 612x792 pt Letter format with precision vector borders
   * - Header: Original/Duplicate/Triplicate copy box and centered bold underlined GST-INVOICE title
   * - 4-Column Metadata Box: Invoice No/Date, PO No/Date, DC No/Date, GSTIN/PAN
   * - Details of Receiver (Billed to) Box: Customer details, Place of supply/State/GSTIN, Agent/Code
   * - Line Items Table with extended grid lines running through body to subtotal row
   * - Subtotal row with Taxable, Tax, and Total Amount totals
   * - Summary Box: Invoice value (in words), Round Off, Grand Total
   * - Bottom 3-Column Box: Terms & Conditions, CIN & TAN numbers, Bank Details & Authorised Signatory
   */
  static async generateVarunShreeInvoicePdf(
    invoice: Invoice,
    options: PdfGenerationOptions,
    forceNormalGst?: boolean
  ): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    let fontRegular: any;
    let fontBold: any;
    let fontItalic: any;

    let fontkitLoaded = false;
    try {
      const fontkit = require('@pdf-lib/fontkit');
      pdfDoc.registerFontkit(fontkit);
      fontkitLoaded = true;
    } catch {}

    const fontPaths = getLocalFontPaths();
    if (fontkitLoaded && fontPaths.regular && fontPaths.bold) {
      try {
        const regBytes = fs.readFileSync(fontPaths.regular);
        const boldBytes = fs.readFileSync(fontPaths.bold);
        fontRegular = await pdfDoc.embedFont(regBytes);
        fontBold = await pdfDoc.embedFont(boldBytes);
        fontItalic = fontRegular;
      } catch {
        fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
        fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
        fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
      }
    } else {
      fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
      fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
      fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);
    }

    const activeBgTemplate = PdfEngine.resolveActiveLetterheadBackground(invoice, options);
    const hasBgOverlay = Boolean(activeBgTemplate?.file_path && fs.existsSync(activeBgTemplate.file_path));

    const MM_TO_PT = 2.83464567;
    const pageWidthPt = 612;
    const pageHeightPt = hasBgOverlay ? 841.89 : 792;
    const rawTopMarginMm = invoice.top_margin_mm !== undefined ? Number(invoice.top_margin_mm) : 40.0;
    const rawBottomMarginMm = invoice.bottom_margin_mm !== undefined ? Number(invoice.bottom_margin_mm) : 40.0;
    const effectiveTopMm = hasBgOverlay ? Math.max(Math.min(rawTopMarginMm, 42.0), 38.0) : rawTopMarginMm;
    const effectiveBottomMm = hasBgOverlay ? Math.max(rawBottomMarginMm, 54.0) : rawBottomMarginMm;
    const targetTopPt = effectiveTopMm * MM_TO_PT;
    const targetBottomPt = pageHeightPt - effectiveBottomMm * MM_TO_PT;
    const baseFormTopY = 66.1;
    const baseFormBottomY = 715.06;
    const yScale = hasBgOverlay
      ? Math.min(0.98, Math.max(0.70, (targetBottomPt - targetTopPt) / (baseFormBottomY - baseFormTopY)))
      : 1;
    const yOffset = hasBgOverlay ? targetTopPt - baseFormTopY * yScale : 0;

    const companyName = resolveSignOffCompanyName(
      invoice.sign_off_company,
      options.company,
      hasBgOverlay ? activeBgTemplate : null
    );
    const companyGstin = (options.company?.gstin || options.branch?.gstin || '').trim();
    const companyPan = (options.company?.pan || (companyGstin.length >= 12 ? companyGstin.substring(2, 12) : '')).trim();
    const companyCin = ((options.company as any)?.cin || '').trim();
    const companyTan = ((options.company as any)?.tan || '').trim();

    const { bankName, bankBranch, bankAccNo, bankIfsc } = resolveDocumentBankDetails(
      invoice,
      options.company,
      options.branch
    );

    const customerGstin = (invoice.customer_gstin || '').trim();
    const gstinStateCode = customerGstin.length >= 2 ? customerGstin.substring(0, 2) : '';

    const templateId = options.template?.id || invoice.letterhead_template_id || '';
    const templateName = (options.template?.name || '').toLowerCase();
    const isNormalGstTemplate =
      forceNormalGst === true ||
      templateId === 'builtin-varun-shree-invoice-normal-gst' ||
      ((templateName.includes('varun shree') || templateName.includes('varun sree')) && templateName.includes('normal gst'));

    const isIgstTemplate =
      templateId === 'builtin-varun-shree-igst-invoice' ||
      ((templateName.includes('varun shree') || templateName.includes('varun sree')) && templateName.includes('igst'));

    const resolvedSupCode = resolveSupplierStateCode(options.company, options.branch, '');
    const resolvedRecCode = resolvePlaceOfSupplyStateCode({
      placeOfSupplyCode: invoice.place_of_supply_code,
      placeOfSupplyState: invoice.place_of_supply_state || (invoice as any).customer_state,
      customerStateCode: (invoice as any).customer_state_code,
      customerState: (invoice as any).customer_state,
      customerGstin: invoice.customer_gstin,
      fallbackStateCode: '',
    });

    const isInterState =
      resolvedSupCode && resolvedRecCode
        ? isInterStateSupply(
            resolvedSupCode,
            resolvedRecCode,
            options.company?.state || options.branch?.state,
            invoice.place_of_supply_state || (invoice as any).customer_state
          )
        : isNormalGstTemplate
        ? false
        : isIgstTemplate
        ? true
        : Boolean(
            invoice.is_inter_state ||
            Number(invoice.total_igst || 0) > 0 ||
            (companyGstin.length >= 2 && customerGstin.length >= 2 && companyGstin.substring(0, 2) !== customerGstin.substring(0, 2))
          );

    const receiverState = (
      invoice.place_of_supply_state ||
      (invoice as any).customer_state ||
      (isInterState ? 'Andhra Pradesh' : 'Telangana')
    ).trim();

    const receiverPlaceOfSupply = (
      (invoice as any).place_of_supply ||
      invoice.place_of_supply_state ||
      (isInterState ? 'Ananthapuramu' : 'Telangana')
    ).trim();

    const receiverStateCode = (
      invoice.place_of_supply_code ||
      (invoice as any).customer_state_code ||
      gstinStateCode ||
      (isInterState ? '37' : '36')
    ).trim();

    const agentName = (invoice.agent_name || (invoice as any).agent || '').trim();

    const formatDdmmyyyy = (d?: string) => {
      if (!d) return '';
      const clean = d.split('T')[0];
      const parts = clean.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        return `${parts[2]}-${parts[1]}-${parts[0]}`;
      }
      return clean;
    };

    const splitTextToLines = (text: string, maxWidth: number, font: any, size: number): string[] => {
      if (!text) return [];
      const words = text.split(/\s+/);
      const lines: string[] = [];
      let currentLine = '';

      for (const w of words) {
        const testLine = currentLine ? `${currentLine} ${w}` : w;
        const testW = font.widthOfTextAtSize(testLine, size);
        if (testW <= maxWidth) {
          currentLine = testLine;
        } else {
          if (currentLine) lines.push(currentLine);
          currentLine = w;
        }
      }
      if (currentLine) lines.push(currentLine);
      return lines;
    };

    let page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    const { width, height } = page.getSize();
    const toPdfY = (topY: number) => height - (topY * yScale + yOffset);

    // Optional Digital Letterhead Overlay
    if (hasBgOverlay && activeBgTemplate) {
      await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
    }

    // Geometry based on exact coordinates from official VSIT sample PDFs
    const outerLeft = 11.88;
    const outerRight = 601.32;
    const outerTopY = 80.9;
    const outerBottomY = 715.06;

    const formatAmt = (val: any) => PdfEngine.formatAmt(val);
    const leftX = 13.8;
    const rightX = 598.8;
    const tableWidth = rightX - leftX; // 585 pt

    // Dividers adapt based on whether document is Inter-State (IGST) or Intra-State (Normal GST with CGST+SGST)
    const metaDividers = isInterState ? [245.0, 344.35, 452.38] : [204.89, 314.33, 453.70];
    const receiverDividers = isInterState ? [281.81, 452.38] : [314.33, 453.70];
    const bottomDividers = isInterState ? [281.81, 389.11] : [204.89, 376.39];

    // Keep the goods-description column the same width in IGST and CGST/SGST formats.
    // The normal-GST format has two extra tax columns, so its numeric columns are
    // compacted while retaining enough room for values (which are fitted to cells).
    const colDividers = isInterState
      ? [13.8, 30.6, 268.81, 310.35, 331.35, 389.11, 452.38, 471.10, 532.30, 598.80]
      : [13.8, 31.0, 268.81, 302.81, 322.81, 368.81, 421.81, 436.81, 483.81, 498.81, 545.81, 598.80];

    const drawHeaderAndMetadata = (isContinuation: boolean = false): number => {
      // 1. Top copy indicator box (Original / Duplicate / Triplicate)
      if (!isContinuation) {
        const copyBoxX = 471.58;
        const copyBoxTopY = 66.1;
        const copyBoxW = rightX - copyBoxX;
        const copyBoxH = 14.78;

        page.drawRectangle({
          x: copyBoxX,
          y: toPdfY(copyBoxTopY + copyBoxH),
          width: copyBoxW,
          height: copyBoxH * yScale,
          borderColor: rgb(0, 0, 0),
          borderWidth: 0.75,
        });
        const copyText = 'Original/Duplicate/Triplicate';
        const copyW = fontRegular.widthOfTextAtSize(copyText, 8);
        page.drawText(copyText, {
          x: copyBoxX + (copyBoxW - copyW) / 2,
          y: toPdfY(copyBoxTopY + 10.5),
          size: 8,
          font: fontRegular,
          color: rgb(0, 0, 0),
        });
      }

      // 2. GST-INVOICE Title Box
      const titleBoxTopY = 80.9;
      const titleBoxH = 29.76;
      page.drawRectangle({
        x: leftX,
        y: toPdfY(titleBoxTopY + titleBoxH),
        width: tableWidth,
        height: titleBoxH * yScale,
        borderColor: rgb(0, 0, 0),
        borderWidth: 0.75,
      });

      const titleText = 'GST-INVOICE';
      const titleSize = 13.5;
      const titleW = fontBold.widthOfTextAtSize(titleText, titleSize);
      const titleX = leftX + (tableWidth - titleW) / 2;
      const titleY = titleBoxTopY + 19;

      page.drawText(titleText, {
        x: titleX,
        y: toPdfY(titleY),
        size: titleSize,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      // Underline directly beneath GST-INVOICE
      page.drawLine({
        start: { x: titleX, y: toPdfY(titleY + 3) },
        end: { x: titleX + titleW, y: toPdfY(titleY + 3) },
        thickness: 1.2,
        color: rgb(0, 0, 0),
      });

      if (isContinuation) {
        return titleBoxTopY + titleBoxH;
      }

      // 3. 4-Column Metadata Box (Height = 29.76 pt, 2 rows of 14.88 pt)
      const metaTopY = titleBoxTopY + titleBoxH; // 110.66
      const metaRowH = 14.88;
      const metaBoxH = metaRowH * 2; // 29.76

      page.drawRectangle({
        x: leftX,
        y: toPdfY(metaTopY + metaBoxH),
        width: tableWidth,
        height: metaBoxH * yScale,
        borderColor: rgb(0, 0, 0),
        borderWidth: 0.75,
      });

      // Horizontal line separating Row 1 and Row 2
      page.drawLine({
        start: { x: leftX, y: toPdfY(metaTopY + metaRowH) },
        end: { x: rightX, y: toPdfY(metaTopY + metaRowH) },
        thickness: 0.75,
        color: rgb(0, 0, 0),
      });

      // Vertical dividers in metadata box
      for (const divX of metaDividers) {
        page.drawLine({
          start: { x: divX, y: toPdfY(metaTopY) },
          end: { x: divX, y: toPdfY(metaTopY + metaBoxH) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });
      }

      // Row 1 Texts (auto-fitted to column widths)
      const row1BaselineY = metaTopY + 10.5;
      this.drawFittedCellText({
        page,
        text: `Invoice No : ${invoice.invoice_number || ''}`,
        colLeftX: leftX,
        colRightX: metaDividers[0],
        y: toPdfY(row1BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      const poNumberStr = invoice.purchase_order_number || invoice.po_number || '';
      this.drawFittedCellText({
        page,
        text: `PO No: ${poNumberStr}`,
        colLeftX: metaDividers[0],
        colRightX: metaDividers[1],
        y: toPdfY(row1BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      const dcNumberStr = invoice.delivery_challan_number || invoice.dc_number || invoice.reference_number || '';
      this.drawFittedCellText({
        page,
        text: `DC No: ${dcNumberStr}`,
        colLeftX: metaDividers[1],
        colRightX: metaDividers[2],
        y: toPdfY(row1BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      this.drawFittedCellText({
        page,
        text: `GST IN: ${companyGstin}`,
        colLeftX: metaDividers[2],
        colRightX: rightX,
        y: toPdfY(row1BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      // Row 2 Texts (auto-fitted to column widths)
      const row2BaselineY = metaTopY + metaRowH + 10.5;
      this.drawFittedCellText({
        page,
        text: `Date of invoice : ${formatDdmmyyyy(invoice.invoice_date)}`,
        colLeftX: leftX,
        colRightX: metaDividers[0],
        y: toPdfY(row2BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      const poDateStr = formatDdmmyyyy(invoice.purchase_order_date || invoice.po_date);
      this.drawFittedCellText({
        page,
        text: `PO Date: ${poDateStr}`,
        colLeftX: metaDividers[0],
        colRightX: metaDividers[1],
        y: toPdfY(row2BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      const dcDateStr = formatDdmmyyyy(invoice.delivery_challan_date || invoice.dc_date);
      this.drawFittedCellText({
        page,
        text: `DC Date: ${dcDateStr}`,
        colLeftX: metaDividers[1],
        colRightX: metaDividers[2],
        y: toPdfY(row2BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      this.drawFittedCellText({
        page,
        text: `PAN :  ${companyPan}`,
        colLeftX: metaDividers[2],
        colRightX: rightX,
        y: toPdfY(row2BaselineY),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      // 4. Details of Receiver (Billed to) Box (Total Height = 60 pt)
      const receiverTopY = metaTopY + metaBoxH; // 140.42
      const receiverBannerH = 14.88;
      const receiverContentH = 45.12;
      const receiverTotalH = receiverBannerH + receiverContentH; // 60 pt

      page.drawRectangle({
        x: leftX,
        y: toPdfY(receiverTopY + receiverTotalH),
        width: tableWidth,
        height: receiverTotalH * yScale,
        borderColor: rgb(0, 0, 0),
        borderWidth: 0.75,
      });

      // Horizontal line under banner
      page.drawLine({
        start: { x: leftX, y: toPdfY(receiverTopY + receiverBannerH) },
        end: { x: rightX, y: toPdfY(receiverTopY + receiverBannerH) },
        thickness: 0.75,
        color: rgb(0, 0, 0),
      });

      // Banner Text: Details of Receiver (Billed to)
      const bannerText = 'Details of Receiver (Billed to)';
      const bannerW = fontBold.widthOfTextAtSize(bannerText, 9);
      page.drawText(bannerText, {
        x: leftX + (tableWidth - bannerW) / 2,
        y: toPdfY(receiverTopY + 10.5),
        size: 9,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      // Receiver Vertical dividers
      page.drawLine({
        start: { x: receiverDividers[0], y: toPdfY(receiverTopY + receiverBannerH) },
        end: { x: receiverDividers[0], y: toPdfY(receiverTopY + receiverTotalH) },
        thickness: 0.75,
        color: rgb(0, 0, 0),
      });
      page.drawLine({
        start: { x: receiverDividers[1], y: toPdfY(receiverTopY + receiverBannerH) },
        end: { x: receiverDividers[1], y: toPdfY(receiverTopY + receiverTotalH) },
        thickness: 0.75,
        color: rgb(0, 0, 0),
      });

      // Left Column: Customer Name & Address (wrapped & fitted to column width)
      const custContentTopY = receiverTopY + receiverBannerH;
      const custName = (invoice.customer_name || '').trim();
      this.drawFittedCellText({
        page,
        text: custName,
        colLeftX: leftX,
        colRightX: receiverDividers[0],
        y: toPdfY(custContentTopY + 10.5),
        font: fontBold,
        baseSize: 8.5,
        minSize: 5.5,
        align: 'left',
        padX: 4,
      });

      const rawAddress = (invoice.billing_address || '').replace(/\r/g, '');
      const addrMaxW = receiverDividers[0] - leftX - 8;
      const addrLines = rawAddress
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .flatMap((l) => splitTextToLines(l, addrMaxW, fontRegular, 7.5));

      let curAddrY = custContentTopY + 21.5;
      for (const line of addrLines.slice(0, 3)) {
        page.drawText(line, {
          x: leftX + 4,
          y: toPdfY(curAddrY),
          size: 7.5,
          font: fontRegular,
          color: rgb(0, 0, 0),
        });
        curAddrY += 10.5;
      }

      // Middle Column: Place of Supply, State Name, GSTIN/UIN (fitted to column width)
      const midBaselineY1 = custContentTopY + 10.5;
      const midBaselineY2 = custContentTopY + 25.0;
      const midBaselineY3 = custContentTopY + 39.5;

      this.drawFittedCellText({
        page,
        text: `Place of Supply : ${receiverPlaceOfSupply}`,
        colLeftX: receiverDividers[0],
        colRightX: receiverDividers[1],
        y: toPdfY(midBaselineY1),
        font: fontRegular,
        baseSize: 8,
        minSize: 5,
        align: 'left',
        padX: 4,
      });
      this.drawFittedCellText({
        page,
        text: `State Name : ${receiverState}`,
        colLeftX: receiverDividers[0],
        colRightX: receiverDividers[1],
        y: toPdfY(midBaselineY2),
        font: fontRegular,
        baseSize: 8,
        minSize: 5,
        align: 'left',
        padX: 4,
      });
      this.drawFittedCellText({
        page,
        text: `GSTIN/UIN : ${customerGstin}`,
        colLeftX: receiverDividers[0],
        colRightX: receiverDividers[1],
        y: toPdfY(midBaselineY3),
        font: fontRegular,
        baseSize: 8,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      // Right Column: Agent Name, Code (fitted to column width)
      this.drawFittedCellText({
        page,
        text: `Agent Name: ${agentName}`,
        colLeftX: receiverDividers[1],
        colRightX: rightX,
        y: toPdfY(midBaselineY1),
        font: fontRegular,
        baseSize: 8,
        minSize: 5,
        align: 'left',
        padX: 4,
      });
      this.drawFittedCellText({
        page,
        text: `Code : ${receiverStateCode}`,
        colLeftX: receiverDividers[1],
        colRightX: rightX,
        y: toPdfY(midBaselineY2),
        font: fontRegular,
        baseSize: 8,
        minSize: 5,
        align: 'left',
        padX: 4,
      });

      return receiverTopY + receiverTotalH; // 200.42
    };

    const drawTableHeader = (tableHeaderTopY: number) => {
      const headerH = 29.16;
      page.drawRectangle({
        x: leftX,
        y: toPdfY(tableHeaderTopY + headerH),
        width: tableWidth,
        height: headerH * yScale,
        borderColor: rgb(0, 0, 0),
        borderWidth: 0.75,
      });

      const subTopY = tableHeaderTopY + 14.58;

      if (isInterState) {
        // IGST subheader horizontal line
        page.drawLine({
          start: { x: colDividers[6], y: toPdfY(subTopY) },
          end: { x: colDividers[8], y: toPdfY(subTopY) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });

        // Vertical line separating IGST % and Amt.
        page.drawLine({
          start: { x: colDividers[7], y: toPdfY(subTopY) },
          end: { x: colDividers[7], y: toPdfY(tableHeaderTopY + headerH) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });

        // Main column vertical lines in header
        for (let i = 1; i <= 8; i++) {
          if (i === 7) continue;
          page.drawLine({
            start: { x: colDividers[i], y: toPdfY(tableHeaderTopY) },
            end: { x: colDividers[i], y: toPdfY(tableHeaderTopY + headerH) },
            thickness: 0.75,
            color: rgb(0, 0, 0),
          });
        }
      } else {
        // Normal GST: CGST & SGST horizontal subheader lines
        page.drawLine({
          start: { x: colDividers[6], y: toPdfY(subTopY) },
          end: { x: colDividers[10], y: toPdfY(subTopY) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });

        // Subdivider for CGST (% and Amt.)
        page.drawLine({
          start: { x: colDividers[7], y: toPdfY(subTopY) },
          end: { x: colDividers[7], y: toPdfY(tableHeaderTopY + headerH) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });

        // Subdivider for SGST (% and Amt.)
        page.drawLine({
          start: { x: colDividers[9], y: toPdfY(subTopY) },
          end: { x: colDividers[9], y: toPdfY(tableHeaderTopY + headerH) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });

        // Main column vertical lines in header
        for (let i = 1; i <= 10; i++) {
          if (i === 7 || i === 9) continue;
          page.drawLine({
            start: { x: colDividers[i], y: toPdfY(tableHeaderTopY) },
            end: { x: colDividers[i], y: toPdfY(tableHeaderTopY + headerH) },
            thickness: 0.75,
            color: rgb(0, 0, 0),
          });
        }
      }

      // Col 0: S No (stacked)
      const sW = fontBold.widthOfTextAtSize('S', 8);
      const noW = fontBold.widthOfTextAtSize('No', 8);
      page.drawText('S', {
        x: colDividers[0] + (colDividers[1] - colDividers[0] - sW) / 2,
        y: toPdfY(tableHeaderTopY + 11),
        size: 8,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      page.drawText('No', {
        x: colDividers[0] + (colDividers[1] - colDividers[0] - noW) / 2,
        y: toPdfY(tableHeaderTopY + 22),
        size: 8,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      // Col 1: Description of Goods
      const descText = 'Description of Goods';
      const descW = fontBold.widthOfTextAtSize(descText, 8.5);
      page.drawText(descText, {
        x: colDividers[1] + (colDividers[2] - colDividers[1] - descW) / 2,
        y: toPdfY(tableHeaderTopY + 17),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      // Col 2: HSN/SAC Code (stacked & fitted so it never touches vertical dividers)
      this.drawFittedCellText({
        page,
        text: 'HSN/SAC',
        colLeftX: colDividers[2],
        colRightX: colDividers[3],
        y: toPdfY(tableHeaderTopY + 11),
        font: fontBold,
        baseSize: 7.5,
        minSize: 5.0,
        align: 'center',
        padX: 2,
      });
      this.drawFittedCellText({
        page,
        text: 'Code',
        colLeftX: colDividers[2],
        colRightX: colDividers[3],
        y: toPdfY(tableHeaderTopY + 22),
        font: fontBold,
        baseSize: 7.5,
        minSize: 5.0,
        align: 'center',
        padX: 2,
      });

      // Col 3: Qty
      const qtyText = 'Qty';
      const qtyW = fontBold.widthOfTextAtSize(qtyText, 8.5);
      page.drawText(qtyText, {
        x: colDividers[3] + (colDividers[4] - colDividers[3] - qtyW) / 2,
        y: toPdfY(tableHeaderTopY + 17),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      // Col 4: Base Rate
      const rateText = 'Base Rate';
      const rateW = fontBold.widthOfTextAtSize(rateText, 8.5);
      page.drawText(rateText, {
        x: colDividers[4] + (colDividers[5] - colDividers[4] - rateW) / 2,
        y: toPdfY(tableHeaderTopY + 17),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      // Col 5: Taxable Amount (2-line centered header so it never touches borders)
      const taxLine1 = 'Taxable';
      const taxLine2 = 'Amount';
      const taxW1 = fontBold.widthOfTextAtSize(taxLine1, 8.5);
      const taxW2 = fontBold.widthOfTextAtSize(taxLine2, 8.5);
      page.drawText(taxLine1, {
        x: colDividers[5] + (colDividers[6] - colDividers[5] - taxW1) / 2,
        y: toPdfY(tableHeaderTopY + 11.5),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      page.drawText(taxLine2, {
        x: colDividers[5] + (colDividers[6] - colDividers[5] - taxW2) / 2,
        y: toPdfY(tableHeaderTopY + 22.5),
        size: 8.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      if (isInterState) {
        // Col 6: IGST Header
        const igstText = 'IGST';
        const igstW = fontBold.widthOfTextAtSize(igstText, 8.5);
        page.drawText(igstText, {
          x: colDividers[6] + (colDividers[8] - colDividers[6] - igstW) / 2,
          y: toPdfY(tableHeaderTopY + 10.5),
          size: 8.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        // Subcol 6a: %
        const pctText = '%';
        const pctW = fontBold.widthOfTextAtSize(pctText, 8);
        page.drawText(pctText, {
          x: colDividers[6] + (colDividers[7] - colDividers[6] - pctW) / 2,
          y: toPdfY(tableHeaderTopY + 23),
          size: 8,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        // Subcol 6b: Amt.
        const amtText = 'Amt.';
        const amtW = fontBold.widthOfTextAtSize(amtText, 8);
        page.drawText(amtText, {
          x: colDividers[7] + (colDividers[8] - colDividers[7] - amtW) / 2,
          y: toPdfY(tableHeaderTopY + 23),
          size: 8,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        // Col 7: Total Amount
        const totalText = 'Total Amount';
        const totalW = fontBold.widthOfTextAtSize(totalText, 8.5);
        page.drawText(totalText, {
          x: colDividers[8] + (colDividers[9] - colDividers[8] - totalW) / 2,
          y: toPdfY(tableHeaderTopY + 17),
          size: 8.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });
      } else {
        // Normal GST Headers: CGST & SGST
        // Col 6: CGST Header
        const cgstText = 'CGST';
        const cgstW = fontBold.widthOfTextAtSize(cgstText, 8.5);
        page.drawText(cgstText, {
          x: colDividers[6] + (colDividers[8] - colDividers[6] - cgstW) / 2,
          y: toPdfY(tableHeaderTopY + 10.5),
          size: 8.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        const pctText = '%';
        const pctW = fontBold.widthOfTextAtSize(pctText, 8);
        page.drawText(pctText, {
          x: colDividers[6] + (colDividers[7] - colDividers[6] - pctW) / 2,
          y: toPdfY(tableHeaderTopY + 23),
          size: 8,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        const amtText = 'Amt.';
        const amtW = fontBold.widthOfTextAtSize(amtText, 8);
        page.drawText(amtText, {
          x: colDividers[7] + (colDividers[8] - colDividers[7] - amtW) / 2,
          y: toPdfY(tableHeaderTopY + 23),
          size: 8,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        // Col 7: SGST Header
        const sgstText = 'SGST';
        const sgstW = fontBold.widthOfTextAtSize(sgstText, 8.5);
        page.drawText(sgstText, {
          x: colDividers[8] + (colDividers[10] - colDividers[8] - sgstW) / 2,
          y: toPdfY(tableHeaderTopY + 10.5),
          size: 8.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        page.drawText(pctText, {
          x: colDividers[8] + (colDividers[9] - colDividers[8] - pctW) / 2,
          y: toPdfY(tableHeaderTopY + 23),
          size: 8,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        page.drawText(amtText, {
          x: colDividers[9] + (colDividers[10] - colDividers[9] - amtW) / 2,
          y: toPdfY(tableHeaderTopY + 23),
          size: 8,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        // Col 8: Total Amount (2-line centered header so it never overflows vertical borders)
        this.drawFittedCellText({
          page,
          text: 'Total',
          colLeftX: colDividers[10],
          colRightX: colDividers[11],
          y: toPdfY(tableHeaderTopY + 11.5),
          font: fontBold,
          baseSize: 8.5,
          minSize: 5.5,
          align: 'center',
          padX: 2,
        });
        this.drawFittedCellText({
          page,
          text: 'Amount',
          colLeftX: colDividers[10],
          colRightX: colDividers[11],
          y: toPdfY(tableHeaderTopY + 22.5),
          font: fontBold,
          baseSize: 8.5,
          minSize: 5.5,
          align: 'center',
          padX: 2,
        });
      }

      return tableHeaderTopY + headerH;
    };

    // Page 1 Setup
    let currentTopY = drawHeaderAndMetadata(false); // 200.42
    let tableBodyStartY = drawTableHeader(currentTopY); // 229.58

    const maxSubtotalTopY = 517.51;
    let subtotalTopY = maxSubtotalTopY;
    const subtotalH = 14.28;
    let summaryTopY = subtotalTopY + subtotalH; // recalculated dynamically after items
    const summaryH = 45.00;
    let bottomBoxTopY = summaryTopY + summaryH; // recalculated dynamically after items
    const bottomBoxH = 138.27;

    const rawItems = invoice.items || [];
    const vsMaxWidth = colDividers[2] - colDividers[1] - 8;
    const vsPage1BodyBudget = maxSubtotalTopY - tableBodyStartY;
    const { preset: vsPreset, rows: vsPrecomputedRows } = PdfEngine.selectAdaptiveRowPreset({
      items: rawItems,
      maxWidth: vsMaxWidth,
      availablePage1Height: vsPage1BodyBudget,
      fontBold,
      fontRegular,
      spaciousMinRowH: 14.76,
    });

    const vsTotalItemsH = vsPrecomputedRows.reduce((sum, r) => sum + r.rowHeight, 0);
    const vsNeedsMultiPage = vsTotalItemsH > vsPage1BodyBudget;

    let itemCursorY = tableBodyStartY;
    let pageItemsStartIndex = 0;
    let vsPageNumber = 1;
    let vsItemsOnPage = 0;
    const numDividers = colDividers.length - 1;

    for (let i = 0; i < rawItems.length; i++) {
      const { wrappedLines: descLines, rowHeight: rowH } = vsPrecomputedRows[i];
      const pageLimitY = (vsPageNumber === 1 && vsNeedsMultiPage) ? 695.0 : subtotalTopY;
      const vsOverflows =
        (rawItems.length > 10 && vsItemsOnPage >= 10) ||
        (itemCursorY + rowH > pageLimitY && i > pageItemsStartIndex);
      if (vsOverflows) {
        // Multi-page continuation: draw both outer and inner vertical borders
        for (let d = 0; d <= numDividers; d++) {
          page.drawLine({
            start: { x: colDividers[d], y: toPdfY(tableBodyStartY) },
            end: { x: colDividers[d], y: toPdfY(pageLimitY) },
            thickness: 0.75,
            color: rgb(0, 0, 0),
          });
        }
        page.drawLine({
          start: { x: leftX, y: toPdfY(pageLimitY) },
          end: { x: rightX, y: toPdfY(pageLimitY) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });
        this.drawContinuedNotice({
          page,
          rightX,
          y: toPdfY(pageLimitY + 11),
          font: fontBold,
          label: 'GST-INVOICE (Continued)',
          size: 7.5,
        });

        page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
        if (hasBgOverlay && activeBgTemplate) {
          await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
        }
        currentTopY = drawHeaderAndMetadata(true);
        tableBodyStartY = drawTableHeader(currentTopY);
        itemCursorY = tableBodyStartY;
        pageItemsStartIndex = i;
        vsPageNumber++;
        vsItemsOnPage = 0;
      }

      // Draw item row
      const it = rawItems[i];
      const srText = String(i + 1);
      const cellBaseY = itemCursorY + vsPreset.textBaseOffset;

      // S No (centered in col 0)
      this.drawFittedCellText({ page, text: srText, colLeftX: colDividers[0], colRightX: colDividers[1], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'center', padX: 2 });

      // Description of Goods (col 1: bold item_name above, regular warranty/spec description below)
      let lineY = cellBaseY;
      for (const dl of descLines) {
        page.drawText(dl.text, {
          x: colDividers[1] + 4,
          y: toPdfY(lineY),
          size: dl.size,
          font: dl.isTitle ? fontBold : fontRegular,
          color: dl.isTitle ? rgb(0, 0, 0) : rgb(0.25, 0.25, 0.25),
        });
        lineY += dl.isTitle ? vsPreset.titleAdv : vsPreset.descAdv;
      }

      // HSN/SAC (col 2, centered)
      this.drawFittedCellText({ page, text: String(it.hsn_or_sac || ''), colLeftX: colDividers[2], colRightX: colDividers[3], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'center', padX: 2 });

      // Qty (col 3, centered)
      this.drawFittedCellText({ page, text: String(it.quantity || '1'), colLeftX: colDividers[3], colRightX: colDividers[4], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'center', padX: 2 });

      // Base Rate (col 4, right-aligned)
      this.drawFittedCellText({ page, text: formatAmt(it.rate), colLeftX: colDividers[4], colRightX: colDividers[5], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'right', padX: 4 });

      // Taxable Amount (col 5, right-aligned)
      this.drawFittedCellText({ page, text: formatAmt(it.taxable_value), colLeftX: colDividers[5], colRightX: colDividers[6], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'right', padX: 4 });

      if (isInterState) {
        // IGST % (subcol 6a, centered)
        const igstRateVal = String(Math.round(Number(it.igst_rate || it.gst_rate || 18)));
        this.drawFittedCellText({ page, text: igstRateVal, colLeftX: colDividers[6], colRightX: colDividers[7], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'center', padX: 2 });

        // IGST Amt (subcol 6b, right-aligned)
        const igstAmtVal = formatAmt(it.igst_amount || it.total_tax);
        this.drawFittedCellText({ page, text: igstAmtVal, colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'right', padX: 4 });

        // Total Amount (col 7, right-aligned)
        this.drawFittedCellText({ page, text: formatAmt(it.line_total), colLeftX: colDividers[8], colRightX: colDividers[9], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'right', padX: 4 });
      } else {
        // Normal GST: CGST & SGST
        const halfRate = new Decimal(
          it.cgst_rate ?? new Decimal(it.gst_rate ?? 18).div(2)
        ).toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
        const cgstRateVal = halfRate.toString();
        this.drawFittedCellText({ page, text: cgstRateVal, colLeftX: colDividers[6], colRightX: colDividers[7], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'center', padX: 2 });

        const halfTax = formatAmt(
          it.cgst_amount ?? new Decimal(it.total_tax ?? 0).div(2).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString()
        );
        this.drawFittedCellText({ page, text: halfTax, colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'right', padX: 4 });

        this.drawFittedCellText({ page, text: cgstRateVal, colLeftX: colDividers[8], colRightX: colDividers[9], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'center', padX: 2 });
        this.drawFittedCellText({ page, text: halfTax, colLeftX: colDividers[9], colRightX: colDividers[10], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'right', padX: 4 });

        // Total Amount (col 8, right-aligned)
        this.drawFittedCellText({ page, text: formatAmt(it.line_total), colLeftX: colDividers[10], colRightX: colDividers[11], y: toPdfY(cellBaseY), font: fontRegular, baseSize: vsPreset.cellFontSize, align: 'right', padX: 4 });
      }

      itemCursorY += rowH;
      vsItemsOnPage++;
    }

    // If multi-page items spilled past subtotalTopY on the current page, move Totals/Summary/Footer to a clean next page
    if (itemCursorY > subtotalTopY) {
      const boxBottomY = Math.max(itemCursorY + 4, 695.0);
      for (let d = 0; d <= numDividers; d++) {
        page.drawLine({
          start: { x: colDividers[d], y: toPdfY(tableBodyStartY) },
          end: { x: colDividers[d], y: toPdfY(boxBottomY) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });
      }
      page.drawLine({
        start: { x: leftX, y: toPdfY(boxBottomY) },
        end: { x: rightX, y: toPdfY(boxBottomY) },
        thickness: 0.75,
        color: rgb(0, 0, 0),
      });
      this.drawContinuedNotice({
        page,
        rightX,
        y: toPdfY(boxBottomY + 11),
        font: fontBold,
        label: 'GST-INVOICE (Continued)',
        size: 7.5,
      });

      page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
      if (hasBgOverlay && activeBgTemplate) {
        await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
      }
      currentTopY = drawHeaderAndMetadata(true);
      tableBodyStartY = drawTableHeader(currentTopY);
    }

    // Close table immediately after the last item row — never stretch empty blank space to y=517.51
    subtotalTopY = rawItems.length === 0
      ? Math.max(itemCursorY, tableBodyStartY + 24)
      : itemCursorY;
    summaryTopY = subtotalTopY + subtotalH;
    bottomBoxTopY = summaryTopY + summaryH;

    // Vertical column lines (both outer and inner) strictly from tableBodyStartY to subtotalTopY
    for (let d = 0; d <= numDividers; d++) {
      page.drawLine({
        start: { x: colDividers[d], y: toPdfY(tableBodyStartY) },
        end: { x: colDividers[d], y: toPdfY(subtotalTopY) },
        thickness: 0.75,
        color: rgb(0, 0, 0),
      });
    }

    // --- Subtotal Row ---
    // Horizontal border at top of subtotal row
    page.drawLine({
      start: { x: leftX, y: toPdfY(subtotalTopY) },
      end: { x: rightX, y: toPdfY(subtotalTopY) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });
    // Horizontal border at bottom of subtotal row
    page.drawLine({
      start: { x: leftX, y: toPdfY(subtotalTopY + subtotalH) },
      end: { x: rightX, y: toPdfY(subtotalTopY + subtotalH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    // Subtotal vertical dividers
    const subtotalDivs = isInterState
      ? [colDividers[5], colDividers[6], colDividers[7], colDividers[8]]
      : [colDividers[5], colDividers[6], colDividers[7], colDividers[8], colDividers[9], colDividers[10]];

    for (const sDivX of subtotalDivs) {
      page.drawLine({
        start: { x: sDivX, y: toPdfY(subtotalTopY) },
        end: { x: sDivX, y: toPdfY(subtotalTopY + subtotalH) },
        thickness: 0.75,
        color: rgb(0, 0, 0),
      });
    }

    // Subtotal values
    const totTaxableStr = formatAmt(invoice.total_taxable_value || invoice.subtotal || 0);
    this.drawFittedCellText({ page, text: totTaxableStr, colLeftX: colDividers[5], colRightX: colDividers[6], y: toPdfY(subtotalTopY + 10.5), font: fontBold, baseSize: 8.5, align: 'right', padX: 4 });

    if (isInterState) {
      const totIgstDec = new Decimal(invoice.total_igst ?? invoice.total_tax ?? 0);
      const totTaxableDec = new Decimal(invoice.total_taxable_value ?? invoice.subtotal ?? 0);
      const totIgstStr = formatAmt(totIgstDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString());
      this.drawFittedCellText({ page, text: totIgstStr, colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(subtotalTopY + 10.5), font: fontBold, baseSize: 8.5, align: 'right', padX: 4 });

      const totBeforeRound = formatAmt(
        totTaxableDec.plus(totIgstDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString()
      );
      this.drawFittedCellText({ page, text: totBeforeRound, colLeftX: colDividers[8], colRightX: colDividers[9], y: toPdfY(subtotalTopY + 10.5), font: fontBold, baseSize: 8.5, align: 'right', padX: 4 });
    } else {
      const totTaxableDec = new Decimal(invoice.total_taxable_value ?? invoice.subtotal ?? 0);
      const totTaxFallbackHalf = new Decimal(invoice.total_tax ?? 0).div(2);
      const totCgstDec = invoice.total_cgst !== undefined && invoice.total_cgst !== null && invoice.total_cgst !== ''
        ? new Decimal(invoice.total_cgst)
        : totTaxFallbackHalf;
      this.drawFittedCellText({ page, text: formatAmt(totCgstDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString()), colLeftX: colDividers[7], colRightX: colDividers[8], y: toPdfY(subtotalTopY + 10.5), font: fontBold, baseSize: 8.5, align: 'right', padX: 4 });

      const totSgstDec = invoice.total_sgst !== undefined && invoice.total_sgst !== null && invoice.total_sgst !== ''
        ? new Decimal(invoice.total_sgst)
        : totTaxFallbackHalf;
      this.drawFittedCellText({ page, text: formatAmt(totSgstDec.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString()), colLeftX: colDividers[9], colRightX: colDividers[10], y: toPdfY(subtotalTopY + 10.5), font: fontBold, baseSize: 8.5, align: 'right', padX: 4 });

      const totBeforeRound = formatAmt(
        totTaxableDec.plus(totCgstDec).plus(totSgstDec).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toString()
      );
      this.drawFittedCellText({ page, text: totBeforeRound, colLeftX: colDividers[10], colRightX: colDividers[11], y: toPdfY(subtotalTopY + 10.5), font: fontBold, baseSize: 8.5, align: 'right', padX: 4 });
    }

    // --- Summary Box (Height = 45 pt) ---
    page.drawRectangle({
      x: leftX,
      y: toPdfY(summaryTopY + summaryH),
      width: tableWidth,
      height: summaryH * yScale,
      borderColor: rgb(0, 0, 0),
      borderWidth: 0.75,
    });

    const summarySplitX = isInterState ? 452.38 : 453.70;
    const summaryValDividerX = isInterState ? 532.30 : 533.02;

    // Vertical line separating Words (left) and Totals (right)
    page.drawLine({
      start: { x: summarySplitX, y: toPdfY(summaryTopY) },
      end: { x: summarySplitX, y: toPdfY(summaryTopY + summaryH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    // Horizontal line separating Round Off (row 1) and Grand Total (row 2)
    const summaryMidY = summaryTopY + 22.5;
    page.drawLine({
      start: { x: summarySplitX, y: toPdfY(summaryMidY) },
      end: { x: rightX, y: toPdfY(summaryMidY) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    // Vertical divider in Totals between Labels and Values
    page.drawLine({
      start: { x: summaryValDividerX, y: toPdfY(summaryTopY) },
      end: { x: summaryValDividerX, y: toPdfY(summaryTopY + summaryH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    // Left side: Invoice value (In words)
    page.drawText('Invoice value (In words)', {
      x: leftX + 4,
      y: toPdfY(summaryTopY + 12),
      size: 8.5,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    const wordsVal = (invoice.amount_in_words || '').trim();
    const wordsLines = splitTextToLines(wordsVal, summarySplitX - leftX - 10, fontRegular, 8);
    let wordsY = summaryTopY + 25;
    for (const wLine of wordsLines.slice(0, 2)) {
      page.drawText(wLine, {
        x: leftX + 4,
        y: toPdfY(wordsY),
        size: 8,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
      wordsY += 10.5;
    }

    // Right side: Round Off and Grand Total
    page.drawText('Round Off', {
      x: summarySplitX + 6,
      y: toPdfY(summaryTopY + 15),
      size: 8.5,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    const roundOffNum = Number(invoice.round_off || 0);
    const roundOffStr = roundOffNum.toFixed(2);
    this.drawFittedCellText({
      page,
      text: roundOffStr,
      colLeftX: summaryValDividerX,
      colRightX: rightX,
      y: toPdfY(summaryTopY + 15),
      font: fontRegular,
      baseSize: 8.5,
      align: 'right',
      padX: 4,
    });

    page.drawText('Grand Total', {
      x: summarySplitX + 6,
      y: toPdfY(summaryMidY + 15),
      size: 9,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    this.drawFittedCellText({
      page,
      text: formatAmt(invoice.grand_total || 0),
      colLeftX: summaryValDividerX,
      colRightX: rightX,
      y: toPdfY(summaryMidY + 15),
      font: fontBold,
      baseSize: 9,
      align: 'right',
      padX: 4,
    });

    // --- Bottom 3-Column Box (Height = 138.27 pt) ---
    // Outer border
    page.drawRectangle({
      x: leftX,
      y: toPdfY(bottomBoxTopY + bottomBoxH),
      width: tableWidth,
      height: bottomBoxH * yScale,
      borderColor: rgb(0, 0, 0),
      borderWidth: 0.75,
    });

    // Column Dividers at bottomDividers[0] and bottomDividers[1]
    page.drawLine({
      start: { x: bottomDividers[0], y: toPdfY(bottomBoxTopY) },
      end: { x: bottomDividers[0], y: toPdfY(bottomBoxTopY + bottomBoxH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });
    page.drawLine({
      start: { x: bottomDividers[1], y: toPdfY(bottomBoxTopY) },
      end: { x: bottomDividers[1], y: toPdfY(bottomBoxTopY + bottomBoxH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    // Left Column: Terms & Conditions
    const defaultTermsList = [
      '1. Goods once sold will not be taken back.',
      '2. All disputes are subjected to Hyderabad jurisdiction',
      '3. Cheque Bounce Will Be Charged Rs.500/-+Taxes',
      `4. All payments Chqes/DD Payable to ${companyName || 'the Company'}.`,
      '5. Warranty as per manufacturers standard warranty policy and shall be directly provided by the company.',
      '6. Payments should be made within14days other wise interest will be charged @24% P.A.',
      'Thanking you and assuring of our best services and attention at all times.',
    ];

    const activeTermsText = (invoice.terms_and_conditions || invoice.terms_conditions || '').trim();
    const activeTermsList = activeTermsText
      ? activeTermsText.split('\n').map((l) => l.trim()).filter((l) => l.length > 0)
      : defaultTermsList;

    let termY = bottomBoxTopY + 10;
    const termsMaxW = bottomDividers[0] - leftX - 8;
    for (const term of activeTermsList) {
      const wrappedTermLines = splitTextToLines(term, termsMaxW, fontRegular, 6.7);
      for (const tLine of wrappedTermLines) {
        if (termY > bottomBoxTopY + bottomBoxH - 4) break;
        page.drawText(tLine, {
          x: leftX + 4,
          y: toPdfY(termY),
          size: 6.7,
          font: term.startsWith('Thanking') ? fontItalic : fontRegular,
          color: rgb(0, 0, 0),
        });
        termY += 9.2;
      }
    }

    // Middle Column: Statutory Details (CIN No & TAN No)
    page.drawLine({
      start: { x: bottomDividers[0], y: toPdfY(bottomBoxTopY + 30) },
      end: { x: bottomDividers[1], y: toPdfY(bottomBoxTopY + 30) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    const cinColMaxW = bottomDividers[1] - bottomDividers[0] - 8;
    const cinFullText = `CIN No: ${companyCin}`;
    if (fontRegular.widthOfTextAtSize(cinFullText, 7) <= cinColMaxW || !companyCin) {
      this.drawFittedCellText({
        page,
        text: cinFullText,
        colLeftX: bottomDividers[0],
        colRightX: bottomDividers[1],
        y: toPdfY(bottomBoxTopY + 16),
        font: fontRegular,
        baseSize: 7,
        minSize: 4.5,
        align: 'left',
        padX: 4,
      });
    } else {
      page.drawText('CIN No:', {
        x: bottomDividers[0] + 4,
        y: toPdfY(bottomBoxTopY + 11),
        size: 6.5,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
      this.drawFittedCellText({
        page,
        text: companyCin,
        colLeftX: bottomDividers[0],
        colRightX: bottomDividers[1],
        y: toPdfY(bottomBoxTopY + 21),
        font: fontRegular,
        baseSize: 6.8,
        minSize: 4.5,
        align: 'left',
        padX: 4,
      });
    }

    const tanFullText = `Company's TAN No: ${companyTan}`;
    if (fontRegular.widthOfTextAtSize(tanFullText, 7) <= cinColMaxW || !companyTan) {
      this.drawFittedCellText({
        page,
        text: tanFullText,
        colLeftX: bottomDividers[0],
        colRightX: bottomDividers[1],
        y: toPdfY(bottomBoxTopY + 46),
        font: fontRegular,
        baseSize: 7,
        minSize: 4.5,
        align: 'left',
        padX: 4,
      });
    } else {
      page.drawText("Company's TAN No:", {
        x: bottomDividers[0] + 4,
        y: toPdfY(bottomBoxTopY + 41),
        size: 6.5,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
      this.drawFittedCellText({
        page,
        text: companyTan,
        colLeftX: bottomDividers[0],
        colRightX: bottomDividers[1],
        y: toPdfY(bottomBoxTopY + 51),
        font: fontRegular,
        baseSize: 6.8,
        minSize: 4.5,
        align: 'left',
        padX: 4,
      });
    }

    // Right Column: Bank Details & Signatory
    const bankHeader = "Company's Bank details";
    const bankHdrW = fontBold.widthOfTextAtSize(bankHeader, 8);
    const bankHdrX = bottomDividers[1] + 6;
    const bankHdrY = bottomBoxTopY + 13;

    this.drawFittedCellText({
      page,
      text: bankHeader,
      colLeftX: bottomDividers[1],
      colRightX: rightX,
      y: toPdfY(bankHdrY),
      font: fontBold,
      baseSize: 8,
      minSize: 5.5,
      align: 'left',
      padX: 6,
    });
    page.drawLine({
      start: { x: bankHdrX, y: toPdfY(bankHdrY + 2) },
      end: { x: Math.min(bankHdrX + bankHdrW, rightX - 6), y: toPdfY(bankHdrY + 2) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    this.drawFittedCellText({
      page,
      text: `Bank Name : ${bankName}`,
      colLeftX: bottomDividers[1],
      colRightX: rightX,
      y: toPdfY(bottomBoxTopY + 27),
      font: fontRegular,
      baseSize: 7.5,
      minSize: 4.8,
      align: 'left',
      padX: 6,
    });

    this.drawFittedCellText({
      page,
      text: `Branch : ${bankBranch}`,
      colLeftX: bottomDividers[1],
      colRightX: rightX,
      y: toPdfY(bottomBoxTopY + 41),
      font: fontRegular,
      baseSize: 7.5,
      minSize: 4.8,
      align: 'left',
      padX: 6,
    });

    this.drawFittedCellText({
      page,
      text: `Account No : ${bankAccNo}`,
      colLeftX: bottomDividers[1],
      colRightX: rightX,
      y: toPdfY(bottomBoxTopY + 55),
      font: fontRegular,
      baseSize: 7.5,
      minSize: 4.8,
      align: 'left',
      padX: 6,
    });

    this.drawFittedCellText({
      page,
      text: `IFSC CODE : ${bankIfsc}`,
      colLeftX: bottomDividers[1],
      colRightX: rightX,
      y: toPdfY(bottomBoxTopY + 69),
      font: fontRegular,
      baseSize: 7.5,
      minSize: 4.8,
      align: 'left',
      padX: 6,
    });

    // Signatory Area (Bottom-Right part)
    const signBoxTopY = bottomBoxTopY + 82;
    page.drawLine({
      start: { x: bottomDividers[1], y: toPdfY(signBoxTopY) },
      end: { x: rightX, y: toPdfY(signBoxTopY) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    const forText = `For ${companyName}`;
    this.drawFittedCellText({
      page,
      text: forText,
      colLeftX: bottomDividers[1],
      colRightX: rightX,
      y: toPdfY(signBoxTopY + 14),
      font: fontBold,
      baseSize: 8.5,
      minSize: 5.5,
      align: 'center',
      padX: 4,
    });

    const authText = 'Authorised signatory';
    const authW = fontBold.widthOfTextAtSize(authText, 8.5);
    page.drawText(authText, {
      x: bottomDividers[1] + (rightX - bottomDividers[1] - authW) / 2,
      y: toPdfY(bottomBoxTopY + bottomBoxH - 8),
      size: 8.5,
      font: fontBold,
      color: rgb(0, 0, 0),
    });

    await this.drawSignatureStamp(
      pdfDoc,
      page,
      options.stampTemplate,
      (bottomDividers[1] + rightX) / 2,
      toPdfY(signBoxTopY + 34),
      66
    );

    // Outer border surrounding the entire document — snaps cleanly below the bottom box (+2pt margin)
    const snappedOuterBottomY = bottomBoxTopY + bottomBoxH + 2;
    page.drawRectangle({
      x: outerLeft,
      y: toPdfY(snappedOuterBottomY),
      width: outerRight - outerLeft,
      height: (snappedOuterBottomY - outerTopY) * yScale,
      borderColor: rgb(0, 0, 0),
      borderWidth: 0.96,
    });

    return await pdfDoc.save();
  }

  /**
   * Generates a vector-accurate PDF matching the Varun Systems Word document quotation template
   * Supports both GST and Without-GST formats with clean vector table lines and pagination.
   * By default, leaves exact clearances (top 55mm, bottom 32mm) for physical pre-printed letterhead.
   */
  static async generateVarunQuotationPdf(
    quotation: Quotation,
    options: PdfGenerationOptions,
    isGst: boolean = true
  ): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    let fontRegular: any;
    let fontBold: any;
    let fontItalic: any;
    let fontHandwriting: any = null;

    let fontkitLoaded = false;
    try {
      const fontkit = require('@pdf-lib/fontkit');
      pdfDoc.registerFontkit(fontkit);
      fontkitLoaded = true;
    } catch {}

    const fontPaths = getLocalFontPaths();
    if (fontkitLoaded && fontPaths.regular && fontPaths.bold) {
      try {
        const regBytes = fs.readFileSync(fontPaths.regular);
        const boldBytes = fs.readFileSync(fontPaths.bold);
        fontRegular = await pdfDoc.embedFont(regBytes);
        fontBold = await pdfDoc.embedFont(boldBytes);
        fontItalic = fontRegular;
      } catch {
        fontRegular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
        fontBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
        fontItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
      }
    } else {
      fontRegular = await pdfDoc.embedFont(StandardFonts.TimesRoman);
      fontBold = await pdfDoc.embedFont(StandardFonts.TimesRomanBold);
      fontItalic = await pdfDoc.embedFont(StandardFonts.TimesRomanItalic);
    }

    if (fontkitLoaded) {
      const hwPath = getHandwritingFontPath();
      if (hwPath && fs.existsSync(hwPath)) {
        try {
          const hwBytes = fs.readFileSync(hwPath);
          fontHandwriting = await pdfDoc.embedFont(hwBytes);
        } catch (err) {
          console.warn('Could not embed handwriting font:', err);
        }
      }
    }

    const formatAmt = (val: any) => PdfEngine.formatAmt(val);

    const formatDate = (d?: string) => {
      if (!d) return '';
      const clean = d.split('T')[0];
      const parts = clean.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
      return d;
    };

    const MM_TO_PT = 2.83464567;
    const activeBgTemplate = PdfEngine.resolveActiveLetterheadBackground(quotation, options);
    const hasBgOverlay = Boolean(activeBgTemplate?.file_path && fs.existsSync(activeBgTemplate.file_path));

    // Configurable letterhead clearances (defaults: Top 55mm, Bottom 32mm, Left 15mm, Right 15mm)
    const rawTopMarginMm = quotation.top_margin_mm !== undefined ? Number(quotation.top_margin_mm) : 55.0;
    const rawBottomMarginMm = quotation.bottom_margin_mm !== undefined ? Number(quotation.bottom_margin_mm) : 32.0;
    const bgTplId = (activeBgTemplate?.id || '').toLowerCase();
    const bgTplPath = (activeBgTemplate?.file_path || '').toLowerCase();
    const isVarunDigitalLetterhead =
      hasBgOverlay &&
      (bgTplId.includes('varun-shree') ||
        bgTplId.includes('varun-systems') ||
        bgTplPath.includes('varun_shree') ||
        bgTplPath.includes('varun_systems'));
    // Varun digital letterheads end around ~33-36mm at top; align top margin with invoice generators (38..42mm).
    const topMarginMm = isVarunDigitalLetterhead
      ? Math.max(Math.min(rawTopMarginMm, 42.0), 38.0)
      : hasBgOverlay
      ? Math.max(rawTopMarginMm, 50.0)
      : rawTopMarginMm;
    const bottomMarginMm = hasBgOverlay ? Math.max(rawBottomMarginMm, 54.0) : rawBottomMarginMm;
    const leftMarginMm = quotation.left_margin_mm !== undefined ? Number(quotation.left_margin_mm) : 15.0;
    const rightMarginMm = quotation.right_margin_mm !== undefined ? Number(quotation.right_margin_mm) : 15.0;

    const topMarginPt = topMarginMm * MM_TO_PT;
    const bottomMarginPt = bottomMarginMm * MM_TO_PT;
    const leftX = leftMarginMm * MM_TO_PT;
    const rightMarginPt = rightMarginMm * MM_TO_PT;

    const pageWidthPt = 595.28;
    const pageHeightPt = 841.89;
    const tableWidth = pageWidthPt - leftX - rightMarginPt; // 510.24 pt on A4 with 15mm margins
    const rightX = leftX + tableWidth;

    const qSupCode = resolveSupplierStateCode(options.company, options.branch, '');
    const qRecCode = resolvePlaceOfSupplyStateCode({
      placeOfSupplyCode: quotation.place_of_supply_code,
      placeOfSupplyState: quotation.place_of_supply_state || quotation.customer_state,
      customerStateCode: quotation.customer_state_code,
      customerState: quotation.customer_state,
      customerGstin: quotation.customer_gstin,
      fallbackStateCode: qSupCode,
    });
    const qIsInterState =
      qSupCode && qRecCode
        ? isInterStateSupply(
            qSupCode,
            qRecCode,
            options.company?.state || options.branch?.state,
            quotation.place_of_supply_state || quotation.customer_state
          )
        : Number(quotation.igst_total || quotation.total_igst || 0) > 0 &&
          Number(quotation.cgst_total || quotation.total_cgst || 0) === 0;

    // GST Format: Separate CGST + SGST for same state, IGST only for inter-state
    const cols = isGst
      ? qIsInterState
        ? [
            { name: 'Sl.No', width: 26, align: 'center' },
            { name: 'Description of Goods', width: tableWidth - (26 + 30 + 62 + 74 + 32 + 62 + 74), align: 'left' },
            { name: 'Units', width: 30, align: 'center' },
            { name: 'Base rate', width: 62, align: 'right' },
            { name: 'Taxable Amount', width: 74, align: 'right' },
            { name: 'IGST %', width: 32, align: 'center' },
            { name: 'IGST Amount', width: 62, align: 'right' },
            { name: 'Total Amount', width: 74, align: 'right' },
          ]
        : [
            { name: 'Sl.No', width: 20, align: 'center' },
            { name: 'Description of Goods', width: tableWidth - (20 + 24 + 50 + 58 + 24 + 46 + 24 + 46 + 60), align: 'left' },
            { name: 'Units', width: 24, align: 'center' },
            { name: 'Base rate', width: 50, align: 'right' },
            { name: 'Taxable Amount', width: 58, align: 'right' },
            { name: 'CGST %', width: 24, align: 'center' },
            { name: 'CGST Amt', width: 46, align: 'right' },
            { name: 'SGST %', width: 24, align: 'center' },
            { name: 'SGST Amt', width: 46, align: 'right' },
            { name: 'Total Amount', width: 60, align: 'right' },
          ]
      : [
          { name: 'Sl.No', width: 32, align: 'center' },
          { name: 'Description of Goods', width: tableWidth - (32 + 36 + 64 + 74), align: 'left' },
          { name: 'Units', width: 36, align: 'center' },
          { name: 'Base rate', width: 64, align: 'right' },
          { name: 'Total Amount', width: 74, align: 'right' },
        ];

    let page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
    const { width, height } = page.getSize();
    const toPdfY = (topY: number) => height - topY;

    // Optional Digital Letterhead Overlay
    if (hasBgOverlay && activeBgTemplate) {
      await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
    }

    const qItems = quotation.items || [];
    const qCount = qItems.length;

    // Pre-parse terms, closing, and bank details so single-page fitting uses EXACT heights (not estimates).
    const rawTerms =
      quotation.terms_and_conditions ||
      quotation.terms_conditions ||
      options.company?.default_quotation_terms ||
      `Terms &Conditions: No warranty for burn / Physical Damage.
1. Taxes: Inclusive of GST
2. Payment: 100% Advance along with PO
3. Validity: 7 Days
4. Delivery: 1 week form the date of PO
5. Installation and transport Included.`;

    const allLines = rawTerms
      .split(/[\r\n]+/)
      .map((l: string) => l.trim())
      .filter((l: string) => l.length > 0);

    const firstLine = allLines[0] || 'Terms &Conditions: No warranty for burn / Physical Damage.';
    const isFirstLineHeader =
      firstLine.toLowerCase().includes('terms') ||
      firstLine.toLowerCase().includes('condition') ||
      firstLine.toLowerCase().includes('warranty') ||
      firstLine.endsWith(':');

    const headerText = isFirstLineHeader
      ? firstLine
      : 'Terms &Conditions: No warranty for burn / Physical Damage.';
    const bodyLines = isFirstLineHeader ? allLines.slice(1) : allLines;

    const companyPan = (
      options.company?.pan ||
      (quotation as any).company_pan ||
      (options.company?.gstin && options.company.gstin.length >= 12
        ? options.company.gstin.slice(2, 12)
        : '') ||
      ''
    ).trim();

    const {
      bankName,
      bankAccNo: bankAccountNo,
      bankIfsc,
      bankBranch,
    } = resolveDocumentBankDetails(quotation, options.company, options.branch);

    const closingText =
      quotation.closing_text ||
      'Thanking you and assuring of our best services and attention at all times.';

    const forCompanyText = this.formatSignOffCompanyLine(
      quotation.sign_off_company,
      options.company,
      hasBgOverlay ? activeBgTemplate : null
    );

    const bankDetailsList = [
      { label: 'PAN Number', value: companyPan },
      { label: 'Bank Name', value: bankName },
      { label: 'Account Number', value: bankAccountNo },
      { label: 'IFSC Code', value: bankIfsc },
      { label: 'Branch Address', value: bankBranch },
    ];

    const descColWidth = cols.find((c) => c.name === 'Description of Goods')?.width || 180;
    const tableHeaderHeight = 24;
    const usablePageHeight = height - bottomMarginPt - topMarginPt;

    // Helper: estimate exact headerEndY for either spacious (false) or compact (true) layout
    const estimateHeaderEndY = (compact: boolean): number => {
      const metaX = rightX - 160;
      const addrLineStep = compact ? 10 : 12;
      const customerWidth = Math.min(tableWidth * 0.58, metaX - leftX - 18);
      let custOffset = topMarginPt + (compact ? 38 : 46);
      custOffset += this.wrapTextLines(quotation.customer_name || 'Customer', customerWidth, fontBold, 9.5).length * addrLineStep;
      if (quotation.billing_address) {
        custOffset += quotation.billing_address
          .split(/[\r\n]+/)
          .flatMap((line) => this.wrapTextLines(line.trim(), customerWidth, fontRegular, 8.5))
          .filter(Boolean).length * addrLineStep;
      }
      if (quotation.customer_gstin) {
        custOffset += this.wrapTextLines(`GSTIN: ${quotation.customer_gstin}`, customerWidth, fontBold, 8.5).length * addrLineStep;
      }
      const salutationY = Math.max(custOffset + (compact ? 3 : 6), topMarginPt + (compact ? 64 : 76));
      const salLines = this.wrapTextLines(quotation.salutation || 'Dear Sir,', tableWidth, fontBold, 9.5);
      const openingText =
        quotation.opening_text ||
        'With the reference to your enquiry, we are herewith quoting our lowest and best possible prices of the following.';
      const openingLines = this.wrapTextLines(openingText, tableWidth, fontRegular, 8.5);
      const openingY = salutationY + salLines.length * 11 + (compact ? 2 : 3);
      return openingY + openingLines.length * (compact ? 10 : 11) + (compact ? 2 : 5);
    };

    const computeFooterMetrics = (compact: boolean, sideBySideSignOff: boolean) => {
      const sH = compact ? 14 : 17;
      const tSize = compact ? 7.5 : 8.5;
      const tHdrSize = compact ? 8.5 : 9.5;
      const tStep = compact ? 10 : 12;
      const bStep = compact ? 11 : 12.5;
      const cSize = compact ? 8.5 : 9.5;
      const cStep = compact ? 10.5 : 12;
      const bFontSize = compact ? 7.5 : 8.5;
      const colX = leftX + (compact ? 80 : 88);
      const sFontSize = compact ? 8.5 : 9.5;
      const sGapY = compact ? 24 : 34;

      const tHdrLines = this.wrapTextLines(headerText, tableWidth, fontBold, tHdrSize);
      const tBodyLines = bodyLines.flatMap((line) =>
        this.wrapTextLines(line, tableWidth - 16, fontRegular, tSize)
      );
      const cLines = this.wrapTextLines(closingText, tableWidth, fontRegular, cSize);

      const signBlockW = sideBySideSignOff
        ? Math.max(
            fontRegular.widthOfTextAtSize('Yours truly,', sFontSize),
            fontBold.widthOfTextAtSize(forCompanyText, sFontSize),
            120
          ) + 18
        : 0;
      const bValWidth = Math.max(80, rightX - colX - 4 - signBlockW);
      const bDetailLines = bankDetailsList.map((item) => ({
        ...item,
        lines: item.value ? this.wrapTextLines(item.value, bValWidth, fontRegular, bFontSize) : [],
      }));
      const bRowsH = bDetailLines.reduce((sum, item) => sum + Math.max(1, item.lines.length) * bStep, 0);

      const totalsH = sH * 3;
      const gstGapBefore = compact ? 11 : 12;
      const gstGapAfter = compact ? 13 : 16;
      const gstH = isGst ? gstGapBefore + gstGapAfter : compact ? 10 : 12;
      const termsAfterHdrGap = compact ? 2 : 3;
      const termsH = tHdrLines.length * tStep + termsAfterHdrGap + tBodyLines.length * tStep;
      const courtesyGapBefore = compact ? 5 : 6;
      const closingToBankGap = compact ? 5 : 5;
      const signOffsetAfterBank = compact ? 4 : 6;
      const signBlockH = sGapY + 12;
      const bankAndSignH = sideBySideSignOff
        ? Math.max(bRowsH, signBlockH + 4)
        : bRowsH + signOffsetAfterBank + signBlockH;
      const courtesyBlockH = courtesyGapBefore + cLines.length * cStep + closingToBankGap + bankAndSignH;

      return {
        summaryH: sH,
        termsFontSize: tSize,
        termsHdrSize: tHdrSize,
        termsStep: tStep,
        bankStep: bStep,
        closingSize: cSize,
        closingLineStep: cStep,
        bankFontSize: bFontSize,
        colonX: colX,
        signFontSize: sFontSize,
        signGapY: sGapY,
        sideBySideSignOff,
        gstGapBefore,
        gstGapAfter,
        termsAfterHdrGap,
        courtesyGapBefore,
        closingToBankGap,
        signOffsetAfterBank,
        termsHeaderLines: tHdrLines,
        bodyTextLines: tBodyLines,
        closingLines: cLines,
        bankDetailLines: bDetailLines,
        bankRowsHeight: bRowsH,
        totalsH,
        gstH,
        termsH,
        courtesyBlockH,
        footerReserve: totalsH + gstH + termsH + courtesyBlockH,
      };
    };

    // Determine whether spacious layout fits everything cleanly on Page 1.
    // Only engage compact one-page mode when <= 10 items and terms are reasonable (<= 14 lines),
    // so long multi-clause contracts (e.g. 24+ terms) still flow naturally across pages without clipping.
    const spaciousFooter = computeFooterMetrics(false, false);
    const spaciousHeaderEndY = estimateHeaderEndY(false);
    const spaciousAvailableBodyH =
      height - bottomMarginPt - spaciousFooter.footerReserve - (spaciousHeaderEndY + tableHeaderHeight);
    const spaciousItemsH =
      qCount <= 10
        ? PdfEngine.selectAdaptiveRowPreset({
            items: qItems,
            maxWidth: descColWidth - 8,
            availablePage1Height: Infinity,
            fontBold,
            fontRegular,
          }).rows.reduce((sum, r) => sum + r.rowHeight, 0)
        : Infinity;

    const spaciousFitsOnePage = qCount <= 10 && spaciousItemsH <= spaciousAvailableBodyH;
    const allowCompactOnePage =
      qCount <= 10 && !spaciousFitsOnePage && bodyLines.length <= 14;
    // Try compact with stacked sign-off first; switch to side-by-side sign-off if needed to stay on 1 page.
    const compactStackedFooter = computeFooterMetrics(true, false);
    const compactSideBySideFooter = computeFooterMetrics(true, true);
    const compactHeaderEndY = estimateHeaderEndY(true);
    const compactStackedAvailH =
      height - bottomMarginPt - compactStackedFooter.footerReserve - (compactHeaderEndY + tableHeaderHeight);
    const compactStackedItemsH = allowCompactOnePage
      ? PdfEngine.selectAdaptiveRowPreset({
          items: qItems,
          maxWidth: descColWidth - 8,
          availablePage1Height: Infinity,
          fontBold,
          fontRegular,
        }).rows.reduce((sum, r) => sum + r.rowHeight, 0)
      : Infinity;
    const useSideBySideSignOff =
      allowCompactOnePage &&
      (compactStackedItemsH > compactStackedAvailH ||
        compactStackedFooter.footerReserve > usablePageHeight * 0.62);

    const qCompactOnePage = allowCompactOnePage;
    const qFooter = qCompactOnePage
      ? (useSideBySideSignOff ? compactSideBySideFooter : compactStackedFooter)
      : spaciousFooter;

    const termsFontSize = qFooter.termsFontSize;
    const bodyTextLines = qFooter.bodyTextLines;
    const qSummaryH = qFooter.summaryH;
    const qTermsStep = qFooter.termsStep;
    const qBankStep = qFooter.bankStep;
    const qFooterReserve = qFooter.footerReserve;
    const keepOnSinglePage =
      qCount <= 10 && (spaciousFitsOnePage || (qCompactOnePage && qFooterReserve <= usablePageHeight * 0.72));

    const drawHeader = (isContinuation: boolean = false) => {
      // Starting vertical coordinate below the physical letterhead header
      const startContentY = topMarginPt;

      // 1. Centered QUOTATION Title
      const titleText = 'QUOTATION';
      const titleSize = 15;
      const titleWidth = fontBold.widthOfTextAtSize(titleText, titleSize);
      const titleX = (width - titleWidth) / 2;
      const titleY = startContentY + 6;

      page.drawText(titleText, {
        x: titleX,
        y: toPdfY(titleY),
        size: titleSize,
        font: fontBold,
        color: rgb(0, 0, 0),
      });
      page.drawLine({
        start: { x: titleX, y: toPdfY(titleY + 3) },
        end: { x: titleX + titleWidth, y: toPdfY(titleY + 3) },
        thickness: 1,
        color: rgb(0, 0, 0),
      });

      if (!isContinuation) {
        // 2. Top Right: Quotation No & Date (fitted strictly inside right margin)
        const metaX = rightX - 160;
        const qNo = quotation.quotation_number || 'VS-QT-001';
        this.drawFittedCellText({
          page,
          text: `Quotation No ${qNo}`,
          colLeftX: metaX,
          colRightX: rightX,
          y: toPdfY(startContentY + (qCompactOnePage ? 24 : 28)),
          font: fontBold,
          baseSize: 9.5,
          minSize: 5.5,
          align: 'left',
          padX: 0,
        });
        this.drawFittedCellText({
          page,
          text: `Date: ${formatDate(quotation.quotation_date)}`,
          colLeftX: metaX,
          colRightX: rightX,
          y: toPdfY(startContentY + (qCompactOnePage ? 36 : 42)),
          font: fontRegular,
          baseSize: 9.5,
          minSize: 6.0,
          align: 'left',
          padX: 0,
        });

        // 3. Top Left: Recipient Block (To,)
        page.drawText('To,', {
          x: leftX,
          y: toPdfY(startContentY + (qCompactOnePage ? 26 : 32)),
          size: 9.5,
          font: fontBold,
          color: rgb(0, 0, 0),
        });

        const addrLineStep = qCompactOnePage ? 10 : 12;
        const customerWidth = Math.min(tableWidth * 0.58, metaX - leftX - 18);
        const customerStartY = startContentY + (qCompactOnePage ? 38 : 46);
        let custOffset = customerStartY;
        const customerLines = this.wrapTextLines(quotation.customer_name || 'Customer', customerWidth, fontBold, 9.5);
        for (const line of customerLines) {
          page.drawText(line, { x: leftX, y: toPdfY(custOffset), size: 9.5, font: fontBold, color: rgb(0, 0, 0) });
          custOffset += addrLineStep;
        }

        if (quotation.billing_address) {
          const addressLines = quotation.billing_address
            .split(/[\r\n]+/)
            .flatMap((line) => this.wrapTextLines(line.trim(), customerWidth, fontRegular, 8.5))
            .filter(Boolean);
          for (const line of addressLines) {
            page.drawText(line, { x: leftX, y: toPdfY(custOffset), size: 8.5, font: fontRegular, color: rgb(0, 0, 0) });
            custOffset += addrLineStep;
          }
        }

        if (quotation.customer_gstin) {
          for (const line of this.wrapTextLines(`GSTIN: ${quotation.customer_gstin}`, customerWidth, fontBold, 8.5)) {
            page.drawText(line, { x: leftX, y: toPdfY(custOffset), size: 8.5, font: fontBold, color: rgb(0, 0, 0) });
            custOffset += addrLineStep;
          }
        }

        // 4. Salutation & Formal Opening follow the complete, wrapped recipient block.
        const salutationY = Math.max(custOffset + (qCompactOnePage ? 3 : 6), startContentY + (qCompactOnePage ? 64 : 76));
        const salutation = quotation.salutation || 'Dear Sir,';
        const salutationLines = this.wrapTextLines(salutation, tableWidth, fontBold, 9.5);
        salutationLines.forEach((line, index) => {
          page.drawText(line, { x: leftX, y: toPdfY(salutationY + index * 11), size: 9.5, font: fontBold, color: rgb(0, 0, 0) });
        });

        const openingText =
          quotation.opening_text ||
          'With the reference to your enquiry, we are herewith quoting our lowest and best possible prices of the following.';
        const openingSize = 8.5;
        const openingLineStep = qCompactOnePage ? 10 : 11;
        const openingLines = this.wrapTextLines(openingText, tableWidth, fontRegular, openingSize);
        let openingY = salutationY + salutationLines.length * 11 + (qCompactOnePage ? 2 : 3);
        for (const line of openingLines) {
          page.drawText(line, { x: leftX, y: toPdfY(openingY), size: openingSize, font: fontRegular, color: rgb(0.1, 0.1, 0.1) });
          openingY += openingLineStep;
        }
        return openingY + (qCompactOnePage ? 2 : 5);
      }

      return startContentY + 24;
    };

    const drawTableHeader = (startY: number) => {
      const headerH = 24;
      // Pure crisp transparent background (remove any gray/color shading)

      let curColX = leftX;
      for (const c of cols) {
        let lines: string[] = [c.name];
        if (c.name === 'Base rate') {
          lines = ['Base', 'rate'];
        } else if (c.name === 'Total Amount') {
          lines = ['Total', 'Amount'];
        } else if (c.name === 'Taxable Amount') {
          lines = ['Taxable', 'Amount'];
        } else if (c.name === 'GST Amount') {
          lines = ['GST', 'Amount'];
        } else if (c.name === 'IGST Amount') {
          lines = ['IGST', 'Amount'];
        } else if (c.name === 'CGST %') {
          lines = ['CGST', '%'];
        } else if (c.name === 'CGST Amt') {
          lines = ['CGST', 'Amt'];
        } else if (c.name === 'SGST %') {
          lines = ['SGST', '%'];
        } else if (c.name === 'SGST Amt') {
          lines = ['SGST', 'Amt'];
        }

        if (lines.length === 2) {
          const fontSize = 7.5;
          const w1 = fontBold.widthOfTextAtSize(lines[0], fontSize);
          const w2 = fontBold.widthOfTextAtSize(lines[1], fontSize);
          page.drawText(lines[0], {
            x: curColX + (c.width - w1) / 2,
            y: toPdfY(startY + 10),
            size: fontSize,
            font: fontBold,
            color: rgb(0, 0, 0),
          });
          page.drawText(lines[1], {
            x: curColX + (c.width - w2) / 2,
            y: toPdfY(startY + 19),
            size: fontSize,
            font: fontBold,
            color: rgb(0, 0, 0),
          });
        } else {
          let fontSize = 7.5;
          let textW = fontBold.widthOfTextAtSize(lines[0], fontSize);
          while (textW > c.width - 6 && fontSize > 5.5) {
            fontSize -= 0.5;
            textW = fontBold.widthOfTextAtSize(lines[0], fontSize);
          }
          let textX = curColX + (c.width - textW) / 2;
          if (textX < curColX + 2) textX = curColX + 2;

          page.drawText(lines[0], {
            x: textX,
            y: toPdfY(startY + 15),
            size: fontSize,
            font: fontBold,
            color: rgb(0, 0, 0),
          });
        }
        curColX += c.width;
      }

      // Outer & Divider Lines: Solid black with uniform 0.75 thickness (no blur)
      page.drawLine({ start: { x: leftX, y: toPdfY(startY) }, end: { x: rightX, y: toPdfY(startY) }, thickness: 0.75, color: rgb(0, 0, 0) });
      page.drawLine({ start: { x: leftX, y: toPdfY(startY + headerH) }, end: { x: rightX, y: toPdfY(startY + headerH) }, thickness: 0.75, color: rgb(0, 0, 0) });

      let divX = leftX;
      page.drawLine({ start: { x: leftX, y: toPdfY(startY) }, end: { x: leftX, y: toPdfY(startY + headerH) }, thickness: 0.75, color: rgb(0, 0, 0) });
      for (const c of cols) {
        divX += c.width;
        page.drawLine({ start: { x: divX, y: toPdfY(startY) }, end: { x: divX, y: toPdfY(startY + headerH) }, thickness: 0.75, color: rgb(0, 0, 0) });
      }

      return startY + headerH;
    };

    let currentY = drawHeader(false);
    currentY = drawTableHeader(currentY);

    // Render Table Items with Multi-line Wrapping
    const splitTextToLines = (text: string, maxWidth: number, font: any, size: number): string[] =>
      this.wrapTextLines(text, maxWidth, font, size);

    const qPage1AvailableBodyH =
      keepOnSinglePage
        ? height - bottomMarginPt - qFooterReserve - currentY - 4
        : height - bottomMarginPt - 14 - currentY;

    const { preset: qPreset, rows: qPrecomputedRows } = PdfEngine.selectAdaptiveRowPreset({
      items: qItems,
      maxWidth: descColWidth - 8,
      availablePage1Height: qPage1AvailableBodyH,
      fontBold,
      fontRegular,
    });

    let qPageNumber = 1;
    let qItemsOnPage = 0;

    for (let i = 0; i < qItems.length; i++) {
      const it = qItems[i];
      const { wrappedLines, rowHeight } = qPrecomputedRows[i];

      const qMaxBottomYForItems =
        keepOnSinglePage
          ? height - bottomMarginPt - qFooterReserve
          : height - bottomMarginPt - 14;
      const qOverflowsPage = !keepOnSinglePage && currentY + rowHeight > qMaxBottomYForItems && qItemsOnPage > 0;

      // Check remaining space against bottom margin clearance
      if (qOverflowsPage) {
        // Close table on current page before breaking to next page
        page.drawLine({
          start: { x: leftX, y: toPdfY(currentY) },
          end: { x: rightX, y: toPdfY(currentY) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });
        this.drawContinuedNotice({
          page,
          rightX,
          y: toPdfY(currentY + 11),
          font: fontBold,
          label: 'QUOTATION (Continued)',
          size: 7.5,
        });
        page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
        if (hasBgOverlay && activeBgTemplate) {
          await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
        }
        currentY = drawHeader(true);
        currentY = drawTableHeader(currentY);
        qPageNumber++;
        qItemsOnPage = 0;
      }

      const rowStartY = currentY;
      const qTextBaseOffset = Math.max(qPreset.textBaseOffset - 1, 5.0);

      // Draw Cells
      let colX = leftX;
      cols.forEach((c) => {
        if (c.name === 'Description of Goods') {
          let lineY = rowStartY + qTextBaseOffset;
          for (const wl of wrappedLines) {
            page.drawText(wl.text, {
              x: colX + 4,
              y: toPdfY(lineY),
              size: wl.size,
              font: wl.isTitle ? fontBold : fontRegular,
              color: wl.isTitle ? rgb(0, 0, 0) : rgb(0.25, 0.25, 0.25),
            });
            lineY += wl.isTitle ? qPreset.titleAdv : qPreset.descAdv;
          }
        } else {
          let cellText = '';
          if (c.name === 'Sl.No') {
            cellText = (i + 1).toString() + '.';
          } else if (c.name === 'Units') {
            cellText = it.units || (Number(it.quantity) < 10 ? `0${it.quantity}` : `${it.quantity}`);
          } else if (c.name === 'Base rate') {
            cellText = formatAmt(it.base_rate || it.rate);
          } else if (c.name === 'Taxable Amount') {
            cellText = formatAmt(it.taxable_amount || it.taxable_value);
          } else if (c.name === 'GST %') {
            cellText = Number(it.gst_rate || 0).toString();
          } else if (c.name === 'GST Amount') {
            cellText = formatAmt(it.gst_amount || it.total_tax);
          } else if (c.name === 'IGST %') {
            cellText = Number(it.igst_rate || it.gst_rate || 0).toString();
          } else if (c.name === 'IGST Amount') {
            const igstAmt = Number(it.igst_amount || 0) > 0 ? it.igst_amount : (it.gst_amount || it.total_tax);
            cellText = formatAmt(igstAmt);
          } else if (c.name === 'CGST %') {
            const halfRate = Number(it.cgst_rate || 0) > 0 ? Number(it.cgst_rate) : Number(it.gst_rate || 0) / 2;
            cellText = halfRate.toString();
          } else if (c.name === 'CGST Amt') {
            const cgstAmt = Number(it.cgst_amount || 0) > 0
              ? it.cgst_amount
              : new Decimal(it.gst_amount || it.total_tax || 0).div(2).toFixed(2);
            cellText = formatAmt(cgstAmt);
          } else if (c.name === 'SGST %') {
            const halfRate = Number(it.sgst_rate || 0) > 0 ? Number(it.sgst_rate) : Number(it.gst_rate || 0) / 2;
            cellText = halfRate.toString();
          } else if (c.name === 'SGST Amt') {
            const sgstAmt = Number(it.sgst_amount || 0) > 0
              ? it.sgst_amount
              : new Decimal(it.gst_amount || it.total_tax || 0).div(2).toFixed(2);
            cellText = formatAmt(sgstAmt);
          } else if (c.name === 'Total Amount') {
            cellText = formatAmt(it.total_amount || it.line_total);
          }

          this.drawFittedCellText({
            page,
            text: cellText,
            colLeftX: colX,
            colRightX: colX + c.width,
            y: toPdfY(rowStartY + qTextBaseOffset + 1.5),
            font: fontRegular,
            baseSize: qPreset.cellFontSize,
            align: (c.align as 'left' | 'center' | 'right') || 'left',
            padX: 4,
          });
        }

        colX += c.width;
      });

      // Vertical Cell Dividers (Crisp solid black lines; in-between row bottom lines are omitted per requirement)
      let rDivX = leftX;
      page.drawLine({ start: { x: leftX, y: toPdfY(rowStartY) }, end: { x: leftX, y: toPdfY(rowStartY + rowHeight) }, thickness: 0.75, color: rgb(0, 0, 0) });
      for (const c of cols) {
        rDivX += c.width;
        page.drawLine({ start: { x: rDivX, y: toPdfY(rowStartY) }, end: { x: rDivX, y: toPdfY(rowStartY + rowHeight) }, thickness: 0.75, color: rgb(0, 0, 0) });
      }
      page.drawLine({ start: { x: rightX, y: toPdfY(rowStartY) }, end: { x: rightX, y: toPdfY(rowStartY + rowHeight) }, thickness: 0.75, color: rgb(0, 0, 0) });

      currentY += rowHeight;
      qItemsOnPage++;
    }

    // Close bottom of items table with solid horizontal line before summary totals
    page.drawLine({
      start: { x: leftX, y: toPdfY(currentY) },
      end: { x: rightX, y: toPdfY(currentY) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    // Check space for Summary Totals & Terms
    const totalsPreCheckH = keepOnSinglePage ? 0 : (qFooter.totalsH + qFooter.gstH);
    if (!keepOnSinglePage && currentY + totalsPreCheckH > height - bottomMarginPt) {
      page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
      if (hasBgOverlay && activeBgTemplate) {
        await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
      }
      currentY = topMarginPt + 20;
    }

    // Totals Rows (TOTAL, Round Off, Grand Total)
    const totalsColsSpanWidth = cols.slice(0, cols.length - 1).reduce((acc, c) => acc + c.width, 0);
    const dividerX = leftX + totalsColsSpanWidth;

    // TOTAL row = sum of all products' Total Amount (Taxable Amount + GST Amount)
    let productsTotalDec = new Decimal(0);
    if (quotation.items && quotation.items.length > 0) {
      for (const it of quotation.items) {
        const itemLineTotal =
          it.total_amount ||
          it.line_total ||
          new Decimal(it.taxable_amount || it.taxable_value || 0)
            .add(new Decimal(it.gst_amount || it.total_tax || 0))
            .toFixed(2);
        productsTotalDec = productsTotalDec.add(new Decimal(itemLineTotal || 0));
      }
    } else {
      productsTotalDec = new Decimal(quotation.total_taxable_value || quotation.subtotal || 0).add(
        new Decimal(quotation.total_tax || quotation.gst_total || 0)
      );
    }

    const totalOfAllProducts = productsTotalDec.toFixed(2);
    const roundOffDec = new Decimal(quotation.round_off || 0);
    const roundOffVal = roundOffDec.toFixed(2);
    // Grand Total = Total Amount of all products + Round Off
    const grandTotalVal = productsTotalDec.add(roundOffDec).toFixed(2);

    const summaryRows = [
      { label: 'TOTAL', val: formatAmt(totalOfAllProducts), isBold: true },
      { label: 'Round Off', val: formatAmt(roundOffVal), isBold: true },
      { label: 'Grand Total', val: formatAmt(grandTotalVal), isBold: true },
    ];

    const sH = qSummaryH;
    const totalsBlockStartY = currentY;
    const totalBlockH = sH * summaryRows.length;
    const sumLabelSize = qCompactOnePage ? 8 : 8.5;
    const sumTextOffset = qCompactOnePage ? 9.5 : 11.5;

    // 1. Draw labels in left merged cell and values in right column (no horizontal lines in left cell)
    summaryRows.forEach((s, idx) => {
      const rowY = totalsBlockStartY + idx * sH;

      // Label right-aligned inside the left merged cell (against dividerX - 6)
      const labelW = fontBold.widthOfTextAtSize(s.label, sumLabelSize);
      page.drawText(s.label, {
        x: dividerX - labelW - 6,
        y: toPdfY(rowY + sumTextOffset),
        size: sumLabelSize,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      // Amount right-aligned inside the right column (fitted strictly within [dividerX, rightX])
      this.drawFittedCellText({
        page,
        text: s.val,
        colLeftX: dividerX,
        colRightX: rightX,
        y: toPdfY(rowY + sumTextOffset),
        font: fontBold,
        baseSize: sumLabelSize,
        align: 'right',
        padX: 4,
      });

      // Horizontal divider for the right amounts column ONLY (between rows 0-1 and 1-2)
      if (idx < summaryRows.length - 1) {
        page.drawLine({
          start: { x: dividerX, y: toPdfY(rowY + sH) },
          end: { x: rightX, y: toPdfY(rowY + sH) },
          thickness: 0.75,
          color: rgb(0, 0, 0),
        });
      }
    });

    // 2. Vertical borders for the totals block
    // Left outer border
    page.drawLine({
      start: { x: leftX, y: toPdfY(totalsBlockStartY) },
      end: { x: leftX, y: toPdfY(totalsBlockStartY + totalBlockH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });
    // Middle vertical divider separating left merged cell from right amounts column
    page.drawLine({
      start: { x: dividerX, y: toPdfY(totalsBlockStartY) },
      end: { x: dividerX, y: toPdfY(totalsBlockStartY + totalBlockH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });
    // Right outer border
    page.drawLine({
      start: { x: rightX, y: toPdfY(totalsBlockStartY) },
      end: { x: rightX, y: toPdfY(totalsBlockStartY + totalBlockH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    // 3. Full-width horizontal bottom border closing the entire table
    page.drawLine({
      start: { x: leftX, y: toPdfY(totalsBlockStartY + totalBlockH) },
      end: { x: rightX, y: toPdfY(totalsBlockStartY + totalBlockH) },
      thickness: 0.75,
      color: rgb(0, 0, 0),
    });

    currentY = totalsBlockStartY + totalBlockH;

    // 4. Company GST Number line placed directly below the table's bottom border matching the screenshot (GST format only)
    if (isGst) {
      const companyGstin = (
        options.company?.gstin ||
        options.branch?.gstin ||
        (quotation as any).company_gstin ||
        ''
      ).trim();
      // Prioritize Company Details state (options.company?.state) as explicitly configured by the user
      const stateInitials = getStateInitials(
        options.company?.state || options.branch?.state || (quotation as any).company_state || (quotation as any).state,
        options.company?.state_code || options.branch?.state_code,
        companyGstin
      );
      const gstPrefix = `${stateInitials}-GST Number :`;
      const gstLine = companyGstin ? `${gstPrefix} ${companyGstin}` : `${gstPrefix} `;

      // Spacing: cleanly below table bottom line
      currentY += qFooter.gstGapBefore;

      page.drawText(gstLine, {
        x: leftX,
        y: toPdfY(currentY),
        size: qCompactOnePage ? 8.5 : 9.5,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      currentY += qFooter.gstGapAfter;
    } else {
      currentY += qFooter.gstH;
    }

    // Check space for Terms & Conditions Block
    if (!keepOnSinglePage && currentY + Math.min(qFooter.termsH, 110) > height - bottomMarginPt) {
      page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
      if (hasBgOverlay && activeBgTemplate) {
        await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
      }
      currentY = topMarginPt + 20;
    }

    // Terms & Conditions Block - Fully dynamic from quotation terms / company default terms
    const termsY = currentY;
    const termsHdrSize = qFooter.termsHdrSize;
    const termsHeaderLines = qFooter.termsHeaderLines;
    let itemTermsY = termsY;
    for (const headerLine of termsHeaderLines) {
      page.drawText(headerLine, { x: leftX, y: toPdfY(itemTermsY), size: termsHdrSize, font: fontBold, color: rgb(0, 0, 0) });
      const headerTextW = fontBold.widthOfTextAtSize(headerLine, termsHdrSize);
      page.drawLine({ start: { x: leftX, y: toPdfY(itemTermsY + 2) }, end: { x: leftX + headerTextW, y: toPdfY(itemTermsY + 2) }, thickness: 1, color: rgb(0, 0, 0) });
      itemTermsY += qTermsStep;
    }
    itemTermsY += qFooter.termsAfterHdrGap;
    for (const tLine of bodyTextLines) {
      // Check page boundary for long terms (when not guaranteed single-page)
      if (!keepOnSinglePage && itemTermsY + 14 > height - bottomMarginPt - (qCompactOnePage ? 30 : 50)) {
        page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
        if (hasBgOverlay && activeBgTemplate) {
          await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
        }
        itemTermsY = topMarginPt + 20;
      }
      page.drawText(tLine, {
        x: leftX + 16,
        y: toPdfY(itemTermsY),
        size: termsFontSize,
        font: fontRegular,
        color: rgb(0, 0, 0),
      });
      itemTermsY += qTermsStep;
    }

    // Courtesy line
    let courtesyY = itemTermsY + qFooter.courtesyGapBefore;

    const closingSize = qFooter.closingSize;
    const closingLineStep = qFooter.closingLineStep;
    const closingLines = qFooter.closingLines;
    const bankFontSize = qFooter.bankFontSize;
    const colonX = qFooter.colonX;
    const bankDetailLines = qFooter.bankDetailLines;
    const bankRowsHeight = qFooter.bankRowsHeight;
    const qSignGapY = qFooter.signGapY;
    const qSignFontSize = qFooter.signFontSize;
    const closingToBankGap = qFooter.closingToBankGap;
    const bankAndSignH = qFooter.sideBySideSignOff
      ? Math.max(bankRowsHeight, qSignGapY + 16)
      : bankRowsHeight + qFooter.signOffsetAfterBank + qSignGapY + 12;
    const totalFooterHeight = closingLines.length * closingLineStep + closingToBankGap + bankAndSignH;
    if (!keepOnSinglePage && courtesyY + totalFooterHeight > height - bottomMarginPt) {
      page = pdfDoc.addPage([pageWidthPt, pageHeightPt]);
      if (hasBgOverlay && activeBgTemplate) {
        await this.drawLetterheadBackground(pdfDoc, page, activeBgTemplate);
      }
      courtesyY = topMarginPt + 20;
    }

    closingLines.forEach((line, index) => {
      page.drawText(line, { x: leftX, y: toPdfY(courtesyY + index * closingLineStep), size: closingSize, font: fontRegular, color: rgb(0, 0, 0) });
    });
    const bankStartY = courtesyY + closingLines.length * closingLineStep + closingToBankGap;
    let bankItemY = bankStartY;

    for (const bItem of bankDetailLines) {
      page.drawText(`${bItem.label} :`, {
        x: leftX,
        y: toPdfY(bankItemY),
        size: bankFontSize,
        font: fontBold,
        color: rgb(0, 0, 0),
      });

      if (bItem.lines.length) {
        for (let lineIndex = 0; lineIndex < bItem.lines.length; lineIndex++) {
          page.drawText(bItem.lines[lineIndex], {
            x: colonX,
            y: toPdfY(bankItemY + lineIndex * qBankStep),
            size: bankFontSize,
            font: fontRegular,
            color: rgb(0, 0, 0),
          });
        }
      }

      bankItemY += Math.max(1, bItem.lines.length) * qBankStep;
    }

    // Sign-Off Block
    // In spacious mode: positioned below bank details on the right.
    // In tight compact mode (sideBySideSignOff): aligned cleanly alongside bank details on the right to fit on 1 page.
    let signY = qFooter.sideBySideSignOff
      ? bankStartY
      : bankItemY + qFooter.signOffsetAfterBank;
    if (signY + qSignGapY + 12 > height - bottomMarginPt) {
      signY = Math.max(courtesyY + 16, height - bottomMarginPt - qSignGapY - 8);
    }

    await this.drawYoursTrulySignOff({
      pdfDoc,
      page,
      fontRegular,
      fontBold,
      toPdfY,
      signY,
      minLeftX: qFooter.sideBySideSignOff ? leftX + 265 : leftX + 180,
      rightAlignX: rightX - 5,
      forCompanyText,
      yoursSize: qSignFontSize,
      companySize: qSignFontSize,
      gapY: qSignGapY,
      stampTemplate: options.stampTemplate,
      stampOffsetY: qCompactOnePage ? 14 : 18,
    });

    return await pdfDoc.save();
  }

  /**
   * Generates a vector-accurate PDF for Quotations
   */
  static async generateQuotationPdf(quotation: Quotation, options: PdfGenerationOptions): Promise<Uint8Array> {
    const templateId = options.template?.id || quotation.letterhead_template_id || '';
    const hasCustomFile = Boolean(
      options.template?.file_path &&
      fs.existsSync(options.template.file_path) &&
      !templateId.startsWith('builtin-')
    );

    if (hasCustomFile) {
      const adaptedInvoice: any = {
        ...quotation,
        document_type: 'QUOTATION',
        invoice_number: quotation.quotation_number,
        invoice_date: quotation.quotation_date,
        due_date: quotation.valid_until_date,
        paid_amount: '0.00',
        balance_amount: quotation.grand_total,
        items: quotation.items.map((it: any) => ({
          ...it,
          item_name: it.item_name || 'Item',
          hsn_or_sac: it.hsn_or_sac || '',
          quantity: it.quantity,
          unit: it.unit || 'NOS',
          rate: it.rate,
          discount_percentage: it.discount_percentage || '0.00',
          discount_amount: it.discount_amount || '0.00',
          gst_rate: it.gst_rate || '18.00',
          taxable_value: it.taxable_value,
          total_tax: it.total_tax,
          line_total: it.line_total,
        })),
      };
      return this.generateInvoicePdf(adaptedInvoice, options);
    }

    const isNonGst = templateId === 'builtin-varun-nogst';
    return this.generateVarunQuotationPdf(quotation, options, !isNonGst);
  }
}
