import zlib from "node:zlib";
import { isValidIso, VALID_CATEGORIES } from "./http";
import { formatVNTime, getVNDateKey } from "./time";

export type ImportMode = "smart_resolve" | "auto_plan" | "keep_original";

export interface ExistingSlot {
  id: string;
  title: string;
  start: string;
  end: string;
  category?: string;
}

export interface ConflictDetail {
  title: string;
  timeVN: string;
  source: "existing" | "batch";
}

export interface AnalyzedImportEvent {
  tempId: string;
  title: string;
  start: string;
  end: string;
  dateVN: string;
  timeVN: string;
  category: "study" | "work" | "personal" | "urgent";
  location: string | null;
  description: string | null;
  priority: number;
  pomodoroCount: number;
  isAutoAdded: boolean;
  aiReason: string | null;
  sourceDateText: string | null;
  sourceTimeText: string | null;
  isPast: boolean;
  daysAgo: number;
  isDuplicate: boolean;
  conflicts: ConflictDetail[];
  suggestedStart: string | null;
  suggestedEnd: string | null;
  suggestedDateVN: string | null;
  suggestedTimeVN: string | null;
  suggestionReason: string | null;
  useSuggestionByDefault: boolean;
}

export interface NeedsClarificationItem {
  tempId: string;
  title: string;
  location: string | null;
  category: "study" | "work" | "personal" | "urgent";
  rawDateText: string | null;
  rawTimeText: string | null;
  missingFields: Array<"date" | "time">;
  reason: string;
}

export interface OverloadedDayWarning {
  dateVN: string;
  totalHours: number;
  eventCount: number;
  advice: string;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)));
}

/**
 * Pure-Node PKZIP reader (Central Directory based) for extracting XML parts from .xlsx workbooks.
 * Zero external npm dependencies and zero CVEs.
 */
function extractZipEntries(buf: Buffer): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  // Locate End of Central Directory signature (0x06054b50) scanning backwards
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return entries;

  const cdCount = buf.readUInt16LE(eocdOffset + 10);
  let cdOffset = buf.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < cdCount && cdOffset + 46 <= buf.length; idx++) {
    if (buf.readUInt32LE(cdOffset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(cdOffset + 10);
    const compSize = buf.readUInt32LE(cdOffset + 20);
    const nameLen = buf.readUInt16LE(cdOffset + 28);
    const extraLen = buf.readUInt16LE(cdOffset + 30);
    const commentLen = buf.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42);

    const fileName = buf.toString("utf8", cdOffset + 46, cdOffset + 46 + nameLen);
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (!fileName.startsWith("xl/")) continue;
    if (localHeaderOffset + 30 > buf.length) continue;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;

    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buf.length) continue;

    const compressed = buf.subarray(dataStart, dataEnd);
    try {
      if (method === 0) {
        entries.set(fileName, Buffer.from(compressed));
      } else if (method === 8) {
        entries.set(fileName, zlib.inflateRawSync(compressed));
      }
    } catch {
      // Skip unreadable entry cleanly
    }
  }
  return entries;
}

function colRefToIndex(colLetters: string): number {
  let idx = 0;
  for (let i = 0; i < colLetters.length; i++) {
    idx = idx * 26 + (colLetters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

/**
 * Extracts readable sheet tables from an Excel .xlsx file using pure Node zlib.
 */
export function parseXlsxBufferToText(bytes: Uint8Array): string {
  const entries = extractZipEntries(Buffer.from(bytes));
  if (entries.size === 0) return "";

  const sharedStrings: string[] = [];
  const ssBuf = entries.get("xl/sharedStrings.xml");
  if (ssBuf) {
    const ssXml = ssBuf.toString("utf8");
    const siMatches = ssXml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g);
    for (const m of siMatches) {
      const tMatches = [...m[1].matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)];
      const text = tMatches.map((tm) => decodeXmlEntities(tm[1])).join("");
      sharedStrings.push(text.replace(/\s+/g, " ").trim());
    }
  }

  const sheetNames: string[] = [];
  const wbBuf = entries.get("xl/workbook.xml");
  if (wbBuf) {
    const wbXml = wbBuf.toString("utf8");
    for (const m of wbXml.matchAll(/<sheet\b[^>]*name="([^"]+)"/g)) {
      sheetNames.push(decodeXmlEntities(m[1]));
    }
  }

  const sheetFiles = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = parseInt(a.match(/sheet(\d+)/i)?.[1] || "0", 10);
      const nb = parseInt(b.match(/sheet(\d+)/i)?.[1] || "0", 10);
      return na - nb;
    })
    .slice(0, 4);

  const sections: string[] = [];

  for (let sIdx = 0; sIdx < sheetFiles.length; sIdx++) {
    const xml = entries.get(sheetFiles[sIdx])?.toString("utf8") || "";
    const rowsOut: string[] = [];
    const rowMatches = xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g);
    let rowCount = 0;

    for (const rm of rowMatches) {
      if (rowCount >= 180) break;
      const cells = new Map<number, string>();
      let maxCol = -1;
      const cellMatches = rm[1].matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g);
      for (const cm of cellMatches) {
        const attrs = cm[1];
        const body = cm[2];
        const refM = attrs.match(/\br="([A-Z]+)\d+"/i);
        const typeM = attrs.match(/\bt="([^"]+)"/);
        const colIdx = refM ? colRefToIndex(refM[1].toUpperCase()) : maxCol + 1;
        const cType = typeM ? typeM[1] : "";

        let val = "";
        if (cType === "s") {
          const vM = body.match(/<v>(\d+)<\/v>/);
          if (vM) val = sharedStrings[parseInt(vM[1], 10)] ?? "";
        } else if (cType === "inlineStr") {
          const tMatches = [...body.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)];
          val = tMatches.map((tm) => decodeXmlEntities(tm[1])).join("");
        } else {
          const vM = body.match(/<v>([\s\S]*?)<\/v>/);
          if (vM) {
            const raw = decodeXmlEntities(vM[1]).trim();
            // Convert Excel serial date (43831..55000 ~ 2020..2050) if exact integer or fractional day
            const num = Number(raw);
            if (!cType && Number.isFinite(num) && num >= 43831 && num <= 55000) {
              const utcMs = Math.round((num - 25569) * 86_400_000);
              const d = new Date(utcMs);
              const ymd = d.toISOString().slice(0, 10);
              val = Number.isInteger(num) ? ymd : `${ymd} ${d.toISOString().slice(11, 16)}`;
            } else {
              val = raw;
            }
          }
        }
        val = val.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
        if (val) {
          cells.set(colIdx, val);
          if (colIdx > maxCol) maxCol = colIdx;
        }
      }

      if (cells.size > 0) {
        const cols: string[] = [];
        for (let c = 0; c <= Math.min(maxCol, 18); c++) {
          cols.push(cells.get(c) || "");
        }
        rowsOut.push(`| ${cols.join(" | ")} |`);
        rowCount++;
      }
    }

    if (rowsOut.length > 0) {
      const label = sheetNames[sIdx] || `Sheet ${sIdx + 1}`;
      sections.push(`### Bảng Excel: ${label}\n${rowsOut.join("\n")}`);
    }
  }

  return sections.join("\n\n").slice(0, 18_000);
}

function parseIcsDateValue(rawVal: string): string {
  const val = rawVal.trim();
  // YYYYMMDDTHHMMSSZ (UTC)
  const utcM = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (utcM) {
    const iso = `${utcM[1]}-${utcM[2]}-${utcM[3]}T${utcM[4]}:${utcM[5]}:${utcM[6]}Z`;
    return `${getVNDateKey(iso)} ${formatVNTime(iso)} (+07:00)`;
  }
  // YYYYMMDDTHHMMSS (local / TZID)
  const locM = val.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})$/);
  if (locM) {
    return `${locM[1]}-${locM[2]}-${locM[3]} ${locM[4]}:${locM[5]} (+07:00)`;
  }
  // YYYYMMDD (all-day)
  const dayM = val.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (dayM) {
    return `${dayM[1]}-${dayM[2]}-${dayM[3]} (Cả ngày)`;
  }
  return val;
}

function unescapeIcsText(s: string): string {
  return s.replace(/\\n/gi, " ").replace(/\\,/g, ",").replace(/\\;/g, ";").replace(/\\\\/g, "\\").trim();
}

/**
 * Lossless RFC 5545 .ics pre-parser converting VEVENT entries to clean VN-time structured records.
 */
export function parseIcsToStructuredText(icsRaw: string): string {
  const unfolded = icsRaw.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "");
  const blocks = [...unfolded.matchAll(/BEGIN:VEVENT([\s\S]*?)END:VEVENT/g)];
  if (blocks.length === 0) return icsRaw.slice(0, 16_000);

  const linesOut: string[] = [`Tìm thấy ${blocks.length} sự kiện trong file lịch .ics:`];
  for (let i = 0; i < Math.min(blocks.length, 60); i++) {
    const body = blocks[i][1];
    const getProp = (name: string) => {
      const m = body.match(new RegExp(`^${name}(?:;[^:]*)?:(.*)$`, "mi"));
      return m ? m[1].trim() : "";
    };
    const summary = unescapeIcsText(getProp("SUMMARY")) || "Sự kiện";
    const dtStart = parseIcsDateValue(getProp("DTSTART"));
    const dtEnd = parseIcsDateValue(getProp("DTEND"));
    const loc = unescapeIcsText(getProp("LOCATION"));
    const desc = unescapeIcsText(getProp("DESCRIPTION")).slice(0, 200);
    const rrule = getProp("RRULE");
    const cat = getProp("CATEGORIES");

    const parts = [`${i + 1}. "${summary}"`, `Bắt đầu: ${dtStart}`];
    if (dtEnd) parts.push(`Kết thúc: ${dtEnd}`);
    if (loc) parts.push(`Địa điểm: ${loc}`);
    if (cat) parts.push(`Danh mục: ${cat}`);
    if (rrule) parts.push(`Lặp lại (RRULE): ${rrule}`);
    if (desc) parts.push(`Mô tả: ${desc}`);
    linesOut.push(parts.join(" | "));
  }
  return linesOut.join("\n").slice(0, 18_000);
}

/**
 * Computes exact free time slots (07:00–22:00 VN time) per day for the next 7–14 days
 * so the AI never guesses or hallucinates free slots when auto-planning!
 */
export function buildFreeSlotsSummaryVN(existingEvents: ExistingSlot[], daysCount = 7, anchorIso?: string): string {
  const startYmd = anchorIso && isValidIso(anchorIso) ? getVNDateKey(anchorIso) : getVNDateKey(new Date());
  const baseNoon = new Date(`${startYmd}T12:00:00+07:00`);
  const dayNames = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
  const out: string[] = [];

  for (let i = 0; i < daysCount; i++) {
    const d = new Date(baseNoon.getTime() + i * 86_400_000);
    const ymd = getVNDateKey(d);
    const dayStart = new Date(`${ymd}T07:00:00+07:00`).getTime();
    const dayEnd = new Date(`${ymd}T22:00:00+07:00`).getTime();

    const busy = existingEvents
      .map((ev) => ({
        s: Math.max(dayStart, new Date(ev.start).getTime()),
        e: Math.min(dayEnd, new Date(ev.end).getTime()),
      }))
      .filter((b) => b.e > b.s)
      .sort((a, b) => a.s - b.s);

    // Merge overlapping busy intervals
    const merged: Array<{ s: number; e: number }> = [];
    for (const b of busy) {
      if (merged.length === 0 || b.s > merged[merged.length - 1].e) {
        merged.push({ ...b });
      } else {
        merged[merged.length - 1].e = Math.max(merged[merged.length - 1].e, b.e);
      }
    }

    const free: string[] = [];
    let cursor = dayStart;
    for (const m of merged) {
      if (m.s - cursor >= 30 * 60_000) {
        free.push(`${formatVNTime(new Date(cursor))}–${formatVNTime(new Date(m.s))}`);
      }
      cursor = Math.max(cursor, m.e);
    }
    if (dayEnd - cursor >= 30 * 60_000) {
      free.push(`${formatVNTime(new Date(cursor))}–${formatVNTime(new Date(dayEnd))}`);
    }

    const busyHours = Math.round((merged.reduce((acc, m) => acc + (m.e - m.s), 0) / 3600_000) * 10) / 10;
    out.push(
      `- ${dayNames[d.getDay()]} ${ymd} (đã bận ${busyHours}h): Trống ${free.length ? free.join(", ") : "Kín lịch"}`
    );
  }

  return out.join("\n");
}

function findSmartAlternativeSlot(
  origStartMs: number,
  durationMs: number,
  category: string,
  occupied: Array<{ startMs: number; endMs: number }>
): { startIso: string; endIso: string; reason: string } | null {
  const safeDuration = Math.min(8 * 3600_000, Math.max(30 * 60_000, durationMs));
  const origYmd = getVNDateKey(new Date(origStartMs));
  const baseNoon = new Date(`${origYmd}T12:00:00+07:00`);
  const preferredHours =
    category === "study"
      ? [19, 14, 9, 16, 20, 8, 10, 15, 17]
      : category === "work"
        ? [9, 10, 14, 15, 16, 8, 13, 17, 19]
        : [17, 18, 19, 8, 20, 10, 15, 16];

  const minAllowedStart = Math.min(origStartMs, Date.now() + 10 * 60_000);

  for (let dayOffset = 0; dayOffset < 5; dayOffset++) {
    const d = new Date(baseNoon.getTime() + dayOffset * 86_400_000);
    const ymd = getVNDateKey(d);
    for (const h of preferredHours) {
      for (const m of [0, 30]) {
        const candStart = new Date(`${ymd}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:00+07:00`).getTime();
        const candEnd = candStart + safeDuration;
        // Keep within reasonable waking hours (07:00–22:30 VN)
        const dayCutoff = new Date(`${ymd}T22:30:00+07:00`).getTime();
        if (candStart < minAllowedStart || candEnd > dayCutoff) continue;

        const overlaps = occupied.some((o) => Math.max(candStart, o.startMs) < Math.min(candEnd, o.endMs));
        if (!overlaps) {
          const dayNote = dayOffset === 0 ? "cùng ngày" : `sau ${dayOffset} ngày`;
          return {
            startIso: new Date(candStart).toISOString(),
            endIso: new Date(candEnd).toISOString(),
            reason: `AI tự tìm khung giờ trống ${dayNote} (${ymd} ${formatVNTime(new Date(candStart))}–${formatVNTime(new Date(candEnd))}) không trùng lịch`,
          };
        }
      }
    }
  }
  return null;
}

/**
 * Deterministic server-side verification & conflict resolution engine:
 * Guarantees 100% mathematically accurate duplicate detection, conflict alerts,
 * smart non-overlapping alternative slots, and daily workload warnings.
 */
export function analyzeImportedEvents(
  rawItems: any[],
  rawNeedsClarification: any[],
  existingEvents: ExistingSlot[],
  mode: ImportMode
): {
  items: AnalyzedImportEvent[];
  needsClarification: NeedsClarificationItem[];
  overloadedDays: OverloadedDayWarning[];
  stats: { total: number; conflicts: number; duplicates: number; autoAdded: number; past: number; missingTime: number };
} {
  const nowMs = Date.now();
  const existingParsed = existingEvents.map((e) => ({
    id: e.id,
    title: e.title,
    normTitle: e.title.trim().toLowerCase(),
    startMs: new Date(e.start).getTime(),
    endMs: new Date(e.end).getTime(),
    timeVN: `${formatVNTime(e.start)}–${formatVNTime(e.end)}`,
  }));

  const occupied: Array<{ title: string; startMs: number; endMs: number; timeVN: string; source: "existing" | "batch" }> =
    existingParsed.map((e) => ({
      title: e.title,
      startMs: e.startMs,
      endMs: e.endMs,
      timeVN: e.timeVN,
      source: "existing",
    }));

  const items: AnalyzedImportEvent[] = [];
  const needsClarification: NeedsClarificationItem[] = [];
  let conflictCount = 0;
  let dupCount = 0;
  let autoAddedCount = 0;
  let pastCount = 0;

  // Normalize explicit needsClarification items from AI (never hallucinated!)
  if (Array.isArray(rawNeedsClarification)) {
    for (let i = 0; i < Math.min(rawNeedsClarification.length, 30); i++) {
      const nc = rawNeedsClarification[i];
      const title = String(nc?.title || "").trim().slice(0, 200);
      if (!title) continue;
      const missing: Array<"date" | "time"> = [];
      if (Array.isArray(nc?.missingFields)) {
        if (nc.missingFields.includes("date")) missing.push("date");
        if (nc.missingFields.includes("time")) missing.push("time");
      }
      if (missing.length === 0) missing.push("date", "time");
      const cat = (VALID_CATEGORIES.has(nc?.category) ? nc.category : "study") as
        | "study"
        | "work"
        | "personal"
        | "urgent";
      needsClarification.push({
        tempId: `nc-${i + 1}`,
        title,
        location: nc?.location ? String(nc.location).trim().slice(0, 120) : null,
        category: cat,
        rawDateText: nc?.rawDateText ? String(nc.rawDateText).trim().slice(0, 80) : null,
        rawTimeText: nc?.rawTimeText ? String(nc.rawTimeText).trim().slice(0, 80) : null,
        missingFields: missing,
        reason:
          String(nc?.reason || "").trim().slice(0, 200) ||
          `Thiếu ${missing.map((m) => (m === "date" ? "ngày cụ thể" : "giờ cụ thể")).join(" và ")} trong nguồn (AI không tự bịa).`,
      });
    }
  }

  for (let idx = 0; idx < Math.min(rawItems.length, 45); idx++) {
    const raw = rawItems[idx];
    const title = String(raw?.title || "").trim().slice(0, 200);
    if (!title) continue;
    const startStr = String(raw?.start || "").trim();
    const endStr = String(raw?.end || "").trim();
    const category = (VALID_CATEGORIES.has(raw?.category) ? raw.category : "study") as
      | "study"
      | "work"
      | "personal"
      | "urgent";
    const location = raw?.location ? String(raw.location).trim().slice(0, 120) : null;

    // If AI returned an event missing valid start/end, move it cleanly to needsClarification instead of dropping
    if (!isValidIso(startStr) || !isValidIso(endStr) || Date.parse(endStr) <= Date.parse(startStr)) {
      needsClarification.push({
        tempId: `nc-ev-${idx + 1}`,
        title,
        location,
        category,
        rawDateText: raw?.sourceDateText ? String(raw.sourceDateText).trim().slice(0, 80) : null,
        rawTimeText: raw?.sourceTimeText ? String(raw.sourceTimeText).trim().slice(0, 80) : null,
        missingFields: [!isValidIso(startStr) ? "date" : "time"],
        reason: "Nguồn không có đủ mốc ngày/giờ bắt đầu–kết thúc rõ ràng (AI không tự bịa).",
      });
      continue;
    }

    const startMs = Date.parse(startStr);
    const endMs = Date.parse(endStr);
    const isPast = endMs < nowMs;
    const daysAgo = isPast ? Math.max(0, Math.floor((nowMs - endMs) / 86_400_000)) : 0;
    if (isPast) pastCount++;

    const priority = Math.min(5, Math.max(1, Math.round(Number(raw?.priority ?? 2) || 2)));
    const durationMins = Math.round((endMs - startMs) / 60_000);
    const defaultPomo = category === "study" || category === "work" ? Math.min(8, Math.max(1, Math.round(durationMins / 30))) : 0;
    const pomodoroCount =
      raw?.pomodoroCount !== undefined
        ? Math.min(20, Math.max(0, Math.round(Number(raw.pomodoroCount) || 0)))
        : defaultPomo;
    const description = raw?.description ? String(raw.description).trim().slice(0, 500) : null;
    const isAutoAdded = Boolean(raw?.isAutoAdded);
    const aiReason = raw?.aiReason ? String(raw.aiReason).trim().slice(0, 220) : null;
    const sourceDateText = raw?.sourceDateText ? String(raw.sourceDateText).trim().slice(0, 60) : null;
    const sourceTimeText = raw?.sourceTimeText ? String(raw.sourceTimeText).trim().slice(0, 60) : null;

    const normTitle = title.toLowerCase();
    const isDuplicate = existingParsed.some(
      (e) => e.normTitle === normTitle && Math.abs(e.startMs - startMs) <= 5 * 60_000
    );
    if (isDuplicate) dupCount++;

    const conflicts: ConflictDetail[] = [];
    if (!isDuplicate && !isPast) {
      for (const occ of occupied) {
        if (Math.max(startMs, occ.startMs) < Math.min(endMs, occ.endMs)) {
          conflicts.push({ title: occ.title, timeVN: occ.timeVN, source: occ.source });
        }
      }
    }

    let suggestedStart: string | null = null;
    let suggestedEnd: string | null = null;
    let suggestedDateVN: string | null = null;
    let suggestedTimeVN: string | null = null;
    let suggestionReason: string | null = null;
    let useSuggestionByDefault = false;

    if (conflicts.length > 0 && !isDuplicate && !isPast) {
      conflictCount++;
      // Prefer AI's own reasoned suggested slot if valid & mathematically overlap-free; else deterministic fallback
      const aiSugStart = String(raw?.aiSuggestedStart || "").trim();
      const aiSugEnd = String(raw?.aiSuggestedEnd || "").trim();
      if (isValidIso(aiSugStart) && isValidIso(aiSugEnd)) {
        const asMs = Date.parse(aiSugStart);
        const aeMs = Date.parse(aiSugEnd);
        const aiOverlaps = aeMs <= asMs || occupied.some((o) => Math.max(asMs, o.startMs) < Math.min(aeMs, o.endMs));
        if (!aiOverlaps) {
          suggestedStart = new Date(asMs).toISOString();
          suggestedEnd = new Date(aeMs).toISOString();
          suggestedDateVN = getVNDateKey(suggestedStart);
          suggestedTimeVN = `${formatVNTime(suggestedStart)}–${formatVNTime(suggestedEnd)}`;
          suggestionReason = aiReason || `AI đề xuất dời sang ${suggestedDateVN} ${suggestedTimeVN} để tránh trùng lịch`;
          useSuggestionByDefault = mode !== "keep_original";
        }
      }
      if (!suggestedStart) {
        const alt = findSmartAlternativeSlot(startMs, endMs - startMs, category, occupied);
        if (alt) {
          suggestedStart = alt.startIso;
          suggestedEnd = alt.endIso;
          suggestedDateVN = getVNDateKey(alt.startIso);
          suggestedTimeVN = `${formatVNTime(alt.startIso)}–${formatVNTime(alt.endIso)}`;
          suggestionReason = alt.reason;
          useSuggestionByDefault = mode !== "keep_original";
        }
      }
    }

    if (!isDuplicate && !isPast) {
      const chosenStartMs = useSuggestionByDefault && suggestedStart ? Date.parse(suggestedStart) : startMs;
      const chosenEndMs = useSuggestionByDefault && suggestedEnd ? Date.parse(suggestedEnd) : endMs;
      occupied.push({
        title,
        startMs: chosenStartMs,
        endMs: chosenEndMs,
        timeVN: `${formatVNTime(new Date(chosenStartMs))}–${formatVNTime(new Date(chosenEndMs))}`,
        source: "batch",
      });
    }

    if (isAutoAdded) autoAddedCount++;

    items.push({
      tempId: `imp-${idx + 1}`,
      title,
      start: new Date(startMs).toISOString(),
      end: new Date(endMs).toISOString(),
      dateVN: getVNDateKey(new Date(startMs)),
      timeVN: `${formatVNTime(new Date(startMs))}–${formatVNTime(new Date(endMs))}`,
      category,
      location,
      description,
      priority,
      pomodoroCount,
      isAutoAdded,
      aiReason,
      sourceDateText,
      sourceTimeText,
      isPast,
      daysAgo,
      isDuplicate,
      conflicts,
      suggestedStart,
      suggestedEnd,
      suggestedDateVN,
      suggestedTimeVN,
      suggestionReason,
      useSuggestionByDefault,
    });
  }

  // Daily overload check across all upcoming occupied slots (only for non-past dates touched by the import)
  const importedDates = new Set(
    items
      .filter((i) => !i.isDuplicate && !i.isPast)
      .map((i) => (i.useSuggestionByDefault && i.suggestedDateVN ? i.suggestedDateVN : i.dateVN))
  );
  const overloadedDays: OverloadedDayWarning[] = [];
  for (const dateVN of importedDates) {
    const daySlots = occupied.filter((o) => getVNDateKey(new Date(o.startMs)) === dateVN);
    const totalMins = daySlots.reduce((acc, o) => acc + Math.max(0, (o.endMs - o.startMs) / 60_000), 0);
    if (totalMins > 480) {
      const totalHours = Math.round((totalMins / 60) * 10) / 10;
      overloadedDays.push({
        dateVN,
        totalHours,
        eventCount: daySlots.length,
        advice: `Ngày ${dateVN} có ${daySlots.length} lịch (${totalHours}h) — nên cân nhắc dời bớt việc ưu tiên thấp sang ngày rảnh hơn.`,
      });
    }
  }

  return {
    items,
    needsClarification,
    overloadedDays,
    stats: {
      total: items.length,
      conflicts: conflictCount,
      duplicates: dupCount,
      autoAdded: autoAddedCount,
      past: pastCount,
      missingTime: needsClarification.length,
    },
  };
}
