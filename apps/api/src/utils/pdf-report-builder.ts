import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { Writable } from 'stream';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 40;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 515.28 pt
const BOTTOM_LIMIT = 776;

const COLORS = {
  navy: '#0f2942',
  navyMid: '#1e3a5f',
  teal: '#0088cc',
  tealSoft: '#f0f9ff',
  brandOrange: '#f04e23',
  slateDark: '#0f172a',
  slateText: '#334155',
  slateMuted: '#64748b',
  border: '#cbd5e1',
  borderLight: '#e2e8f0',
  zebra: '#f8fafc',
  totalBg: '#eef2f6',
  emerald: '#047857',
  emeraldSoft: '#ecfdf5',
  rose: '#be123c',
  roseSoft: '#fff1f2',
  amber: '#b45309',
  amberSoft: '#fffbeb',
  white: '#ffffff',
};

let cachedLogoBuffer: Buffer | null | undefined;

function getOfficialLogoBuffer(): Buffer | null {
  if (cachedLogoBuffer !== undefined) return cachedLogoBuffer;
  const candidates = [
    path.resolve(__dirname, '../../assets/logo.png'),
    path.resolve(__dirname, '../../../assets/logo.png'),
    path.resolve(process.cwd(), 'assets/logo.png'),
    path.resolve(process.cwd(), 'apps/api/assets/logo.png'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        cachedLogoBuffer = fs.readFileSync(p);
        return cachedLogoBuffer;
      }
    } catch {
      // try next path
    }
  }
  cachedLogoBuffer = null;
  return null;
}

const METHOD_SHORT: Record<string, string> = {
  CASH: 'Tunai',
  BANK_TRANSFER: 'Transfer',
  PG_QRIS: 'QRIS',
  PG_VA: 'VA Online',
  PG_EWALLET: 'E-Wallet',
};

const MONTH_FULL = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

export interface IspLetterheadInfo {
  name: string;
  phone: string;
  address: string;
}

export interface OwnerRecapPdfInput {
  isp: IspLetterheadInfo;
  month: number;
  year: number;
  ownerSummary: {
    totalRevenueAll: number;
    totalCash: number;
    totalTransfer: number;
    totalOnlineGateway: number;
    totalCollectedClients: number;
    totalTransactions: number;
    staffCount: number;
  };
  totalExpense: number;
  totalArrears: number;
  arrearsInvoiceCount: number;
  expenseByCategory: Record<string, number>;
  cashiers: Array<{
    cashierName: string;
    role: string;
    collectedClientCount: number;
    txCount: number;
    cashTotal: number;
    transferTotal: number;
    grandTotal: number;
    assignedUnpaidTotal: number;
  }>;
  payments: Array<{
    paidAt: Date;
    invoiceNo: string;
    customerName: string;
    pppoeUsername: string;
    method: string;
    actorName: string;
    amount: number;
  }>;
  expenses: Array<{
    expenseDate: Date;
    category: string;
    description: string;
    amount: number;
  }>;
}

export interface PerUserPdfInput {
  isp: IspLetterheadInfo;
  month: number;
  year: number;
  user: {
    name: string;
    email: string;
    role: string;
  };
  summary: {
    assignedCustomerCount: number;
    assignedTargetTotal: number;
    assignedPaidCount: number;
    assignedUnpaidCount: number;
    assignedPaidTotal: number;
    assignedUnpaidTotal: number;
    collectionRate: number;
    collectedClientCount: number;
    cashTotal: number;
    transferTotal: number;
    txCount: number;
    grandTotal: number;
  };
  paymentsReceived: Array<{
    paidAt: Date | string;
    paymentNo: string;
    invoiceNo: string;
    customerName: string;
    pppoeUsername: string;
    packageName: string;
    period: string;
    method: string;
    amount: number;
  }>;
  unpaidAssigned: Array<{
    fullName: string;
    pppoeUsername: string;
    packageName: string;
    invoiceStatus: string;
    totalAmount: number;
    remaining: number;
  }>;
}

function fmtRp(amount: number, accountingNegative = false): string {
  const num = Math.round(Number(amount || 0));
  const abs = Math.abs(num).toLocaleString('id-ID');
  if (num < 0) {
    return accountingNegative ? `(Rp ${abs})` : `-Rp ${abs}`;
  }
  return `Rp ${abs}`;
}

function fmtDateShort(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yy = d.getFullYear();
  return `${dd}/${mm}/${yy}`;
}

function fmtDateLongIndo(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date).split('-');
  const y = Number(parts[0]);
  const m = Number(parts[1]);
  const d = Number(parts[2]);
  return `${d} ${MONTH_FULL[m - 1]} ${y}`;
}

function fmtPrintTimestamp(date: Date): string {
  const formatted = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatted.replace(',', '').replace(/\./g, ':')} WIB`;
}

/**
 * Draws a crisp vector corporate emblem (dark navy rounded badge with teal fiber-signal arcs & "G" monogram).
 */
function drawCorporateLogo(doc: PDFKit.PDFDocument, x: number, y: number, size = 44) {
  doc.save();

  // Outer rounded navy badge
  doc.roundedRect(x, y, size, size, 9).fill(COLORS.navy);

  // Subtle teal top-right accent corner arc
  doc
    .save()
    .roundedRect(x, y, size, size, 9)
    .clip();
  doc.circle(x + size - 4, y + 6, size * 0.48).fillOpacity(0.22).fill(COLORS.teal);
  doc.restore();

  // Signal wave arcs (wireless/ISP motif using quadratic curves)
  const cx = x + size * 0.5;
  doc
    .strokeColor(COLORS.teal)
    .lineWidth(1.8)
    .lineCap('round');
  doc
    .moveTo(cx - 12, y + 13)
    .quadraticCurveTo(cx, y + 4, cx + 12, y + 13)
    .stroke();
  doc
    .moveTo(cx - 7.5, y + 17)
    .quadraticCurveTo(cx, y + 11, cx + 7.5, y + 17)
    .stroke();

  // Bold white monogram letter in center-bottom
  doc
    .fillColor(COLORS.white)
    .font('Helvetica-Bold')
    .fontSize(17)
    .text('G', x, y + 20, { width: size, align: 'center', lineBreak: false });

  // Small teal indicator dot
  doc.circle(cx, y + 18, 2).fill('#2dd4bf');

  doc.restore();
}

/**
 * Draws the formal Indonesian accounting Kop Surat (letterhead) + document metadata box + title.
 */
function drawLetterhead(
  doc: PDFKit.PDFDocument,
  params: {
    isp: IspLetterheadInfo;
    docNumber: string;
    periodLabel: string;
    reportTitle: string;
    reportSubtitle: string;
    printedAt: Date;
  },
): number {
  const { isp, docNumber, periodLabel, reportTitle, reportSubtitle, printedAt } = params;
  const logoBuf = getOfficialLogoBuffer();

  // Top decorative tri-tone brand bar across full page width (Navy + Brand Blue + Brand Orange)
  doc.rect(0, 0, PAGE_WIDTH, 6.5).fill(COLORS.navy);
  doc.rect(0, 6.5, PAGE_WIDTH * 0.72, 2.4).fill(COLORS.teal);
  doc.rect(PAGE_WIDTH * 0.72, 6.5, PAGE_WIDTH * 0.28, 2.4).fill(COLORS.brandOrange);

  const headerY = 18;
  let leftBottomY = headerY + 54;

  if (logoBuf) {
    // Official horizontal wordmark logo (1783x682 -> ~146x56 pt)
    doc.image(logoBuf, MARGIN_X - 2, headerY, { width: 152 });

    const subY = headerY + 57;
    doc
      .fillColor(COLORS.slateDark)
      .font('Helvetica-Bold')
      .fontSize(7.6)
      .text(isp.name.toUpperCase(), MARGIN_X, subY, { width: 330, lineBreak: false });
    doc
      .fillColor(COLORS.slateMuted)
      .font('Helvetica')
      .fontSize(7.5)
      .text(`${isp.address}  •  Telp / WA: ${isp.phone}`, MARGIN_X, subY + 10.5, {
        width: 335,
        lineBreak: false,
        ellipsis: true,
      });
    leftBottomY = subY + 21;
  } else {
    drawCorporateLogo(doc, MARGIN_X, headerY + 4, 46);
    const infoX = MARGIN_X + 56;
    const infoWidth = 285;
    doc
      .fillColor(COLORS.navy)
      .font('Helvetica-Bold')
      .fontSize(13.5)
      .text(isp.name.toUpperCase(), infoX, headerY + 5, { width: infoWidth });
    doc
      .fillColor(COLORS.teal)
      .font('Helvetica-Bold')
      .fontSize(7.8)
      .text('INTERNET SERVICE PROVIDER & BILLING MANAGEMENT', infoX, headerY + 22, {
        width: infoWidth,
        characterSpacing: 0.4,
      });
    doc
      .fillColor(COLORS.slateMuted)
      .font('Helvetica')
      .fontSize(7.8)
      .text(`${isp.address}`, infoX, headerY + 33, { width: infoWidth, lineGap: 1.5 });
    doc.text(`Telp / WhatsApp: ${isp.phone}`, infoX, doc.y + 1, { width: infoWidth });
    leftBottomY = Math.max(headerY + 54, doc.y + 2);
  }

  // Formal Document Control Box (right, SOP Akuntansi style)
  const metaW = 168;
  const metaX = PAGE_WIDTH - MARGIN_X - metaW;
  const metaY = headerY + 6;
  const metaH = 56;
  doc
    .roundedRect(metaX, metaY, metaW, metaH, 4)
    .fillAndStroke('#f8fafc', COLORS.border);

  const metaRows: Array<[string, string]> = [
    ['No. Dok', docNumber],
    ['Periode', periodLabel],
    ['Dicetak', fmtPrintTimestamp(printedAt)],
    ['Mata Uang', 'IDR (Rupiah)'],
  ];
  let my = metaY + 7;
  for (const [label, val] of metaRows) {
    doc
      .fillColor(COLORS.slateMuted)
      .font('Helvetica')
      .fontSize(7.3)
      .text(label, metaX + 8, my, { width: 46, lineBreak: false });
    doc
      .fillColor(COLORS.slateDark)
      .font('Helvetica-Bold')
      .fontSize(7.3)
      .text(`: ${val}`, metaX + 53, my, { width: metaW - 60, lineBreak: false, ellipsis: true });
    my += 11.4;
  }

  // Classic Kop Surat double horizontal rule (Navy + subtle Brand Orange)
  const ruleY = Math.max(metaY + metaH + 10, leftBottomY + 6);
  doc
    .strokeColor(COLORS.navy)
    .lineWidth(1.6)
    .moveTo(MARGIN_X, ruleY)
    .lineTo(PAGE_WIDTH - MARGIN_X, ruleY)
    .stroke();
  doc
    .strokeColor(COLORS.brandOrange)
    .lineWidth(0.75)
    .moveTo(MARGIN_X, ruleY + 3)
    .lineTo(PAGE_WIDTH - MARGIN_X, ruleY + 3)
    .stroke();

  // Report Formal Title Banner
  const titleY = ruleY + 11;
  doc
    .fillColor(COLORS.navy)
    .font('Helvetica-Bold')
    .fontSize(12.3)
    .text(reportTitle, MARGIN_X, titleY, { width: CONTENT_WIDTH, align: 'center' });
  doc
    .fillColor(COLORS.slateMuted)
    .font('Helvetica')
    .fontSize(8.6)
    .text(reportSubtitle, MARGIN_X, titleY + 15.5, { width: CONTENT_WIDTH, align: 'center' });

  return titleY + 33;
}

/**
 * Draws a compact continuation header when a report spans multiple pages.
 */
function drawContinuationHeader(
  doc: PDFKit.PDFDocument,
  ispName: string,
  docNumber: string,
  periodLabel: string,
): number {
  const logoBuf = getOfficialLogoBuffer();

  doc.rect(0, 0, PAGE_WIDTH, 4.5).fill(COLORS.navy);
  doc.rect(0, 4.5, PAGE_WIDTH * 0.72, 1.8).fill(COLORS.teal);
  doc.rect(PAGE_WIDTH * 0.72, 4.5, PAGE_WIDTH * 0.28, 1.8).fill(COLORS.brandOrange);

  if (logoBuf) {
    doc.image(logoBuf, MARGIN_X, 11, { height: 17 });
  } else {
    doc
      .fillColor(COLORS.navy)
      .font('Helvetica-Bold')
      .fontSize(8.5)
      .text(ispName.toUpperCase(), MARGIN_X, 15, { width: 260, lineBreak: false });
  }

  doc
    .fillColor(COLORS.slateMuted)
    .font('Helvetica')
    .fontSize(8)
    .text(`${docNumber}  •  Periode ${periodLabel}`, MARGIN_X + 220, 16, {
      width: CONTENT_WIDTH - 220,
      align: 'right',
      lineBreak: false,
    });
  doc
    .strokeColor(COLORS.border)
    .lineWidth(0.7)
    .moveTo(MARGIN_X, 32)
    .lineTo(PAGE_WIDTH - MARGIN_X, 32)
    .stroke();

  return 41;
}

/**
 * Draws 4 executive KPI boxes side by side.
 */
function drawKpiCards(
  doc: PDFKit.PDFDocument,
  startY: number,
  cards: Array<{
    label: string;
    value: string;
    sub: string;
    accent: string;
    bg: string;
  }>,
): number {
  const gap = 8;
  const cardW = (CONTENT_WIDTH - gap * (cards.length - 1)) / cards.length;
  const cardH = 52;

  cards.forEach((card, idx) => {
    const cx = MARGIN_X + idx * (cardW + gap);
    doc
      .roundedRect(cx, startY, cardW, cardH, 4)
      .fillAndStroke(card.bg, COLORS.borderLight);

    // Top accent bar inside card
    doc.rect(cx, startY, cardW, 3).fill(card.accent);

    doc
      .fillColor(COLORS.slateMuted)
      .font('Helvetica-Bold')
      .fontSize(7)
      .text(card.label.toUpperCase(), cx + 8, startY + 8, {
        width: cardW - 16,
        lineBreak: false,
        ellipsis: true,
      });

    doc
      .fillColor(card.accent)
      .font('Helvetica-Bold')
      .fontSize(11.5)
      .text(card.value, cx + 8, startY + 20, {
        width: cardW - 16,
        lineBreak: false,
        ellipsis: true,
      });

    doc
      .fillColor(COLORS.slateMuted)
      .font('Helvetica')
      .fontSize(7)
      .text(card.sub, cx + 8, startY + 37, {
        width: cardW - 16,
        lineBreak: false,
        ellipsis: true,
      });
  });

  return startY + cardH + 14;
}

/**
 * Draws a formal section heading (e.g. "I. IKHTISAR LAPORAN LABA RUGI").
 */
function drawSectionHeading(
  doc: PDFKit.PDFDocument,
  y: number,
  title: string,
  contCtx: { ispName: string; docNumber: string; periodLabel: string },
): number {
  let currY = y;
  if (currY > BOTTOM_LIMIT - 65) {
    doc.addPage();
    currY = drawContinuationHeader(doc, contCtx.ispName, contCtx.docNumber, contCtx.periodLabel);
  }

  // Left teal accent pill
  doc.rect(MARGIN_X, currY + 1, 3.5, 12).fill(COLORS.teal);
  doc
    .fillColor(COLORS.navy)
    .font('Helvetica-Bold')
    .fontSize(9.5)
    .text(title, MARGIN_X + 9, currY + 2, { width: CONTENT_WIDTH - 10 });

  return currY + 18;
}

interface TableColumn {
  label: string;
  width: number;
  align?: 'left' | 'right' | 'center';
}

interface TableRow {
  cells: string[];
  bold?: boolean;
  isSubtotal?: boolean;
  isGrandTotal?: boolean;
  indentFirst?: boolean;
  textColor?: string;
}

/**
 * Draws a full SOP Akuntansi table with navy headers, hairline grid borders, zebra stripes,
 * automatic page-break header repetition, and double-underline accounting totals.
 */
function drawAccountingTable(
  doc: PDFKit.PDFDocument,
  startY: number,
  columns: TableColumn[],
  rows: TableRow[],
  contCtx: { ispName: string; docNumber: string; periodLabel: string },
  emptyMessage = 'Tidak ada data pada periode ini.',
): number {
  let y = startY;
  const headerH = 21;
  const padX = 5;
  const padY = 4.5;

  const drawHeaderRow = (hy: number) => {
    doc.rect(MARGIN_X, hy, CONTENT_WIDTH, headerH).fill(COLORS.navy);
    let x = MARGIN_X;
    for (const col of columns) {
      doc
        .fillColor(COLORS.white)
        .font('Helvetica-Bold')
        .fontSize(7.6)
        .text(col.label, x + padX, hy + 6.5, {
          width: col.width - padX * 2,
          align: col.align || 'left',
          lineBreak: false,
          ellipsis: true,
        });
      x += col.width;
    }
    return hy + headerH;
  };

  if (y + headerH + 22 > BOTTOM_LIMIT) {
    doc.addPage();
    y = drawContinuationHeader(doc, contCtx.ispName, contCtx.docNumber, contCtx.periodLabel);
  }

  y = drawHeaderRow(y);

  if (rows.length === 0) {
    const emptyH = 24;
    doc
      .rect(MARGIN_X, y, CONTENT_WIDTH, emptyH)
      .fillAndStroke(COLORS.zebra, COLORS.borderLight);
    doc
      .fillColor(COLORS.slateMuted)
      .font('Helvetica-Oblique')
      .fontSize(8)
      .text(emptyMessage, MARGIN_X + 8, y + 8, {
        width: CONTENT_WIDTH - 16,
        align: 'center',
      });
    return y + emptyH + 12;
  }

  rows.forEach((row, rowIdx) => {
    const fontName = row.bold || row.isSubtotal || row.isGrandTotal ? 'Helvetica-Bold' : 'Helvetica';
    const fontSize = row.isGrandTotal ? 8.1 : 7.6;

    doc.font(fontName).fontSize(fontSize);

    // Compute exact dynamic row height based on wrapped cell contents
    let maxTextH = 10;
    columns.forEach((col, cIdx) => {
      const text = row.cells[cIdx] ?? '';
      const h = doc.heightOfString(text, {
        width: Math.max(10, col.width - padX * 2),
        align: col.align || 'left',
      });
      if (h > maxTextH) maxTextH = h;
    });
    const rowH = Math.max(18, Math.ceil(maxTextH + padY * 2));

    if (y + rowH > BOTTOM_LIMIT) {
      doc.addPage();
      y = drawContinuationHeader(doc, contCtx.ispName, contCtx.docNumber, contCtx.periodLabel);
      y = drawHeaderRow(y);
      doc.font(fontName).fontSize(fontSize);
    }

    // Background fill
    if (row.isGrandTotal) {
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowH).fill(COLORS.tealSoft);
    } else if (row.isSubtotal) {
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowH).fill(COLORS.totalBg);
    } else if (rowIdx % 2 === 1) {
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowH).fill(COLORS.zebra);
    } else {
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowH).fill(COLORS.white);
    }

    // Outer & column hairline grid borders
    doc.strokeColor(COLORS.borderLight).lineWidth(0.5);
    doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowH).stroke();

    let x = MARGIN_X;
    columns.forEach((col, cIdx) => {
      if (cIdx > 0) {
        doc
          .strokeColor(COLORS.borderLight)
          .lineWidth(0.45)
          .moveTo(x, y)
          .lineTo(x, y + rowH)
          .stroke();
      }
      const text = row.cells[cIdx] ?? '';
      const extraLeft = row.indentFirst && cIdx === 1 ? 10 : 0;
      const cellColor =
        row.textColor ||
        (row.isGrandTotal ? COLORS.navy : row.isSubtotal ? COLORS.slateDark : COLORS.slateText);

      doc
        .fillColor(cellColor)
        .font(fontName)
        .fontSize(fontSize)
        .text(text, x + padX + extraLeft, y + padY, {
          width: Math.max(10, col.width - padX * 2 - extraLeft),
          align: col.align || 'left',
        });

      x += col.width;
    });

    // Classic accounting top border & double underline on Grand Total row
    if (row.isSubtotal || row.isGrandTotal) {
      doc
        .strokeColor(COLORS.navy)
        .lineWidth(0.8)
        .moveTo(MARGIN_X, y)
        .lineTo(MARGIN_X + CONTENT_WIDTH, y)
        .stroke();
    }
    if (row.isGrandTotal) {
      doc
        .strokeColor(COLORS.navy)
        .lineWidth(0.9)
        .moveTo(MARGIN_X, y + rowH)
        .lineTo(MARGIN_X + CONTENT_WIDTH, y + rowH)
        .stroke();
      doc
        .strokeColor(COLORS.navy)
        .lineWidth(0.9)
        .moveTo(MARGIN_X, y + rowH + 2.2)
        .lineTo(MARGIN_X + CONTENT_WIDTH, y + rowH + 2.2)
        .stroke();
      y += 2.2;
    }

    y += rowH;
  });

  return y + 12;
}

/**
 * Draws the formal Indonesian accounting signature/approval block (Pengesahan / Serah Terima).
 */
function drawSignatureBlock(
  doc: PDFKit.PDFDocument,
  startY: number,
  params: {
    leftRole: string;
    leftName: string;
    rightRole: string;
    rightName: string;
    cityAndDate: string;
  },
  contCtx: { ispName: string; docNumber: string; periodLabel: string },
) {
  let y = startY + 8;
  const blockH = 92;
  if (y + blockH > BOTTOM_LIMIT) {
    doc.addPage();
    y = drawContinuationHeader(doc, contCtx.ispName, contCtx.docNumber, contCtx.periodLabel) + 8;
  }

  const colW = 210;
  const leftX = MARGIN_X + 12;
  const rightX = PAGE_WIDTH - MARGIN_X - colW - 12;

  doc
    .fillColor(COLORS.slateMuted)
    .font('Helvetica')
    .fontSize(8)
    .text(params.cityAndDate, rightX, y, { width: colW, align: 'center' });

  const roleY = y + 13;
  doc
    .fillColor(COLORS.slateDark)
    .font('Helvetica-Bold')
    .fontSize(8.3)
    .text(params.leftRole, leftX, roleY, { width: colW, align: 'center' });
  doc.text(params.rightRole, rightX, roleY, { width: colW, align: 'center' });

  const lineY = roleY + 54;
  doc
    .strokeColor(COLORS.slateDark)
    .lineWidth(0.7)
    .moveTo(leftX + 22, lineY)
    .lineTo(leftX + colW - 22, lineY)
    .stroke();
  doc
    .moveTo(rightX + 22, lineY)
    .lineTo(rightX + colW - 22, lineY)
    .stroke();

  doc
    .fillColor(COLORS.slateDark)
    .font('Helvetica-Bold')
    .fontSize(8.2)
    .text(params.leftName, leftX, lineY + 4, { width: colW, align: 'center' });
  doc.text(params.rightName, rightX, lineY + 4, { width: colW, align: 'center' });
}

/**
 * Stamps consistent running footers with page numbers ("Halaman X dari Y") on every buffered page.
 */
function stampFooters(doc: PDFKit.PDFDocument, ispName: string, docNumber: string) {
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  for (let i = range.start; i < range.start + totalPages; i += 1) {
    doc.switchToPage(i);
    const prevBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    const footerY = PAGE_HEIGHT - 30;
    doc
      .strokeColor(COLORS.border)
      .lineWidth(0.6)
      .moveTo(MARGIN_X, footerY - 6)
      .lineTo(PAGE_WIDTH - MARGIN_X, footerY - 6)
      .stroke();

    doc
      .fillColor(COLORS.slateMuted)
      .font('Helvetica')
      .fontSize(7.2)
      .text(
        `Dokumen resmi dicetak otomatis oleh Biling-Report • ${ispName} (${docNumber})`,
        MARGIN_X,
        footerY,
        { width: 380, lineBreak: false },
      );

    doc
      .fillColor(COLORS.navy)
      .font('Helvetica-Bold')
      .fontSize(7.4)
      .text(`Halaman ${i - range.start + 1} dari ${totalPages}`, PAGE_WIDTH - MARGIN_X - 110, footerY, {
        width: 110,
        align: 'right',
        lineBreak: false,
      });

    doc.page.margins.bottom = prevBottom;
  }
}

export function renderOwnerRecapPdf(input: OwnerRecapPdfInput, stream: Writable): void {
  const printedAt = new Date();
  const periodLabel = `${MONTH_FULL[input.month - 1]} ${input.year}`;
  const docNumber = `LAP-KEU/${input.year}/${String(input.month).padStart(2, '0')}`;
  const contCtx = { ispName: input.isp.name, docNumber, periodLabel };

  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN_X,
    bufferPages: true,
    info: {
      Title: `Laporan Keuangan & Rekap Pendapatan - ${periodLabel}`,
      Author: input.isp.name,
      Creator: 'Biling-Report Accounting Engine',
    },
  });
  doc.pipe(stream);

  let y = drawLetterhead(doc, {
    isp: input.isp,
    docNumber,
    periodLabel,
    reportTitle: 'LAPORAN KEUANGAN & REKAP PENDAPATAN BULANAN',
    reportSubtitle: `Periode Pembukuan: ${periodLabel}  •  Rekapitulasi Seluruh User / Kolektor & Arus Kas`,
    printedAt,
  });

  const totalRev = input.ownerSummary.totalRevenueAll;
  const netProfit = totalRev - input.totalExpense;
  const marginPct = totalRev > 0 ? Math.round((netProfit / totalRev) * 100) : 0;

  y = drawKpiCards(doc, y, [
    {
      label: 'Total Pendapatan',
      value: fmtRp(totalRev),
      sub: `${input.ownerSummary.totalCollectedClients} klien (${input.ownerSummary.totalTransactions} tx)`,
      accent: COLORS.emerald,
      bg: COLORS.emeraldSoft,
    },
    {
      label: 'Total Pengeluaran',
      value: fmtRp(input.totalExpense),
      sub: `${input.expenses.length} pos beban operasional`,
      accent: COLORS.rose,
      bg: COLORS.roseSoft,
    },
    {
      label: 'Laba / (Rugi) Bersih',
      value: fmtRp(netProfit, true),
      sub: `Margin laba bersih: ${marginPct}%`,
      accent: netProfit >= 0 ? COLORS.navy : COLORS.rose,
      bg: '#f1f5f9',
    },
    {
      label: 'Piutang / Tunggakan',
      value: fmtRp(input.totalArrears),
      sub: `${input.arrearsInvoiceCount} invoice belum lunas`,
      accent: COLORS.amber,
      bg: COLORS.amberSoft,
    },
  ]);

  // === BAGIAN I: IKHTISAR LABA RUGI (SOP AKUNTANSI) ===
  y = drawSectionHeading(doc, y, 'I. IKHTISAR LAPORAN LABA RUGI (INCOME STATEMENT)', contCtx);

  const pnlRows: TableRow[] = [
    { cells: ['4000', 'PENDAPATAN USAHA', ''], bold: true },
    {
      cells: ['4101', 'Pendapatan Tagihan Internet — Tunai Kasir', fmtRp(input.ownerSummary.totalCash)],
      indentFirst: true,
    },
    {
      cells: ['4102', 'Pendapatan Tagihan Internet — Transfer Bank', fmtRp(input.ownerSummary.totalTransfer)],
      indentFirst: true,
    },
    {
      cells: ['4103', 'Pendapatan Tagihan Internet — Online Payment Gateway', fmtRp(input.ownerSummary.totalOnlineGateway)],
      indentFirst: true,
    },
    {
      cells: ['', 'TOTAL PENDAPATAN USAHA', fmtRp(totalRev)],
      isSubtotal: true,
      textColor: COLORS.emerald,
    },
    { cells: ['5000', 'BEBAN & PENGELUARAN OPERASIONAL', ''], bold: true },
  ];

  const expCats = Object.entries(input.expenseByCategory);
  if (expCats.length === 0) {
    pnlRows.push({
      cells: ['5100', 'Tidak ada beban operasional tercatat pada periode ini', fmtRp(0)],
      indentFirst: true,
    });
  } else {
    expCats.forEach(([cat, amt], idx) => {
      pnlRows.push({
        cells: [`510${idx + 1}`, `Beban Operasional — ${cat}`, fmtRp(amt)],
        indentFirst: true,
      });
    });
  }

  pnlRows.push(
    {
      cells: ['', 'TOTAL BEBAN OPERASIONAL', fmtRp(input.totalExpense)],
      isSubtotal: true,
      textColor: COLORS.rose,
    },
    {
      cells: ['', `LABA / (RUGI) BERSIH PERIODE ${periodLabel.toUpperCase()} (MARGIN ${marginPct}%)`, fmtRp(netProfit, true)],
      isGrandTotal: true,
      textColor: netProfit >= 0 ? COLORS.navy : COLORS.rose,
    },
  );

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'Kode Akun', width: 62, align: 'center' },
      { label: 'Uraian Pos Akuntansi', width: 323, align: 'left' },
      { label: 'Jumlah (IDR)', width: 130.28, align: 'right' },
    ],
    pnlRows,
    contCtx,
  );

  // === BAGIAN II: REKAP SETORAN & COLLECT PER USER ===
  y = drawSectionHeading(doc, y, 'II. REKAPITULASI SETORAN & COLLECT PER USER / KOLEKTOR', contCtx);

  const userRows: TableRow[] = input.cashiers.map((c, idx) => ({
    cells: [
      String(idx + 1),
      `${c.cashierName}\n(${c.role})`,
      `${c.collectedClientCount} klien\n(${c.txCount} tx)`,
      fmtRp(c.cashTotal),
      fmtRp(c.transferTotal),
      fmtRp(c.grandTotal),
      c.assignedUnpaidTotal > 0 ? fmtRp(c.assignedUnpaidTotal) : '-',
    ],
  }));

  if (userRows.length > 0) {
    const sumCash = input.cashiers.reduce((s, c) => s + c.cashTotal, 0);
    const sumTf = input.cashiers.reduce((s, c) => s + c.transferTotal, 0);
    const sumGrand = input.cashiers.reduce((s, c) => s + c.grandTotal, 0);
    const sumUnpaid = input.cashiers.reduce((s, c) => s + c.assignedUnpaidTotal, 0);
    const sumTx = input.cashiers.reduce((s, c) => s + c.txCount, 0);

    userRows.push({
      cells: [
        '',
        'TOTAL SETORAN SELURUH USER',
        `${input.ownerSummary.totalCollectedClients} klien\n(${sumTx} tx)`,
        fmtRp(sumCash),
        fmtRp(sumTf),
        fmtRp(sumGrand),
        sumUnpaid > 0 ? fmtRp(sumUnpaid) : '-',
      ],
      isGrandTotal: true,
    });
  }

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'No', width: 24, align: 'center' },
      { label: 'Nama User & Role', width: 118, align: 'left' },
      { label: 'Di-collect', width: 54, align: 'center' },
      { label: 'Tunai', width: 80, align: 'right' },
      { label: 'Transfer', width: 80, align: 'right' },
      { label: 'Total Setoran', width: 84, align: 'right' },
      { label: 'Sisa Binaan', width: 75.28, align: 'right' },
    ],
    userRows,
    contCtx,
    'Belum ada data setoran user / kolektor pada periode ini.',
  );

  // === BAGIAN III: RINCIAN BUKU KAS MASUK ===
  y = drawSectionHeading(
    doc,
    y,
    `III. RINCIAN BUKU KAS MASUK / PEMBAYARAN DITERIMA (${input.payments.length} TRANSAKSI)`,
    contCtx,
  );

  const payRows: TableRow[] = input.payments.map((p, idx) => ({
    cells: [
      String(idx + 1),
      fmtDateShort(p.paidAt),
      p.invoiceNo,
      `${p.customerName}\n(${p.pppoeUsername})`,
      METHOD_SHORT[p.method] || p.method,
      p.actorName,
      fmtRp(p.amount),
    ],
  }));

  if (payRows.length > 0) {
    payRows.push({
      cells: ['', '', '', `TOTAL KAS MASUK (${input.payments.length} TRANSAKSI)`, '', '', fmtRp(totalRev)],
      isGrandTotal: true,
    });
  }

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'No', width: 24, align: 'center' },
      { label: 'Tanggal', width: 56, align: 'center' },
      { label: 'No. Invoice', width: 98, align: 'left' },
      { label: 'Pelanggan / PPPoE', width: 128, align: 'left' },
      { label: 'Metode', width: 56, align: 'center' },
      { label: 'User/Kasir', width: 68, align: 'left' },
      { label: 'Nominal', width: 85.28, align: 'right' },
    ],
    payRows,
    contCtx,
    'Belum ada transaksi pembayaran masuk pada periode ini.',
  );

  // === BAGIAN IV: RINCIAN PENGELUARAN OPERASIONAL ===
  y = drawSectionHeading(
    doc,
    y,
    `IV. RINCIAN BEBAN & PENGELUARAN OPERASIONAL (${input.expenses.length} POS)`,
    contCtx,
  );

  const expRows: TableRow[] = input.expenses.map((e, idx) => ({
    cells: [String(idx + 1), fmtDateShort(e.expenseDate), e.category, e.description, fmtRp(e.amount)],
  }));

  if (expRows.length > 0) {
    expRows.push({
      cells: ['', '', '', 'TOTAL PENGELUARAN OPERASIONAL', fmtRp(input.totalExpense)],
      isGrandTotal: true,
      textColor: COLORS.rose,
    });
  }

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'No', width: 24, align: 'center' },
      { label: 'Tanggal', width: 64, align: 'center' },
      { label: 'Kategori', width: 88, align: 'left' },
      { label: 'Uraian Pengeluaran', width: 249, align: 'left' },
      { label: 'Nominal', width: 90.28, align: 'right' },
    ],
    expRows,
    contCtx,
    'Tidak ada catatan pengeluaran operasional pada periode ini.',
  );

  drawSignatureBlock(
    doc,
    y,
    {
      leftRole: 'Disiapkan / Diverifikasi Oleh,',
      leftName: '( Admin Keuangan / Billing )',
      rightRole: `Mengetahui & Menyetujui,`,
      rightName: `( Pimpinan / Owner ${input.isp.name} )`,
      cityAndDate: `Lamongan, ${fmtDateLongIndo(printedAt)}`,
    },
    contCtx,
  );

  stampFooters(doc, input.isp.name, docNumber);
  doc.end();
}

export function renderPerUserPdf(input: PerUserPdfInput, stream: Writable): void {
  const printedAt = new Date();
  const periodLabel = `${MONTH_FULL[input.month - 1]} ${input.year}`;
  const userCode = input.user.name
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, 10) || 'USER';
  const docNumber = `LAP-USR/${userCode}/${input.year}/${String(input.month).padStart(2, '0')}`;
  const contCtx = { ispName: input.isp.name, docNumber, periodLabel };

  const doc = new PDFDocument({
    size: 'A4',
    margin: MARGIN_X,
    bufferPages: true,
    info: {
      Title: `Laporan Collect User ${input.user.name} - ${periodLabel}`,
      Author: input.isp.name,
      Creator: 'Biling-Report Accounting Engine',
    },
  });
  doc.pipe(stream);

  let y = drawLetterhead(doc, {
    isp: input.isp,
    docNumber,
    periodLabel,
    reportTitle: 'LAPORAN PERTANGGUNGJAWABAN & SETORAN KOLEKTOR',
    reportSubtitle: `Akun User: ${input.user.name} (${input.user.role})  •  Periode: ${periodLabel}`,
    printedAt,
  });

  y = drawKpiCards(doc, y, [
    {
      label: 'Klien Sudah Di-collect',
      value: `${input.summary.collectedClientCount} Klien`,
      sub: `${input.summary.txCount} transaksi di-approve`,
      accent: COLORS.teal,
      bg: COLORS.tealSoft,
    },
    {
      label: 'Total Setoran Masuk',
      value: fmtRp(input.summary.grandTotal),
      sub: `Wajib setor periode ${periodLabel}`,
      accent: COLORS.emerald,
      bg: COLORS.emeraldSoft,
    },
    {
      label: 'Tunai / Transfer',
      value: fmtRp(input.summary.cashTotal),
      sub: `Transfer Bank: ${fmtRp(input.summary.transferTotal)}`,
      accent: COLORS.navy,
      bg: '#f1f5f9',
    },
    {
      label: 'Sisa Belum Tertagih',
      value: fmtRp(input.summary.assignedUnpaidTotal),
      sub:
        input.summary.assignedCustomerCount > 0
          ? `${input.summary.assignedPaidCount}/${input.summary.assignedCustomerCount} binaan lunas (${input.summary.collectionRate}%)`
          : 'Akses kolektor umum',
      accent: input.summary.assignedUnpaidTotal > 0 ? COLORS.rose : COLORS.emerald,
      bg: input.summary.assignedUnpaidTotal > 0 ? COLORS.roseSoft : COLORS.emeraldSoft,
    },
  ]);

  // === BAGIAN I: RINGKASAN PERTANGGUNGJAWABAN ===
  y = drawSectionHeading(doc, y, 'I. RINGKASAN PERTANGGUNGJAWABAN SETORAN', contCtx);

  const summaryRows: TableRow[] = [
    { cells: ['1', 'Nama User / Kolektor', `${input.user.name} (${input.user.role})`] },
    { cells: ['2', 'Email Akun', input.user.email] },
    {
      cells: [
        '3',
        'Jumlah Klien Sudah Di-collect',
        `${input.summary.collectedClientCount} klien (${input.summary.txCount} transaksi)`,
      ],
    },
    { cells: ['4', 'Penerimaan Tunai (Cash)', fmtRp(input.summary.cashTotal)] },
    { cells: ['5', 'Penerimaan Transfer Bank', fmtRp(input.summary.transferTotal)] },
    {
      cells: ['', 'TOTAL SETORAN DITERIMA USER INI', fmtRp(input.summary.grandTotal)],
      isGrandTotal: true,
      textColor: COLORS.emerald,
    },
  ];

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'No', width: 28, align: 'center' },
      { label: 'Keterangan Pertanggungjawaban', width: 322, align: 'left' },
      { label: 'Nilai / Jumlah', width: 165.28, align: 'right' },
    ],
    summaryRows,
    contCtx,
  );

  // === BAGIAN II: DETAIL NAMA KLIEN SUDAH DI-COLLECT ===
  y = drawSectionHeading(
    doc,
    y,
    `II. DETAIL DAFTAR KLIEN YANG SUDAH DI-COLLECT (${input.paymentsReceived.length} TRANSAKSI)`,
    contCtx,
  );

  const collectedRows: TableRow[] = input.paymentsReceived.map((p, idx) => ({
    cells: [
      String(idx + 1),
      fmtDateShort(p.paidAt),
      p.invoiceNo,
      `${p.customerName}\n(${p.pppoeUsername})`,
      p.packageName,
      METHOD_SHORT[p.method] || p.method,
      fmtRp(p.amount),
    ],
  }));

  if (collectedRows.length > 0) {
    collectedRows.push({
      cells: [
        '',
        '',
        '',
        `TOTAL COLLECT ${input.user.name.toUpperCase()} (${input.summary.collectedClientCount} KLIEN)`,
        '',
        '',
        fmtRp(input.summary.grandTotal),
      ],
      isGrandTotal: true,
    });
  }

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'No', width: 24, align: 'center' },
      { label: 'Tanggal', width: 58, align: 'center' },
      { label: 'No. Invoice', width: 98, align: 'left' },
      { label: 'Nama Klien & PPPoE', width: 140, align: 'left' },
      { label: 'Paket', width: 56, align: 'center' },
      { label: 'Metode', width: 54, align: 'center' },
      { label: 'Nominal', width: 85.28, align: 'right' },
    ],
    collectedRows,
    contCtx,
    `Belum ada klien yang di-collect oleh ${input.user.name} pada periode ${periodLabel}.`,
  );

  // === BAGIAN III: DAFTAR KLIEN BINAAN BELUM BAYAR (JIKA ADA) ===
  if (input.unpaidAssigned.length > 0) {
    y = drawSectionHeading(
      doc,
      y,
      `III. DAFTAR KLIEN BINAAN BELUM BAYAR / SISA PIUTANG (${input.unpaidAssigned.length} KLIEN)`,
      contCtx,
    );

    const unpaidRows: TableRow[] = input.unpaidAssigned.map((c, idx) => ({
      cells: [
        String(idx + 1),
        `${c.fullName}\n(${c.pppoeUsername})`,
        c.packageName,
        c.invoiceStatus === 'BELUM_TERBIT' ? 'BELUM TERBIT' : c.invoiceStatus,
        fmtRp(c.totalAmount),
        fmtRp(c.remaining),
      ],
    }));

    const totalUnpaidRem = input.unpaidAssigned.reduce((s, c) => s + c.remaining, 0);
    unpaidRows.push({
      cells: [
        '',
        `TOTAL SISA BELUM TERTAGIH (${input.unpaidAssigned.length} KLIEN)`,
        '',
        '',
        '',
        fmtRp(totalUnpaidRem),
      ],
      isGrandTotal: true,
      textColor: COLORS.rose,
    });

    y = drawAccountingTable(
      doc,
      y,
      [
        { label: 'No', width: 24, align: 'center' },
        { label: 'Nama Klien & PPPoE', width: 176, align: 'left' },
        { label: 'Paket', width: 64, align: 'center' },
        { label: 'Status', width: 78, align: 'center' },
        { label: 'Tagihan', width: 86, align: 'right' },
        { label: 'Sisa Piutang', width: 87.28, align: 'right' },
      ],
      unpaidRows,
      contCtx,
    );
  }

  drawSignatureBlock(
    doc,
    y,
    {
      leftRole: 'Yang Menyerahkan (Kolektor / Kasir),',
      leftName: `( ${input.user.name} )`,
      rightRole: 'Yang Menerima & Memverifikasi,',
      rightName: `( Owner / Admin ${input.isp.name} )`,
      cityAndDate: `Lamongan, ${fmtDateLongIndo(printedAt)}`,
    },
    contCtx,
  );

  stampFooters(doc, input.isp.name, docNumber);
  doc.end();
}
