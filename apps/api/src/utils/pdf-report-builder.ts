import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { Writable } from 'stream';

const PAGE_WIDTH = 595.28;
const PAGE_HEIGHT = 841.89;
const MARGIN_X = 42;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 511.28 pt
const BOTTOM_LIMIT = 776;

const INK = {
  black: '#111111',
  text: '#222222',
  muted: '#555555',
  rule: '#222222',
  border: '#cccccc',
  borderLight: '#e2e2e2',
  headerBg: '#f2f2f2',
  totalBg: '#f5f5f5',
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
    uniqueAssignedUnpaidTotal?: number;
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
  })
    .format(date)
    .split('-');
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
 * Kop surat sederhana & resmi: logo di kiri, info dokumen polos di kanan, garis ganda hitam klasik.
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

  const headerY = 28;
  let leftBottomY = headerY + 46;

  if (logoBuf) {
    doc.image(logoBuf, MARGIN_X, headerY, { width: 122 });
    const subY = headerY + 49;
    doc
      .fillColor(INK.black)
      .font('Helvetica-Bold')
      .fontSize(8)
      .text(isp.name.toUpperCase(), MARGIN_X, subY, { width: 320, lineBreak: false });
    doc
      .fillColor(INK.muted)
      .font('Helvetica')
      .fontSize(7.5)
      .text(`${isp.address} | Telp: ${isp.phone}`, MARGIN_X, subY + 10.5, {
        width: 330,
        lineBreak: false,
        ellipsis: true,
      });
    leftBottomY = subY + 21;
  } else {
    doc
      .fillColor(INK.black)
      .font('Helvetica-Bold')
      .fontSize(13)
      .text(isp.name.toUpperCase(), MARGIN_X, headerY + 2, { width: 320 });
    doc
      .fillColor(INK.muted)
      .font('Helvetica')
      .fontSize(8)
      .text(isp.address, MARGIN_X, headerY + 19, { width: 320 });
    doc.text(`Telp / WA: ${isp.phone}`, MARGIN_X, doc.y + 1, { width: 320 });
    leftBottomY = Math.max(headerY + 46, doc.y + 4);
  }

  // Info dokumen polos rata kanan (tanpa kotak warna)
  const metaW = 165;
  const metaX = PAGE_WIDTH - MARGIN_X - metaW;
  const metaRows: Array<[string, string]> = [
    ['No. Dok', docNumber],
    ['Periode', periodLabel],
    ['Cetak', fmtPrintTimestamp(printedAt)],
    ['Mata Uang', 'IDR (Rupiah)'],
  ];

  let my = headerY + 6;
  for (const [label, val] of metaRows) {
    doc
      .fillColor(INK.muted)
      .font('Helvetica')
      .fontSize(7.5)
      .text(label, metaX, my, { width: 46, lineBreak: false });
    doc
      .fillColor(INK.black)
      .font('Helvetica')
      .fontSize(7.5)
      .text(`: ${val}`, metaX + 46, my, { width: metaW - 46, lineBreak: false, ellipsis: true });
    my += 11.5;
  }

  // Garis kop surat klasik (tebal + tipis hitam)
  const ruleY = Math.max(my + 6, leftBottomY + 6);
  doc
    .strokeColor(INK.rule)
    .lineWidth(1.4)
    .moveTo(MARGIN_X, ruleY)
    .lineTo(PAGE_WIDTH - MARGIN_X, ruleY)
    .stroke();
  doc
    .strokeColor(INK.rule)
    .lineWidth(0.5)
    .moveTo(MARGIN_X, ruleY + 2.6)
    .lineTo(PAGE_WIDTH - MARGIN_X, ruleY + 2.6)
    .stroke();

  // Judul laporan sederhana rata tengah
  const titleY = ruleY + 12;
  doc
    .fillColor(INK.black)
    .font('Helvetica-Bold')
    .fontSize(11.5)
    .text(reportTitle, MARGIN_X, titleY, { width: CONTENT_WIDTH, align: 'center' });
  doc
    .fillColor(INK.muted)
    .font('Helvetica')
    .fontSize(8.5)
    .text(reportSubtitle, MARGIN_X, titleY + 15, { width: CONTENT_WIDTH, align: 'center' });

  return titleY + 34;
}

/**
 * Header halaman lanjutan polos & minimalis.
 */
function drawContinuationHeader(
  doc: PDFKit.PDFDocument,
  ispName: string,
  docNumber: string,
  periodLabel: string,
): number {
  doc
    .fillColor(INK.black)
    .font('Helvetica-Bold')
    .fontSize(8)
    .text(ispName.toUpperCase(), MARGIN_X, 20, { width: 250, lineBreak: false });
  doc
    .fillColor(INK.muted)
    .font('Helvetica')
    .fontSize(7.8)
    .text(`${docNumber} — Periode ${periodLabel}`, MARGIN_X + 220, 20, {
      width: CONTENT_WIDTH - 220,
      align: 'right',
      lineBreak: false,
    });
  doc
    .strokeColor(INK.border)
    .lineWidth(0.6)
    .moveTo(MARGIN_X, 32)
    .lineTo(PAGE_WIDTH - MARGIN_X, 32)
    .stroke();

  return 42;
}

/**
 * Baris ringkasan polos bergaya spreadsheet (tanpa kartu warna / sudut melengkung).
 */
function drawPlainSummaryStrip(
  doc: PDFKit.PDFDocument,
  startY: number,
  items: Array<{ label: string; value: string; note: string }>,
): number {
  const colW = CONTENT_WIDTH / items.length;
  const rowH = 42;

  doc
    .strokeColor(INK.border)
    .lineWidth(0.6)
    .rect(MARGIN_X, startY, CONTENT_WIDTH, rowH)
    .stroke();

  items.forEach((item, idx) => {
    const cx = MARGIN_X + idx * colW;
    if (idx > 0) {
      doc
        .strokeColor(INK.border)
        .lineWidth(0.5)
        .moveTo(cx, startY)
        .lineTo(cx, startY + rowH)
        .stroke();
    }

    doc
      .fillColor(INK.muted)
      .font('Helvetica')
      .fontSize(7)
      .text(item.label, cx + 7, startY + 6, { width: colW - 14, lineBreak: false, ellipsis: true });
    doc
      .fillColor(INK.black)
      .font('Helvetica-Bold')
      .fontSize(10)
      .text(item.value, cx + 7, startY + 17, { width: colW - 14, lineBreak: false, ellipsis: true });
    doc
      .fillColor(INK.muted)
      .font('Helvetica')
      .fontSize(6.8)
      .text(item.note, cx + 7, startY + 30.5, { width: colW - 14, lineBreak: false, ellipsis: true });
  });

  return startY + rowH + 14;
}

/**
 * Judul bagian polos (tanpa hiasan/ikon warna).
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

  doc
    .fillColor(INK.black)
    .font('Helvetica-Bold')
    .fontSize(9.2)
    .text(title, MARGIN_X, currY, { width: CONTENT_WIDTH });

  return currY + 14;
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
}

/**
 * Tabel pembukuan standar: header abu muda + garis hitam tipis, isi putih bersih, garis ganda pada total.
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
  const headerH = 20;
  const padX = 5;
  const padY = 4;

  const drawHeaderRow = (hy: number) => {
    doc.rect(MARGIN_X, hy, CONTENT_WIDTH, headerH).fill(INK.headerBg);

    // Garis atas & bawah header hitam tipis
    doc
      .strokeColor(INK.rule)
      .lineWidth(0.8)
      .moveTo(MARGIN_X, hy)
      .lineTo(MARGIN_X + CONTENT_WIDTH, hy)
      .stroke();
    doc
      .strokeColor(INK.rule)
      .lineWidth(0.8)
      .moveTo(MARGIN_X, hy + headerH)
      .lineTo(MARGIN_X + CONTENT_WIDTH, hy + headerH)
      .stroke();

    // Garis samping & pemisah kolom header
    doc.strokeColor(INK.border).lineWidth(0.5);
    doc.moveTo(MARGIN_X, hy).lineTo(MARGIN_X, hy + headerH).stroke();
    doc.moveTo(MARGIN_X + CONTENT_WIDTH, hy).lineTo(MARGIN_X + CONTENT_WIDTH, hy + headerH).stroke();

    let x = MARGIN_X;
    columns.forEach((col, cIdx) => {
      if (cIdx > 0) {
        doc.strokeColor(INK.border).lineWidth(0.5).moveTo(x, hy).lineTo(x, hy + headerH).stroke();
      }
      doc
        .fillColor(INK.black)
        .font('Helvetica-Bold')
        .fontSize(7.6)
        .text(col.label, x + padX, hy + 6, {
          width: col.width - padX * 2,
          align: col.align || 'left',
          lineBreak: false,
          ellipsis: true,
        });
      x += col.width;
    });
    return hy + headerH;
  };

  if (y + headerH + 22 > BOTTOM_LIMIT) {
    doc.addPage();
    y = drawContinuationHeader(doc, contCtx.ispName, contCtx.docNumber, contCtx.periodLabel);
  }

  y = drawHeaderRow(y);

  if (rows.length === 0) {
    const emptyH = 22;
    doc
      .strokeColor(INK.border)
      .lineWidth(0.5)
      .rect(MARGIN_X, y, CONTENT_WIDTH, emptyH)
      .stroke();
    doc
      .fillColor(INK.muted)
      .font('Helvetica-Oblique')
      .fontSize(7.8)
      .text(emptyMessage, MARGIN_X + 8, y + 7, {
        width: CONTENT_WIDTH - 16,
        align: 'center',
      });
    return y + emptyH + 12;
  }

  rows.forEach((row) => {
    const fontName = row.bold || row.isSubtotal || row.isGrandTotal ? 'Helvetica-Bold' : 'Helvetica';
    const fontSize = row.isGrandTotal ? 7.9 : 7.6;

    doc.font(fontName).fontSize(fontSize);

    let maxTextH = 9.5;
    columns.forEach((col, cIdx) => {
      const text = row.cells[cIdx] ?? '';
      const h = doc.heightOfString(text, {
        width: Math.max(10, col.width - padX * 2),
        align: col.align || 'left',
      });
      if (h > maxTextH) maxTextH = h;
    });
    const rowH = Math.max(17, Math.ceil(maxTextH + padY * 2));

    if (y + rowH > BOTTOM_LIMIT) {
      doc.addPage();
      y = drawContinuationHeader(doc, contCtx.ispName, contCtx.docNumber, contCtx.periodLabel);
      y = drawHeaderRow(y);
      doc.font(fontName).fontSize(fontSize);
    }

    // Latar putih polos (abu sangat tipis hanya pada Grand Total)
    if (row.isGrandTotal) {
      doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowH).fill(INK.totalBg);
    }

    // Garis kisi tipis standar
    doc.strokeColor(INK.borderLight).lineWidth(0.45);
    doc.rect(MARGIN_X, y, CONTENT_WIDTH, rowH).stroke();

    // Garis tepi kiri & kanan tabel lebih tegas
    doc.strokeColor(INK.border).lineWidth(0.5);
    doc.moveTo(MARGIN_X, y).lineTo(MARGIN_X, y + rowH).stroke();
    doc.moveTo(MARGIN_X + CONTENT_WIDTH, y).lineTo(MARGIN_X + CONTENT_WIDTH, y + rowH).stroke();

    let x = MARGIN_X;
    columns.forEach((col, cIdx) => {
      if (cIdx > 0) {
        doc
          .strokeColor(INK.borderLight)
          .lineWidth(0.45)
          .moveTo(x, y)
          .lineTo(x, y + rowH)
          .stroke();
      }
      const text = row.cells[cIdx] ?? '';
      const extraLeft = row.indentFirst && cIdx === 1 ? 10 : 0;

      doc
        .fillColor(row.bold || row.isSubtotal || row.isGrandTotal ? INK.black : INK.text)
        .font(fontName)
        .fontSize(fontSize)
        .text(text, x + padX + extraLeft, y + padY, {
          width: Math.max(10, col.width - padX * 2 - extraLeft),
          align: col.align || 'left',
        });

      x += col.width;
    });

    if (row.isSubtotal || row.isGrandTotal) {
      doc
        .strokeColor(INK.rule)
        .lineWidth(0.7)
        .moveTo(MARGIN_X, y)
        .lineTo(MARGIN_X + CONTENT_WIDTH, y)
        .stroke();
    }
    if (row.isGrandTotal) {
      doc
        .strokeColor(INK.rule)
        .lineWidth(0.8)
        .moveTo(MARGIN_X, y + rowH)
        .lineTo(MARGIN_X + CONTENT_WIDTH, y + rowH)
        .stroke();
      doc
        .strokeColor(INK.rule)
        .lineWidth(0.8)
        .moveTo(MARGIN_X, y + rowH + 2)
        .lineTo(MARGIN_X + CONTENT_WIDTH, y + rowH + 2)
        .stroke();
      y += 2;
    }

    y += rowH;
  });

  // Garis penutup bawah tabel (lewati jika baris terakhir sudah punya garis ganda total)
  const lastRow = rows[rows.length - 1];
  if (!lastRow?.isGrandTotal) {
    doc
      .strokeColor(INK.border)
      .lineWidth(0.6)
      .moveTo(MARGIN_X, y)
      .lineTo(MARGIN_X + CONTENT_WIDTH, y)
      .stroke();
  }

  return y + 13;
}

/**
 * Blok tanda tangan sederhana standar dokumen kantor Indonesia.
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
  const blockH = 90;
  if (y + blockH > BOTTOM_LIMIT) {
    doc.addPage();
    y = drawContinuationHeader(doc, contCtx.ispName, contCtx.docNumber, contCtx.periodLabel) + 8;
  }

  const colW = 210;
  const leftX = MARGIN_X + 10;
  const rightX = PAGE_WIDTH - MARGIN_X - colW - 10;

  doc
    .fillColor(INK.text)
    .font('Helvetica')
    .fontSize(8)
    .text(params.cityAndDate, rightX, y, { width: colW, align: 'center' });

  const roleY = y + 13;
  doc
    .fillColor(INK.black)
    .font('Helvetica')
    .fontSize(8.2)
    .text(params.leftRole, leftX, roleY, { width: colW, align: 'center' });
  doc.text(params.rightRole, rightX, roleY, { width: colW, align: 'center' });

  const lineY = roleY + 52;
  doc
    .strokeColor(INK.rule)
    .lineWidth(0.6)
    .moveTo(leftX + 24, lineY)
    .lineTo(leftX + colW - 24, lineY)
    .stroke();
  doc
    .moveTo(rightX + 24, lineY)
    .lineTo(rightX + colW - 24, lineY)
    .stroke();

  doc
    .fillColor(INK.black)
    .font('Helvetica-Bold')
    .fontSize(8.2)
    .text(params.leftName, leftX, lineY + 4, { width: colW, align: 'center' });
  doc.text(params.rightName, rightX, lineY + 4, { width: colW, align: 'center' });
}

/**
 * Footer tipis dengan nomor halaman ("Halaman X dari Y").
 */
function stampFooters(doc: PDFKit.PDFDocument, ispName: string, docNumber: string) {
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  for (let i = range.start; i < range.start + totalPages; i += 1) {
    doc.switchToPage(i);
    const prevBottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;

    const footerY = PAGE_HEIGHT - 28;
    doc
      .strokeColor(INK.border)
      .lineWidth(0.5)
      .moveTo(MARGIN_X, footerY - 5)
      .lineTo(PAGE_WIDTH - MARGIN_X, footerY - 5)
      .stroke();

    doc
      .fillColor(INK.muted)
      .font('Helvetica')
      .fontSize(7)
      .text(`${ispName} | ${docNumber}`, MARGIN_X, footerY, { width: 350, lineBreak: false });

    doc
      .fillColor(INK.text)
      .font('Helvetica')
      .fontSize(7.2)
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
      Creator: 'Biling-Report',
    },
  });
  doc.pipe(stream);

  let y = drawLetterhead(doc, {
    isp: input.isp,
    docNumber,
    periodLabel,
    reportTitle: 'LAPORAN KEUANGAN & REKAP PENDAPATAN BULANAN',
    reportSubtitle: `Periode: ${periodLabel}`,
    printedAt,
  });

  const totalRev = input.ownerSummary.totalRevenueAll;
  const netProfit = totalRev - input.totalExpense;
  const marginPct = totalRev > 0 ? Math.round((netProfit / totalRev) * 100) : 0;

  y = drawPlainSummaryStrip(doc, y, [
    {
      label: 'Total Pendapatan',
      value: fmtRp(totalRev),
      note: `${input.ownerSummary.totalCollectedClients} klien (${input.ownerSummary.totalTransactions} tx)`,
    },
    {
      label: 'Total Pengeluaran',
      value: fmtRp(input.totalExpense),
      note: `${input.expenses.length} pos biaya`,
    },
    {
      label: 'Laba / (Rugi) Bersih',
      value: fmtRp(netProfit, true),
      note: `Margin: ${marginPct}%`,
    },
    {
      label: 'Piutang / Tunggakan',
      value: fmtRp(input.totalArrears),
      note: `${input.arrearsInvoiceCount} invoice belum lunas`,
    },
  ]);

  // 1. Ikhtisar Laba Rugi
  y = drawSectionHeading(doc, y, 'I. Ikhtisar Laporan Laba Rugi', contCtx);

  const pnlRows: TableRow[] = [
    { cells: ['4000', 'PENDAPATAN USAHA', ''], bold: true },
    {
      cells: ['4101', 'Pendapatan Tagihan Internet - Tunai Kasir', fmtRp(input.ownerSummary.totalCash)],
      indentFirst: true,
    },
    {
      cells: ['4102', 'Pendapatan Tagihan Internet - Transfer Bank', fmtRp(input.ownerSummary.totalTransfer)],
      indentFirst: true,
    },
    {
      cells: ['4103', 'Pendapatan Tagihan Internet - Payment Gateway Online', fmtRp(input.ownerSummary.totalOnlineGateway)],
      indentFirst: true,
    },
    {
      cells: ['', 'Total Pendapatan Usaha', fmtRp(totalRev)],
      isSubtotal: true,
    },
    { cells: ['5000', 'BEBAN & PENGELUARAN OPERASIONAL', ''], bold: true },
  ];

  const expCats = Object.entries(input.expenseByCategory);
  if (expCats.length === 0) {
    pnlRows.push({
      cells: ['5100', 'Tidak ada beban operasional pada periode ini', fmtRp(0)],
      indentFirst: true,
    });
  } else {
    expCats.forEach(([cat, amt], idx) => {
      pnlRows.push({
        cells: [`510${idx + 1}`, `Beban Operasional - ${cat}`, fmtRp(amt)],
        indentFirst: true,
      });
    });
  }

  pnlRows.push(
    {
      cells: ['', 'Total Beban Operasional', fmtRp(input.totalExpense)],
      isSubtotal: true,
    },
    {
      cells: ['', `LABA / (RUGI) BERSIH PERIODE ${periodLabel.toUpperCase()}`, fmtRp(netProfit, true)],
      isGrandTotal: true,
    },
  );

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'Kode', width: 56, align: 'center' },
      { label: 'Uraian Akun', width: 325, align: 'left' },
      { label: 'Jumlah (IDR)', width: 130.28, align: 'right' },
    ],
    pnlRows,
    contCtx,
  );

  // 2. Rekap Setoran per User / Kolektor
  y = drawSectionHeading(doc, y, 'II. Rekapitulasi Setoran per User / Kolektor', contCtx);

  const userRows: TableRow[] = input.cashiers.map((c, idx) => ({
    cells: [
      String(idx + 1),
      `${c.cashierName} (${c.role})`,
      `${c.collectedClientCount} klien (${c.txCount} tx)`,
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
    const sumUnpaid =
      input.ownerSummary.uniqueAssignedUnpaidTotal ??
      input.cashiers.reduce((s, c) => s + c.assignedUnpaidTotal, 0);
    const sumTx = input.cashiers.reduce((s, c) => s + c.txCount, 0);

    userRows.push({
      cells: [
        '',
        'TOTAL SETORAN SELURUH USER',
        `${input.ownerSummary.totalCollectedClients} klien (${sumTx} tx)`,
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
      { label: 'Nama User', width: 108, align: 'left' },
      { label: 'Di-collect', width: 74, align: 'center' },
      { label: 'Tunai', width: 76, align: 'right' },
      { label: 'Transfer', width: 76, align: 'right' },
      { label: 'Total Setoran', width: 80, align: 'right' },
      { label: 'Sisa Binaan', width: 73.28, align: 'right' },
    ],
    userRows,
    contCtx,
    'Belum ada data setoran user / kolektor pada periode ini.',
  );

  // 3. Rincian Kas Masuk
  y = drawSectionHeading(
    doc,
    y,
    `III. Rincian Buku Kas Masuk (${input.payments.length} Transaksi)`,
    contCtx,
  );

  const payRows: TableRow[] = input.payments.map((p, idx) => ({
    cells: [
      String(idx + 1),
      fmtDateShort(p.paidAt),
      p.invoiceNo,
      `${p.customerName} (${p.pppoeUsername})`,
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
      { label: 'Tanggal', width: 54, align: 'center' },
      { label: 'No. Invoice', width: 96, align: 'left' },
      { label: 'Pelanggan / PPPoE', width: 132, align: 'left' },
      { label: 'Metode', width: 52, align: 'center' },
      { label: 'Kasir', width: 68, align: 'left' },
      { label: 'Nominal', width: 85.28, align: 'right' },
    ],
    payRows,
    contCtx,
    'Belum ada transaksi pembayaran masuk pada periode ini.',
  );

  // 4. Rincian Pengeluaran
  y = drawSectionHeading(
    doc,
    y,
    `IV. Rincian Pengeluaran Operasional (${input.expenses.length} Pos)`,
    contCtx,
  );

  const expRows: TableRow[] = input.expenses.map((e, idx) => ({
    cells: [String(idx + 1), fmtDateShort(e.expenseDate), e.category, e.description, fmtRp(e.amount)],
  }));

  if (expRows.length > 0) {
    expRows.push({
      cells: ['', '', '', 'TOTAL PENGELUARAN OPERASIONAL', fmtRp(input.totalExpense)],
      isGrandTotal: true,
    });
  }

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'No', width: 24, align: 'center' },
      { label: 'Tanggal', width: 62, align: 'center' },
      { label: 'Kategori', width: 86, align: 'left' },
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
      leftRole: 'Disiapkan Oleh,',
      leftName: '( Admin Keuangan / Billing )',
      rightRole: 'Mengetahui & Menyetujui,',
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
  const userCode =
    input.user.name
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
      Title: `Laporan Setoran ${input.user.name} - ${periodLabel}`,
      Author: input.isp.name,
      Creator: 'Biling-Report',
    },
  });
  doc.pipe(stream);

  let y = drawLetterhead(doc, {
    isp: input.isp,
    docNumber,
    periodLabel,
    reportTitle: 'LAPORAN PERTANGGUNGJAWABAN & SETORAN KOLEKTOR',
    reportSubtitle: `User: ${input.user.name} (${input.user.role}) | Periode: ${periodLabel}`,
    printedAt,
  });

  y = drawPlainSummaryStrip(doc, y, [
    {
      label: 'Klien Di-collect',
      value: `${input.summary.collectedClientCount} Klien`,
      note: `${input.summary.txCount} transaksi`,
    },
    {
      label: 'Total Setoran',
      value: fmtRp(input.summary.grandTotal),
      note: `Periode ${periodLabel}`,
    },
    {
      label: 'Tunai / Transfer',
      value: fmtRp(input.summary.cashTotal),
      note: `Transfer: ${fmtRp(input.summary.transferTotal)}`,
    },
    {
      label: 'Sisa Belum Tertagih',
      value: fmtRp(input.summary.assignedUnpaidTotal),
      note:
        input.summary.assignedCustomerCount > 0
          ? `${input.summary.assignedPaidCount}/${input.summary.assignedCustomerCount} binaan lunas (${input.summary.collectionRate}%)`
          : 'Kolektor umum',
    },
  ]);

  // 1. Ringkasan Setoran
  y = drawSectionHeading(doc, y, 'I. Ringkasan Pertanggungjawaban Setoran', contCtx);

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
    },
  ];

  y = drawAccountingTable(
    doc,
    y,
    [
      { label: 'No', width: 28, align: 'center' },
      { label: 'Keterangan', width: 318, align: 'left' },
      { label: 'Jumlah / Nilai', width: 165.28, align: 'right' },
    ],
    summaryRows,
    contCtx,
  );

  // 2. Detail Daftar Klien Sudah Di-collect
  y = drawSectionHeading(
    doc,
    y,
    `II. Daftar Klien yang Sudah Di-collect (${input.paymentsReceived.length} Transaksi)`,
    contCtx,
  );

  const collectedRows: TableRow[] = input.paymentsReceived.map((p, idx) => ({
    cells: [
      String(idx + 1),
      fmtDateShort(p.paidAt),
      p.invoiceNo,
      `${p.customerName} (${p.pppoeUsername})`,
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
      { label: 'Tanggal', width: 56, align: 'center' },
      { label: 'No. Invoice', width: 96, align: 'left' },
      { label: 'Nama Klien / PPPoE', width: 140, align: 'left' },
      { label: 'Paket', width: 56, align: 'center' },
      { label: 'Metode', width: 54, align: 'center' },
      { label: 'Nominal', width: 85.28, align: 'right' },
    ],
    collectedRows,
    contCtx,
    `Belum ada klien yang di-collect oleh ${input.user.name} pada periode ${periodLabel}.`,
  );

  // 3. Klien Binaan Belum Bayar (jika ada)
  if (input.unpaidAssigned.length > 0) {
    y = drawSectionHeading(
      doc,
      y,
      `III. Daftar Klien Binaan Belum Bayar (${input.unpaidAssigned.length} Klien)`,
      contCtx,
    );

    const unpaidRows: TableRow[] = input.unpaidAssigned.map((c, idx) => ({
      cells: [
        String(idx + 1),
        `${c.fullName} (${c.pppoeUsername})`,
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
    });

    y = drawAccountingTable(
      doc,
      y,
      [
        { label: 'No', width: 24, align: 'center' },
        { label: 'Nama Klien / PPPoE', width: 174, align: 'left' },
        { label: 'Paket', width: 64, align: 'center' },
        { label: 'Status', width: 76, align: 'center' },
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
