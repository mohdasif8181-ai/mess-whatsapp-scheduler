import { normalizePhone } from "@/lib/scheduler/model";

export type ImportedContact = {
  name: string;
  phone: string;
};

export type ImportResult = {
  contacts: ImportedContact[];
  skipped: number;
  truncated: boolean;
};

const MAX_CONTACTS = 1000;
const PHONE_HEADER = /phone|mobile|cell|whatsapp|telegram|tel|number/i;
const NAME_HEADER = /name|person|contact/i;

export function parseDelimited(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, "");
  if (!source.trim()) return [];
  const sample = source.split(/\r?\n/, 1)[0] ?? "";
  const commas = sample.split(",").length;
  const semis = sample.split(";").length;
  const tabs = sample.split("\t").length;
  const delim = tabs >= commas && tabs >= semis && tabs > 1 ? "\t" : semis > commas ? ";" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < source.length; i++) {
    const char = source[i] ?? "";
    if (quoted) {
      if (char === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === delim) {
      row.push(cell.trim());
      cell = "";
      continue;
    }
    if (char === "\n" || char === "\r") {
      if (char === "\r" && source[i + 1] === "\n") i++;
      row.push(cell.trim());
      if (row.some(Boolean)) rows.push(row);
      row = [];
      cell = "";
      continue;
    }
    cell += char;
  }
  row.push(cell.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function cellText(value: unknown): string {
  if (value == null || value instanceof Date) return "";
  if (typeof value === "number" && Number.isFinite(value)) {
    if (/e/i.test(String(value))) return "";
    return String(Math.round(value));
  }
  const text = String(value).trim();
  if (/e[+-]/i.test(text)) return "";
  return text;
}

export function phoneFromCell(value: string, loose = false): string | null {
  const trimmed = value.trim();
  if (!trimmed || /e[+-]/i.test(trimmed)) return null;
  if (/^[\d\s().+\-]+$/.test(trimmed)) return normalizePhone(trimmed);
  if (!loose) return null;
  const match = trimmed.match(/\+?\d[\d\s().-]{6,22}\d/);
  return match ? normalizePhone(match[0]) : null;
}

export function contactsFromRows(rows: string[][]): ImportResult {
  const data = rows.map((row) => row.map((cell) => cell.trim())).filter((row) => row.some(Boolean));
  if (data.length === 0) return { contacts: [], skipped: 0, truncated: false };
  const header = data[0] ?? [];
  const headerish = header.some((cell) => PHONE_HEADER.test(cell) || NAME_HEADER.test(cell));
  let phoneCol = -1;
  let nameCol = -1;
  if (headerish) {
    header.forEach((cell, index) => {
      if (phoneCol < 0 && PHONE_HEADER.test(cell)) phoneCol = index;
      if (nameCol < 0 && NAME_HEADER.test(cell) && !PHONE_HEADER.test(cell)) nameCol = index;
    });
  }
  const start = headerish ? 1 : 0;
  const contacts: ImportedContact[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  let truncated = false;
  for (const row of data.slice(start)) {
    if (contacts.length >= MAX_CONTACTS) {
      truncated = true;
      break;
    }
    let phone: string | null = null;
    let name = "";
    if (phoneCol >= 0) {
      phone = phoneFromCell(row[phoneCol] ?? "", true);
      if (nameCol >= 0) name = (row[nameCol] ?? "").trim();
    } else {
      for (let index = 0; index < row.length; index++) {
        const candidate = phoneFromCell(row[index] ?? "");
        if (!candidate) continue;
        phone = candidate;
        name = row.find((cell, cellIndex) => cellIndex !== index && cell && !phoneFromCell(cell))?.trim() ?? "";
        break;
      }
    }
    if (!phone) {
      if (row.some(Boolean)) skipped++;
      continue;
    }
    if (seen.has(phone)) continue;
    seen.add(phone);
    contacts.push({ name: name || phone, phone });
  }
  return { contacts, skipped, truncated };
}

export async function rowsFromFile(file: File): Promise<string[][]> {
  const name = file.name.toLowerCase();
  if (name.endsWith(".csv") || name.endsWith(".txt") || file.type === "text/csv") {
    return parseDelimited(await file.text());
  }
  if (!name.endsWith(".xlsx") && !name.endsWith(".xlsm")) {
    throw new Error("Use a .csv or .xlsx file.");
  }
  const { readSheet } = await import("read-excel-file/browser");
  const rows = await readSheet(file);
  return rows.map((row) => row.map((cell) => cellText(cell)));
}
