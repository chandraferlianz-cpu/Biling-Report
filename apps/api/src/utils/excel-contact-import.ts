import ExcelJS from 'exceljs';

export type MatchType = 'EXACT' | 'REVERSED_OR_ALIAS' | 'DUSUN_PLUS_NAME' | 'UNIQUE_NAME';
export type MatchConfidence = 'HIGH' | 'MEDIUM';

export interface ParsedExcelContactRow {
  rowNumber: number;
  excelName: string;
  pppoeHint: string | null;
  rawPhone: string;
  cleanedPhone: string | null;
  phoneNote: string | null;
  address: string | null;
}

export interface MikrotikCustomerCandidate {
  id: string;
  customerCode: string;
  fullName: string;
  pppoeUsername: string;
  phoneWa: string;
  address: string;
  status: string;
  routerName: string;
  areaPop: string;
}

export interface MatchedContactPreview {
  customerId: string;
  customerCode: string;
  pppoeUsername: string;
  routerName: string;
  areaPop: string;
  status: string;
  excelRowNumber: number;
  excelName: string;
  matchType: MatchType;
  confidence: MatchConfidence;
  matchReason: string;
  currentPhoneWa: string;
  newPhoneWa: string | null;
  phoneNote: string | null;
  phoneChanged: boolean;
  currentAddress: string;
  newAddress: string | null;
  addressChanged: boolean;
  hasChanges: boolean;
}

export interface UnmatchedExcelRowPreview {
  excelRowNumber: number;
  excelName: string;
  cleanedPhone: string | null;
  address: string | null;
  reason: string;
}

export interface ContactImportPreviewResult {
  sheetName: string;
  totalExcelRows: number;
  totalActiveMikrotikCustomers: number;
  matchedCount: number;
  changedCount: number;
  unmatchedCount: number;
  matched: MatchedContactPreview[];
  unmatched: UnmatchedExcelRowPreview[];
}

const INVISIBLE_CHARS_RE = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;

/**
 * Common spelling/abbreviation aliases used between Excel sheets and MikroTik PPPoE usernames.
 */
const TOKEN_ALIASES: Record<string, string> = {
  gurit: 'gurid',
  slegi: 'selegi',
  shaar: 'sahar',
  warung: 'wr',
  wrg: 'wr',
  mbrumbun: 'brumbun',
  semampir: 'mampir',
  semampirejo: 'mampir',
  mamapir: 'mampir',
  munungrejo: 'munung',
  lamongrejo: 'lamongrejo',
  pasarlegi: 'selegi',
  drujugurid: 'gurid',
  kedungjero: 'duri',
};

const LOCATION_STOPWORDS = new Set([
  'dsn',
  'dusun',
  'ds',
  'desa',
  'kec',
  'kecamatan',
  'kab',
  'kabupaten',
  'perumahan',
  'perum',
  'rt',
  'rw',
  'jl',
  'jalan',
  'blok',
  'no',
  'lamongan',
  'jawatimur',
  'jatim',
  'indonesia',
  'kidul',
  'lor',
  'wetan',
  'etan',
  'kulon',
  'barat',
  'timur',
  'utara',
  'selatan',
  'tengah',
]);

function cellToString(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (part && typeof part === 'object' ? String((part as Record<string, unknown>).text ?? '') : ''))
        .join('');
    }
    if ('result' in obj && obj.result !== undefined && obj.result !== null) {
      return cellToString(obj.result);
    }
    if ('text' in obj && obj.text !== undefined && obj.text !== null) {
      return String(obj.text);
    }
  }
  return String(value);
}

export function cleanAddress(raw: string): string | null {
  const cleaned = raw.replace(INVISIBLE_CHARS_RE, '').replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === '-' || cleaned === '0') return null;
  return cleaned;
}

/**
 * Clean & normalize Indonesian WhatsApp/phone numbers to `08...` format.
 * Automatically removes invisible Unicode bidi markers and fixes missing-`8` typos like `6213...` -> `0813...`.
 */
export function cleanIndonesianPhone(raw: string): { phone: string | null; note: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { phone: null, note: null };

  const hadInvisible = INVISIBLE_CHARS_RE.test(trimmed);
  const digits = trimmed.replace(/\D/g, '');
  if (!digits || digits === '0') {
    return { phone: null, note: 'Nomor kosong/tidak valid' };
  }

  let normalized = digits;
  let note: string | null = hadInvisible ? 'Karakter tak terlihat dibersihkan' : null;

  if (normalized.startsWith('6208')) {
    normalized = normalized.slice(2);
  } else if (normalized.startsWith('628')) {
    normalized = `0${normalized.slice(2)}`;
  } else if (
    normalized.startsWith('62') &&
    normalized.length >= 11 &&
    normalized.length <= 14 &&
    /^62(1[1-9]|2[1-3]|3[1-38]|5[1-35-9]|7[78]|8[1-9]|9[5-9])/.test(normalized)
  ) {
    // Classic Indonesian input typo: "6213..." instead of "62813..." (missing "8" after "62")
    normalized = `08${normalized.slice(2)}`;
    note = `Perbaikan typo otomatis (${digits} → ${normalized})`;
  } else if (normalized.startsWith('8') && normalized.length >= 9 && normalized.length <= 13) {
    normalized = `0${normalized}`;
  }

  if (normalized === '081200000000') {
    return { phone: null, note: 'Nomor placeholder default diabaikan' };
  }

  if (normalized.length < 9 || normalized.length > 15) {
    return { phone: null, note: `Panjang nomor tidak valid (${normalized.length} digit)` };
  }

  return { phone: normalized, note };
}

function canonicalToken(token: string): string {
  const lower = token.toLowerCase();
  return TOKEN_ALIASES[lower] ?? lower;
}

function tokenize(text: string): string[] {
  return text
    .replace(INVISIBLE_CHARS_RE, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

function canonicalTokens(text: string): string[] {
  return tokenize(text).map(canonicalToken);
}

function compactKey(text: string): string {
  return text.replace(INVISIBLE_CHARS_RE, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function sortedSignature(tokens: string[]): string {
  return [...tokens].sort().join('|');
}

function extractLocationTokens(address: string | null): { dusun: string[]; desa: string[] } {
  if (!address) return { dusun: [], desa: [] };
  const dusun = new Set<string>();
  const desa = new Set<string>();

  const dsnMatch = /\b(?:dsn|dusun)\.?\s*([^,;]+)/i.exec(address);
  if (dsnMatch && dsnMatch[1]) {
    for (const tok of tokenize(dsnMatch[1])) {
      if (tok.length >= 3 && !LOCATION_STOPWORDS.has(tok)) {
        dusun.add(canonicalToken(tok));
      }
    }
  }

  const dsMatch = /\b(?:ds|desa)\.?\s*([^,;]+)/i.exec(address);
  if (dsMatch && dsMatch[1]) {
    for (const tok of tokenize(dsMatch[1])) {
      if (tok.length >= 3 && !LOCATION_STOPWORDS.has(tok)) {
        desa.add(canonicalToken(tok));
      }
    }
  }

  // Fallback for short free-text addresses like "Ngimbang Lamongan Jawatimur"
  if (dusun.size === 0 && desa.size === 0) {
    for (const tok of tokenize(address)) {
      if (tok.length >= 4 && !LOCATION_STOPWORDS.has(tok)) {
        desa.add(canonicalToken(tok));
      }
    }
  }

  return { dusun: [...dusun], desa: [...desa] };
}

function findHeaderColumn(headers: Map<number, string>, candidates: string[]): number | null {
  for (const cand of candidates) {
    for (const [col, header] of headers.entries()) {
      if (header === cand) return col;
    }
  }
  for (const cand of candidates) {
    for (const [col, header] of headers.entries()) {
      if (header.includes(cand)) return col;
    }
  }
  return null;
}

export async function parseExcelContacts(buffer: Buffer): Promise<{
  sheetName: string;
  rows: ParsedExcelContactRow[];
}> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as never);

  if (wb.worksheets.length === 0) {
    throw new Error('File Excel tidak memiliki worksheet.');
  }

  const mainSheet =
    wb.worksheets.find((ws) => /pelanggan|customer|client/i.test(ws.name)) ?? wb.worksheets[0];

  // Optional LANGGANAN sheet mapping customer_id -> account_username
  const subSheet = wb.worksheets.find(
    (ws) => ws !== mainSheet && /langganan|subscription|pppoe/i.test(ws.name),
  );
  const pppoeByCustomerId = new Map<string, string>();
  if (subSheet) {
    const subHeaders = new Map<number, string>();
    subSheet.getRow(1).eachCell((cell, col) => {
      const val = cellToString(cell.value).trim().toLowerCase();
      if (val) subHeaders.set(col, val);
    });
    const subCustIdCol = findHeaderColumn(subHeaders, ['customer_id', 'pelanggan_id', 'id_pelanggan']);
    const subUserCol = findHeaderColumn(subHeaders, [
      'account_username',
      'pppoe_username',
      'username',
      'pppoe',
    ]);
    if (subCustIdCol && subUserCol) {
      subSheet.eachRow((row, rowNum) => {
        if (rowNum === 1) return;
        const cid = cellToString(row.getCell(subCustIdCol).value).trim();
        const uname = cellToString(row.getCell(subUserCol).value).trim();
        if (cid && uname) {
          pppoeByCustomerId.set(cid, uname);
        }
      });
    }
  }

  // Detect header row (row 1..5)
  let headerRowNum = 1;
  const headers = new Map<number, string>();
  for (let r = 1; r <= Math.min(5, mainSheet.rowCount); r += 1) {
    const temp = new Map<number, string>();
    mainSheet.getRow(r).eachCell((cell, col) => {
      const val = cellToString(cell.value).trim().toLowerCase();
      if (val) temp.set(col, val);
    });
    if (
      findHeaderColumn(temp, [
        'customer_name',
        'account_username',
        'pppoe_username',
        'pppoe',
        'nama_pelanggan',
        'nama',
        'name',
      ])
    ) {
      headerRowNum = r;
      temp.forEach((v, k) => headers.set(k, v));
      break;
    }
  }

  const nameCol = findHeaderColumn(headers, [
    'customer_name',
    'account_username',
    'pppoe_username',
    'pppoe',
    'username',
    'nama_pelanggan',
    'nama',
    'name',
  ]);
  const idCol = findHeaderColumn(headers, ['customer_id', 'id']);
  const phoneCol = findHeaderColumn(headers, [
    'customer_phone',
    'phone_wa',
    'no_wa',
    'no_telp',
    'no_hp',
    'phone',
    'whatsapp',
    'telepon',
    'telp',
    'wa',
    'hp',
  ]);
  const addressCol = findHeaderColumn(headers, [
    'customer_address',
    'alamat_lengkap',
    'alamat',
    'address',
  ]);

  if (!nameCol) {
    throw new Error(
      `Kolom nama/PPPoE tidak ditemukan pada sheet "${mainSheet.name}". Pastikan baris header memiliki kolom seperti customer_name, pppoe, atau nama.`,
    );
  }
  if (!phoneCol && !addressCol) {
    throw new Error(
      `Kolom nomor telepon/WA atau alamat tidak ditemukan pada sheet "${mainSheet.name}".`,
    );
  }

  const rows: ParsedExcelContactRow[] = [];
  mainSheet.eachRow((row, rowNumber) => {
    if (rowNumber <= headerRowNum) return;

    const excelName = cellToString(row.getCell(nameCol).value)
      .replace(INVISIBLE_CHARS_RE, '')
      .trim();
    const rawPhone = phoneCol ? cellToString(row.getCell(phoneCol).value).trim() : '';
    const rawAddr = addressCol ? cellToString(row.getCell(addressCol).value) : '';
    const custIdVal = idCol ? cellToString(row.getCell(idCol).value).trim() : '';
    const pppoeHint = custIdVal ? pppoeByCustomerId.get(custIdVal) ?? null : null;

    if (!excelName && !pppoeHint) return;
    const { phone: cleanedPhone, note: phoneNote } = cleanIndonesianPhone(rawPhone);
    const address = cleanAddress(rawAddr);

    // Skip template rows that only have a name with neither phone nor address
    if (!cleanedPhone && !address && !rawPhone) return;

    rows.push({
      rowNumber,
      excelName: excelName || pppoeHint || '',
      pppoeHint,
      rawPhone,
      cleanedPhone,
      phoneNote,
      address,
    });
  });

  return { sheetName: mainSheet.name, rows };
}

interface PreparedCustomer {
  raw: MikrotikCustomerCandidate;
  compact: string;
  tokens: string[];
  canonical: string[];
  sortedSig: string;
}

interface PreparedExcelRow {
  raw: ParsedExcelContactRow;
  candidates: string[]; // primary name + optional pppoeHint
  dusunTokens: string[];
  desaTokens: string[];
}

export function matchExcelContactsToMikrotik(
  sheetName: string,
  excelRows: ParsedExcelContactRow[],
  customers: MikrotikCustomerCandidate[],
): ContactImportPreviewResult {
  const preparedCustomers: PreparedCustomer[] = customers.map((c) => {
    const tokens = tokenize(c.pppoeUsername);
    const canonical = tokens.map(canonicalToken);
    return {
      raw: c,
      compact: compactKey(c.pppoeUsername),
      tokens,
      canonical,
      sortedSig: sortedSignature(canonical),
    };
  });

  // Collect all known dusun/location tokens across Excel + customer prefixes so Tier 4 never cross-matches villages
  const knownLocationTokens = new Set<string>();
  const preparedExcel: PreparedExcelRow[] = excelRows.map((row) => {
    const { dusun, desa } = extractLocationTokens(row.address);
    dusun.forEach((t) => knownLocationTokens.add(t));
    desa.forEach((t) => knownLocationTokens.add(t));

    const candSet = new Set<string>();
    if (row.excelName) candSet.add(row.excelName);
    if (row.pppoeHint) candSet.add(row.pppoeHint);

    return {
      raw: row,
      candidates: [...candSet],
      dusunTokens: dusun,
      desaTokens: desa,
    };
  });

  // Also add frequent MikroTik prefix tokens (>= 3 customers share the same first token) as known locations
  const prefixCounts = new Map<string, number>();
  for (const c of preparedCustomers) {
    if (c.canonical.length >= 2) {
      const first = c.canonical[0];
      prefixCounts.set(first, (prefixCounts.get(first) ?? 0) + 1);
    }
  }
  for (const [tok, count] of prefixCounts.entries()) {
    if (count >= 3) knownLocationTokens.add(tok);
  }

  const matchedByCustomerId = new Map<
    string,
    {
      excel: PreparedExcelRow;
      customer: PreparedCustomer;
      matchType: MatchType;
      confidence: MatchConfidence;
      matchReason: string;
    }
  >();
  const matchedExcelIndices = new Set<number>();

  function claimMatch(
    excelIdx: number,
    customer: PreparedCustomer,
    matchType: MatchType,
    confidence: MatchConfidence,
    matchReason: string,
  ): boolean {
    if (matchedExcelIndices.has(excelIdx) || matchedByCustomerId.has(customer.raw.id)) {
      return false;
    }
    matchedExcelIndices.add(excelIdx);
    matchedByCustomerId.set(customer.raw.id, {
      excel: preparedExcel[excelIdx],
      customer,
      matchType,
      confidence,
      matchReason,
    });
    return true;
  }

  // ---- TIER 1: EXACT (case/separator insensitive) ----
  for (let i = 0; i < preparedExcel.length; i += 1) {
    const row = preparedExcel[i];
    let found: PreparedCustomer | undefined;

    for (const cand of row.candidates) {
      const candCompact = compactKey(cand);
      const candTokStr = tokenize(cand).join('-');
      found = preparedCustomers.find(
        (c) =>
          !matchedByCustomerId.has(c.raw.id) &&
          (c.compact === candCompact || c.tokens.join('-') === candTokStr),
      );
      if (found) break;
    }

    if (found) {
      claimMatch(i, found, 'EXACT', 'HIGH', 'Nama PPPoE cocok persis');
    }
  }

  // ---- TIER 2: REVERSED ORDER OR VILLAGE ALIAS / DUSUN-SUB ----
  for (let i = 0; i < preparedExcel.length; i += 1) {
    if (matchedExcelIndices.has(i)) continue;
    const row = preparedExcel[i];

    let found: { customer: PreparedCustomer; reason: string } | null = null;

    for (const cand of row.candidates) {
      const cToks = canonicalTokens(cand);
      if (cToks.length === 0) continue;
      const sig = sortedSignature(cToks);

      // 2a. Exact canonical token set (any order, handles Sawen-Tatak <-> tatak-sawen & Gurit-Vivi <-> gurid-vivi)
      const direct = preparedCustomers.find(
        (c) => !matchedByCustomerId.has(c.raw.id) && c.sortedSig === sig,
      );
      if (direct) {
        found = { customer: direct, reason: 'Cocok urutan terbalik / ejaan dusun' };
        break;
      }

      // 2b. Compact canonical match (handles Ud_Bjbkanyar <-> ud-bjb-kanyar)
      const candCanonCompact = cToks.join('');
      const compactMatch = preparedCustomers.find(
        (c) => !matchedByCustomerId.has(c.raw.id) && c.canonical.join('') === candCanonCompact,
      );
      if (compactMatch) {
        found = { customer: compactMatch, reason: 'Cocok normalisasi ejaan' };
        break;
      }

      // 2c. Multi-token dusun substitution from address (e.g. Tambar-Warung-Sederhana + Dsn. Tambar Dukuan -> dukuan-wr-sederhana)
      if (cToks.length >= 2 && row.dusunTokens.length >= 2) {
        for (const dTok of row.dusunTokens) {
          if (cToks.includes(dTok)) {
            for (const altDusun of row.dusunTokens) {
              if (altDusun === dTok) continue;
              const swapped = cToks.map((t) => (t === dTok ? altDusun : t));
              const swappedSig = sortedSignature(swapped);
              const altMatch = preparedCustomers.find(
                (c) => !matchedByCustomerId.has(c.raw.id) && c.sortedSig === swappedSig,
              );
              if (altMatch) {
                found = {
                  customer: altMatch,
                  reason: `Cocok via dusun alamat (${dTok} → ${altDusun})`,
                };
                break;
              }
            }
          }
          if (found) break;
        }
      }
      if (found) break;
    }

    if (found) {
      claimMatch(i, found.customer, 'REVERSED_OR_ALIAS', 'HIGH', found.reason);
    }
  }

  // ---- TIER 3: SINGLE-WORD EXCEL NAME + DUSUN/DESA FROM ADDRESS ----
  for (let i = 0; i < preparedExcel.length; i += 1) {
    if (matchedExcelIndices.has(i)) continue;
    const row = preparedExcel[i];
    const baseToks = canonicalTokens(row.raw.excelName);
    if (baseToks.length !== 1) continue;

    const nameTok = baseToks[0];
    if (nameTok.length < 2) continue;

    let found: { customer: PreparedCustomer; reason: string } | null = null;

    // 3a. Try dusun + name
    for (const dTok of row.dusunTokens) {
      const targetSig = sortedSignature([dTok, nameTok]);
      const match = preparedCustomers.find(
        (c) => !matchedByCustomerId.has(c.raw.id) && c.sortedSig === targetSig,
      );
      if (match) {
        found = { customer: match, reason: `Cocok nama + dusun alamat (${dTok})` };
        break;
      }
    }

    // 3b. Try desa + name (e.g. Rika + Ds. Ngimbang -> ngimbang-rika)
    if (!found) {
      for (const dsTok of row.desaTokens) {
        const targetSig = sortedSignature([dsTok, nameTok]);
        const match = preparedCustomers.find(
          (c) => !matchedByCustomerId.has(c.raw.id) && c.sortedSig === targetSig,
        );
        if (match) {
          found = { customer: match, reason: `Cocok nama + desa alamat (${dsTok})` };
          break;
        }
      }
    }

    if (found) {
      claimMatch(i, found.customer, 'DUSUN_PLUS_NAME', 'HIGH', found.reason);
    }
  }

  // ---- TIER 4: UNIQUE SINGLE-WORD NAME (MEDIUM CONFIDENCE, NO VILLAGE CONFLICT) ----
  for (let i = 0; i < preparedExcel.length; i += 1) {
    if (matchedExcelIndices.has(i)) continue;
    const row = preparedExcel[i];
    const baseToks = canonicalTokens(row.raw.excelName);
    if (baseToks.length !== 1) continue;

    const nameTok = baseToks[0];
    if (nameTok.length < 3 || knownLocationTokens.has(nameTok)) continue;

    const rowLocations = new Set([...row.dusunTokens, ...row.desaTokens]);

    const candidates = preparedCustomers.filter((c) => {
      if (matchedByCustomerId.has(c.raw.id)) return false;
      if (!c.canonical.includes(nameTok)) return false;

      // Reject if MikroTik username explicitly names a DIFFERENT known village/dusun than the Excel address
      if (rowLocations.size > 0) {
        const otherToks = c.canonical.filter((t) => t !== nameTok);
        const mikrotikLocs = otherToks.filter((t) => knownLocationTokens.has(t));
        if (mikrotikLocs.length > 0 && !mikrotikLocs.some((loc) => rowLocations.has(loc))) {
          return false;
        }
      }
      return true;
    });

    if (candidates.length === 1) {
      claimMatch(
        i,
        candidates[0],
        'UNIQUE_NAME',
        'MEDIUM',
        'Cocok nama unik (mohon cek ulang sebelum simpan)',
      );
    }
  }

  const matched: MatchedContactPreview[] = [];
  for (const entry of matchedByCustomerId.values()) {
    const cur = entry.customer.raw;
    const ex = entry.excel.raw;
    const newPhone = ex.cleanedPhone;
    const newAddr = ex.address;
    const phoneChanged = Boolean(newPhone && newPhone !== cur.phoneWa);
    const addressChanged = Boolean(newAddr && newAddr !== cur.address);

    matched.push({
      customerId: cur.id,
      customerCode: cur.customerCode,
      pppoeUsername: cur.pppoeUsername,
      routerName: cur.routerName,
      areaPop: cur.areaPop,
      status: cur.status,
      excelRowNumber: ex.rowNumber,
      excelName: ex.excelName,
      matchType: entry.matchType,
      confidence: entry.confidence,
      matchReason: entry.matchReason,
      currentPhoneWa: cur.phoneWa,
      newPhoneWa: newPhone,
      phoneNote: ex.phoneNote,
      phoneChanged,
      currentAddress: cur.address,
      newAddress: newAddr,
      addressChanged,
      hasChanges: phoneChanged || addressChanged,
    });
  }

  matched.sort((a, b) => {
    if (a.hasChanges !== b.hasChanges) return a.hasChanges ? -1 : 1;
    if (a.confidence !== b.confidence) return a.confidence === 'HIGH' ? -1 : 1;
    return a.pppoeUsername.localeCompare(b.pppoeUsername);
  });

  const unmatched: UnmatchedExcelRowPreview[] = [];
  for (let i = 0; i < preparedExcel.length; i += 1) {
    if (matchedExcelIndices.has(i)) continue;
    const ex = preparedExcel[i].raw;
    unmatched.push({
      excelRowNumber: ex.rowNumber,
      excelName: ex.excelName,
      cleanedPhone: ex.cleanedPhone,
      address: ex.address,
      reason: 'Tidak ditemukan PPPoE aktif yang cocok di MikroTik (dilewati)',
    });
  }

  return {
    sheetName,
    totalExcelRows: excelRows.length,
    totalActiveMikrotikCustomers: customers.length,
    matchedCount: matched.length,
    changedCount: matched.filter((m) => m.hasChanges).length,
    unmatchedCount: unmatched.length,
    matched,
    unmatched,
  };
}
