import crypto from "node:crypto";
import { metric } from "@vercel/functions";
import type { TokenPayload } from "../_lib/auth";
import { isRateLimited, isValidIso, mapEventRow, readJson, VALID_CATEGORIES, type DbClient } from "../_lib/http";
import { callSmartMultimodalLLM, labelForFactKey } from "../_lib/llm";
import {
  analyzeImportedEvents,
  buildFreeSlotsSummaryVN,
  parseIcsToStructuredText,
  parseXlsxBufferToText,
  type ImportMode,
} from "../_lib/scheduleParser";
import { buildWeekRefVN, formatVNTime, getVNDateKey } from "../_lib/time";
import { buildRoleSummary } from "../_lib/workspaces";

const ALLOWED_IMAGE_MIMES = new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"]);

function detectSourceKind(fileName: string, mimeType: string): "image" | "pdf" | "xlsx" | "ics" | "csv" | "text" {
  const lowerName = (fileName || "").toLowerCase();
  const lowerMime = (mimeType || "").toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(lowerMime) || /\.(png|jpe?g|webp|heic|heif)$/i.test(lowerName)) return "image";
  if (lowerMime === "application/pdf" || lowerName.endsWith(".pdf")) return "pdf";
  if (
    lowerName.endsWith(".xlsx") ||
    lowerMime.includes("spreadsheetml") ||
    lowerMime === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
  ) {
    return "xlsx";
  }
  if (lowerName.endsWith(".ics") || lowerMime.includes("calendar")) return "ics";
  if (lowerName.endsWith(".csv") || lowerMime.includes("csv")) return "csv";
  return "text";
}

function parseJsonSafe(rawText: string): any {
  const cleaned = String(rawText || "")
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error("AI_INVALID_JSON");
  }
}

export async function handleImportRoutes(
  req: Request,
  path: string,
  method: string,
  db: DbClient,
  auth: TokenPayload
): Promise<Response | null> {
  const userId = auth.sub;

  // ─── 1. AI Smart Schedule Analyze (Image / PDF / Excel / ICS / CSV / Text) ───
  if (path === "/import/analyze" && method === "POST") {
    const startedAt = performance.now();
    if (isRateLimited(`import:${userId}`, 15, 10 * 60_000)) {
      metric("ai.import.requests", 1, { outcome: "rate_limited" });
      return Response.json(
        { error: "Bạn đang phân tích lịch quá nhanh. Vui lòng thử lại sau ít phút." },
        { status: 429 }
      );
    }

    let rawText = "";
    let userInstruction = "";
    let mode: ImportMode = "smart_resolve";
    let targetWeekStart = "";
    let fileName = "";
    let fileMime = "";
    let fileBytes: Uint8Array | null = null;

    const contentType = (req.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("multipart/form-data")) {
      let form: FormData;
      try {
        form = await req.formData();
      } catch {
        return Response.json({ error: "Dữ liệu tệp tải lên không hợp lệ." }, { status: 400 });
      }
      rawText = String(form.get("rawText") || "").trim();
      userInstruction = String(form.get("userInstruction") || "").trim().slice(0, 600);
      const rawMode = String(form.get("mode") || "smart_resolve");
      if (rawMode === "auto_plan" || rawMode === "keep_original" || rawMode === "smart_resolve") {
        mode = rawMode;
      }
      targetWeekStart = String(form.get("targetWeekStart") || "").trim();

      const fileEntry = form.get("file");
      if (fileEntry && typeof fileEntry !== "string") {
        const maxBytes = 4 * 1024 * 1024;
        if (fileEntry.size <= 0) {
          return Response.json({ error: "Tệp tải lên đang bị rỗng." }, { status: 400 });
        }
        if (fileEntry.size > maxBytes) {
          return Response.json({ error: "Tệp quá lớn (tối đa 4MB). Hãy nén hoặc chụp ảnh gọn hơn." }, { status: 400 });
        }
        fileName = fileEntry.name || "schedule";
        fileMime = fileEntry.type || "";
        fileBytes = new Uint8Array(await fileEntry.arrayBuffer());
      }
    } else {
      const parsed = await readJson<{
        rawText?: string;
        userInstruction?: string;
        mode?: ImportMode;
        targetWeekStart?: string;
        fileName?: string;
      }>(req);
      if (!parsed.ok) return Response.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
      rawText = String(parsed.data.rawText || "").trim();
      userInstruction = String(parsed.data.userInstruction || "").trim().slice(0, 600);
      if (
        parsed.data.mode === "auto_plan" ||
        parsed.data.mode === "keep_original" ||
        parsed.data.mode === "smart_resolve"
      ) {
        mode = parsed.data.mode;
      }
      targetWeekStart = String(parsed.data.targetWeekStart || "").trim();
      fileName = String(parsed.data.fileName || "").trim();
    }

    if (!fileBytes && !rawText) {
      return Response.json(
        { error: "Hãy tải lên tệp lịch (Ảnh TKB, Excel, PDF, .ics, .csv) hoặc dán nội dung lịch/mục tiêu tuần!" },
        { status: 400 }
      );
    }

    // Parse non-multimodal files deterministically on server
    let sourceType: "image" | "pdf" | "xlsx" | "ics" | "csv" | "text" = "text";
    let inlineFile: { mimeType: string; bytes: Uint8Array } | null = null;
    let extractedContent = rawText.slice(0, 18_000);

    if (fileBytes) {
      sourceType = detectSourceKind(fileName, fileMime);
      if (sourceType === "image") {
        const cleanMime = fileMime.startsWith("image/") ? fileMime : "image/jpeg";
        inlineFile = { mimeType: cleanMime === "image/jpg" ? "image/jpeg" : cleanMime, bytes: fileBytes };
      } else if (sourceType === "pdf") {
        inlineFile = { mimeType: "application/pdf", bytes: fileBytes };
      } else if (sourceType === "xlsx") {
        const xlsxText = parseXlsxBufferToText(fileBytes);
        if (!xlsxText) {
          return Response.json(
            { error: "Không đọc được bảng từ file Excel .xlsx này. Hãy thử lưu sang .csv hoặc chụp ảnh TKB." },
            { status: 400 }
          );
        }
        extractedContent = extractedContent ? `${xlsxText}\n\nGhi chú thêm:\n${extractedContent}` : xlsxText;
      } else if (sourceType === "ics") {
        const icsStr = Buffer.from(fileBytes).toString("utf8").replace(/^\uFEFF/, "");
        const parsedIcs = parseIcsToStructuredText(icsStr);
        extractedContent = extractedContent ? `${parsedIcs}\n\nGhi chú thêm:\n${extractedContent}` : parsedIcs;
      } else {
        const decoded = Buffer.from(fileBytes).toString("utf8").replace(/^\uFEFF/, "").trim().slice(0, 18_000);
        extractedContent = extractedContent ? `${decoded}\n\nGhi chú thêm:\n${extractedContent}` : decoded;
      }
    } else if (/BEGIN:VCALENDAR|BEGIN:VEVENT/i.test(rawText)) {
      sourceType = "ics";
      extractedContent = parseIcsToStructuredText(rawText);
    }

    // Fetch user's real context from PostgreSQL (upcoming 30d events, memories, roles)
    const now = new Date();
    const anchorIso = isValidIso(targetWeekStart) ? targetWeekStart : now.toISOString();
    const windowStart = new Date(Date.parse(anchorIso) - 3 * 86_400_000).toISOString();
    const windowEnd = new Date(Date.parse(anchorIso) + 28 * 86_400_000).toISOString();

    const [evRows, memRows, roleSummary] = await Promise.all([
      db.sql`
        SELECT id, title, location, start_at, end_at, category, priority, is_completed
        FROM sw_events
        WHERE user_id = ${userId} AND end_at >= ${windowStart} AND start_at <= ${windowEnd}
        ORDER BY start_at ASC
        LIMIT 120
      `,
      db.sql`SELECT category, fact_key, fact_value FROM sw_memories WHERE user_id = ${userId}`,
      buildRoleSummary(db, userId),
    ]);

    const existingEvents = evRows.map((r: any) => ({
      id: String(r.id),
      title: String(r.title),
      location: r.location ? String(r.location) : null,
      start: new Date(r.start_at).toISOString(),
      end: new Date(r.end_at).toISOString(),
      dateVN: getVNDateKey(r.start_at),
      timeVN: `${formatVNTime(r.start_at)}–${formatVNTime(r.end_at)}`,
      category: String(r.category || "study"),
    }));

    const freeSlotsText = buildFreeSlotsSummaryVN(existingEvents, 10, anchorIso);
    const memoryText = memRows.length
      ? memRows.map((m: any) => `- [${m.category}] ${labelForFactKey(m.fact_key)}: ${m.fact_value}`).join("\n")
      : "- Chưa có ghi nhớ cá nhân.";
    const roleText = roleSummary.hasWorkspace
      ? roleSummary.workspaces.map((w: any) => `${w.workspaceName} (${w.positionLabel})`).join(", ")
      : roleSummary.primaryLabel;

    const todayVnStr = getVNDateKey(now);
    const nowVnTime = formatVNTime(now);

    const modeGuidance =
      mode === "auto_plan"
        ? `CHẾ ĐỘ: TỰ ĐỘNG LẬP KẾ HOẠCH TỐI ƯU (AUTO-PLANNER)
- Với các sự kiện CÓ ngày & giờ rõ trong nguồn: trích xuất ĐÚNG NGÀY GIỜ THẬT (kể cả nếu ngày đó đã qua trong quá khứ — KHÔNG đổi ngày quá khứ thành tương lai!).
- CHỈ đối với các mục tiêu/công việc người dùng chủ động viết ra mà CHƯA có giờ (VD: "ôn CNPM 2 tiếng", "đi gym 2 buổi"): xếp vào KHUNG GIỜ TRỐNG THỰC TẾ trong tương lai (sau ${todayVnStr} ${nowVnTime}), đánh dấu "isAutoAdded": true và giải thích lý do trong "aiReason".
- Nếu phát hiện LỊCH THI / DEADLINE SẮP TỚI (tức là ngày diễn ra >= ${todayVnStr}, CHƯA QUA!): tự động thêm 1 buổi "Ôn tập / Chuẩn bị [Tên môn]" vào khung giờ trống 1–2 ngày trước kỳ thi (KHÔNG thêm buổi ôn cho kỳ thi đã qua!).`
        : mode === "keep_original"
          ? `CHẾ ĐỘ: GIỮ NGUYÊN GIỜ GỐC (KEEP ORIGINAL)
- Trích xuất CHÍNH XÁC từng dòng có đủ ngày và giờ từ nguồn. TUYỆT ĐỐI KHÔNG bịa ngày/giờ cho dòng thiếu ngày hoặc thiếu giờ — mọi dòng thiếu ngày hoặc thiếu giờ PHẢI đưa vào mảng "needsClarification"! KHÔNG tự thêm sự kiện mới.`
          : `CHẾ ĐỘ: THÔNG MINH + TỰ TRÁNH TRÙNG (SMART RESOLVE)
- Trích xuất CHÍNH XÁC từng sự kiện có đủ ngày & giờ từ nguồn: LUÔN giữ nguyên ngày & giờ gốc vào "start" và "end" (kể cả ngày ĐÃ QUA trong quá khứ!). Nếu sự kiện sắp tới bị trùng với Lịch bận hiện có thì điền thêm "aiSuggestedStart" / "aiSuggestedEnd" (khung giờ trống tốt nhất) và giải thích trong "aiReason".
- QUAN TRỌNG — KHÔNG ĐƯỢC BỊA NGÀY/GIỜ: Nếu một dòng trong bảng TKB / Lịch thi bị trống ngày, ghi "Chưa có lịch", "Chưa xếp", hoặc chỉ có ngày mà KHÔNG có giờ/tiết cụ thể (hoặc chỉ có tên môn không có ngày & giờ) → TUYỆT ĐỐI KHÔNG TỰ BỊA ngày/giờ vào mảng "events"! Hãy đưa dòng đó vào mảng "needsClarification" để hỏi lại người dùng!`;

    const systemInstruction = `Bạn là SmartWeek Super-AI — chuyên gia đọc chính xác tuyệt đối bảng Thời khóa biểu, Lịch thi (ảnh chụp, PDF, Excel, .ics) và tối ưu lịch trình cá nhân tại Việt Nam.

Hồ sơ người dùng: ${auth.name} (${auth.email}) • Vai trò: ${roleText}
Bộ nhớ & thói quen cá nhân:
${memoryText}

MỐC THỜI GIAN HIỆN TẠI (CỰC QUAN TRỌNG — DÙNG ĐỂ PHÁT HIỆN LỊCH ĐÃ QUA!):
- Hôm nay (giờ Việt Nam UTC+7): ${todayVnStr} lúc ${nowVnTime}
${buildWeekRefVN(14, anchorIso)}

KHUNG GIỜ TRỐNG THỰC TẾ 10 ngày tới (đã trừ lịch bận trên PostgreSQL):
${freeSlotsText}

Lịch bận hiện có trong PostgreSQL:
${JSON.stringify(existingEvents.slice(0, 50).map((e) => ({ title: e.title, dateVN: e.dateVN, timeVN: e.timeVN, category: e.category })))}

NGUYÊN TẮC VÀNG CHỐNG ĐỌC NHẦM & CHỐNG BỊA ĐẶT (BẮT BUỘC TUÂN THỦ 100%):
1. ĐỌC NGUYÊN VĂN TRƯỚC (ocrTranscript): Nếu đầu vào là ảnh/PDF/bảng, TRƯỚC HẾT hãy chép nguyên văn từng dòng quan trọng đọc thấy vào trường "ocrTranscript" (dạng: "STT | Tên môn | Ngày in trên bảng | Giờ/Tiết/Ca in trên bảng | Phòng") để đảm bảo đọc đúng từng chữ số!
2. ĐỊNH DẠNG NGÀY VIỆT NAM: Mọi ngày dạng XX/YY/ZZZZ hoặc XX-YY-ZZZZ ở Việt Nam LUÔN LÀ NGÀY/THÁNG/NĂM (DD/MM/YYYY)! Ví dụ: "05/12/2026" = 2026-12-05 (ngày 5 tháng 12), "18/01/2026" = 2026-01-18 (ngày 18 tháng 1). CHÚ Ý đọc đúng NĂM (2024, 2025, 2026...) in trên tiêu đề hoặc cột ngày của bảng!
3. PHÁT HIỆN LỊCH ĐÃ QUA (QUÁ KHỨ): TUYỆT ĐỐI KHÔNG tự sửa ngày quá khứ thành ngày tuần này/tuần sau! Nếu bảng lịch thi ghi "10/12/2026" mà hôm nay là "${todayVnStr}", hãy giữ ĐÚNG "2026-12-10" trong "start"/"end", đồng thời CẢNH BÁO RÕ NGAY ĐẦU "summary" và "insights" rằng bảng lịch này có các sự kiện ĐÃ DIỄN RA / ĐÃ QUA!
4. TUYỆT ĐỐI KHÔNG BỊA NGÀY HOẶC GIỜ:
   - Nếu một môn/việc trong bảng KHÔNG ghi ngày cụ thể (và cũng không ghi Thứ trong tuần) HOẶC KHÔNG ghi giờ/tiết/ca cụ thể (ô trống, "Chưa có", "TBA", "Liên hệ GV", hay chỉ ghi ngày mà không ghi giờ, hay thời lượng mờ không rõ):
   - Ở chế độ smart_resolve / keep_original: KHÔNG ĐƯA vào "events" với giờ bịa! Hãy đưa vào "needsClarification" với missingFields (["date"], ["time"] hoặc ["date","time"]) và ghi nguyên văn chữ đọc được vào rawDateText / rawTimeText.
   - Khi bảng CHỈ ghi giờ bắt đầu thi (VD: "Giờ thi: 07:30", "Thời gian làm bài: 90 phút" hoặc không ghi giờ kết thúc nhưng rõ là buổi thi): tính end = start + thời gian làm bài (nếu đề ghi 60/90/120 phút), nếu buổi thi không ghi thời lượng thì mặc định 90 phút và ghi rõ vào aiReason: "Bảng chỉ ghi giờ bắt đầu 07:30, ước tính thời lượng thi 90 phút".
5. QUY ƯỚC TIẾT HỌC ĐẠI HỌC VIỆT NAM (chỉ áp dụng khi nguồn thực sự ghi số Tiết hoặc Ca):
   - Tiết 1: 07:00–07:50 | Tiết 2: 07:50–08:40 | Tiết 3: 08:50–09:40 | Tiết 4: 09:40–10:30 | Tiết 5: 10:40–11:30
   - Tiết 6: 13:00–13:50 | Tiết 7: 13:50–14:40 | Tiết 8: 14:50–15:40 | Tiết 9: 15:40–16:30 | Tiết 10: 16:40–17:30
   - Tiết 11: 18:00–18:50 | Tiết 12: 18:50–19:40
   - Chỉ khi TKB ghi rõ Thứ (Thứ 2..CN / T2..T7) mà không có cột ngày dd/MM/yyyy thì mới ánh xạ sang tuần mục tiêu ở Bảng quy đổi ngày.

${modeGuidance}

CHỈ trả về 1 đối tượng JSON hợp lệ (không markdown):
{
  "ocrTranscript": "Chép ngắn gọn nguyên văn từng dòng ngày/giờ/môn/phòng đọc được từ ảnh/tệp để đối chiếu (hoặc chuỗi rỗng nếu chỉ là văn bản ngắn)",
  "summary": "Tóm tắt 1–2 câu tiếng Việt (nếu phát hiện lịch đã qua hoặc thiếu ngày/giờ, PHẢI nêu thẳng ngay ở đây!)",
  "insights": [
    "Nhận xét thông minh & trung thực #1",
    "Nhận xét #2"
  ],
  "events": [
    {
      "title": "Tên môn / sự kiện chính xác",
      "start": "YYYY-MM-DDTHH:mm:00+07:00",
      "end": "YYYY-MM-DDTHH:mm:00+07:00",
      "sourceDateText": "Nguyên văn ngày đọc được trên bảng (VD: 15/12/2026 hoặc Thứ 4)",
      "sourceTimeText": "Nguyên văn giờ/tiết đọc được (VD: 07:30 - 90p hoặc Tiết 1-3)",
      "category": "study|work|personal|urgent",
      "location": "Phòng học/Phòng thi hoặc null",
      "description": "Ghi chú ngắn (hình thức thi, SBD, mã lớp...) hoặc null",
      "priority": 4,
      "pomodoroCount": 2,
      "isAutoAdded": false,
      "aiSuggestedStart": null,
      "aiSuggestedEnd": null,
      "aiReason": "Ghi chú lý do ngắn gọn hoặc null"
    }
  ],
  "needsClarification": [
    {
      "title": "Tên môn/việc thiếu ngày hoặc giờ cụ thể",
      "location": "Phòng hoặc null",
      "category": "study|work|personal|urgent",
      "rawDateText": "Chữ đọc được ở cột ngày (hoặc null)",
      "rawTimeText": "Chữ đọc được ở cột giờ (hoặc null)",
      "missingFields": ["date", "time"],
      "reason": "Lý do rõ ràng (VD: Trong bảng lịch thi ô Ngày thi và Giờ thi đang để trống)"
    }
  ]
}`;

    const userPromptParts: string[] = [];
    if (fileName) userPromptParts.push(`Tệp tải lên: "${fileName}" (loại: ${sourceType.toUpperCase()})`);
    if (inlineFile) {
      userPromptParts.push(
        sourceType === "image"
          ? "Hãy đọc thật kỹ toàn bộ nội dung trong ảnh thời khóa biểu / lịch trình đính kèm (chú ý cột Thứ, Tiết/Giờ, Tên môn, Phòng học, Ngày thi nếu có)."
          : "Hãy đọc thật kỹ toàn bộ lịch trình trong tài liệu PDF đính kèm."
      );
    }
    if (extractedContent) {
      userPromptParts.push(`Nội dung lịch trình / mục tiêu đầu vào:\n${extractedContent}`);
    }
    if (userInstruction) {
      userPromptParts.push(`YÊU CẦU RIÊNG CỦA NGƯỜI DÙNG (ưu tiên thực hiện): ${userInstruction}`);
    }

    try {
      const llmRes = await callSmartMultimodalLLM({
        systemInstruction,
        userPrompt: userPromptParts.join("\n\n"),
        inlineFile,
      });

      const parsedAi = parseJsonSafe(llmRes.text);
      const rawEvents = Array.isArray(parsedAi?.events) ? parsedAi.events : [];
      const rawNeedsClarification = Array.isArray(parsedAi?.needsClarification) ? parsedAi.needsClarification : [];
      const ocrPreview = String(parsedAi?.ocrTranscript || "").trim().slice(0, 3000) || null;
      const analyzed = analyzeImportedEvents(rawEvents, rawNeedsClarification, existingEvents, mode);

      const aiInsights: string[] = Array.isArray(parsedAi?.insights)
        ? parsedAi.insights.map((s: any) => String(s || "").trim()).filter(Boolean).slice(0, 5)
        : [];

      if (analyzed.stats.past > 0) {
        aiInsights.unshift(
          analyzed.stats.past === analyzed.stats.total && analyzed.stats.total > 0
            ? `⏳ CẢNH BÁO: Toàn bộ ${analyzed.stats.past}/${analyzed.stats.total} lịch trong bảng ĐÃ QUA trước hôm nay (${todayVnStr})! AI đã tự bỏ chọn để tránh lưu nhầm lịch cũ.`
            : `⏳ Phát hiện ${analyzed.stats.past}/${analyzed.stats.total} lịch ĐÃ QUA trước hôm nay (${todayVnStr}) — đã tự bỏ chọn để tránh lưu nhầm.`
        );
      }
      if (analyzed.stats.missingTime > 0) {
        aiInsights.unshift(
          `❓ Có ${analyzed.stats.missingTime} mục thiếu ngày hoặc giờ cụ thể — AI giữ nguyên KHÔNG tự bịa, bạn có thể tự điền giờ hoặc bấm nhờ AI xếp giờ trống!`
        );
      }
      if (analyzed.stats.duplicates > 0) {
        aiInsights.unshift(`Phát hiện ${analyzed.stats.duplicates} lịch đã tồn tại sẵn trong SmartWeek (đã tự bỏ chọn để tránh trùng lặp).`);
      }
      if (analyzed.stats.conflicts > 0) {
        aiInsights.unshift(
          mode === "keep_original"
            ? `Cảnh báo ${analyzed.stats.conflicts} lịch bị trùng khung giờ với lịch hiện tại — bạn có thể bấm chọn giờ AI gợi ý trên từng thẻ.`
            : `Phát hiện ${analyzed.stats.conflicts} lịch bị trùng giờ — AI đã tự tính toán sẵn khung giờ trống thay thế tối ưu!`
        );
      }
      for (const od of analyzed.overloadedDays.slice(0, 2)) {
        aiInsights.push(`⚠️ ${od.advice}`);
      }

      const summary =
        String(parsedAi?.summary || "").trim() ||
        `AI đã đọc ${analyzed.stats.total} lịch có giờ rõ ràng (${analyzed.stats.past} đã qua, ${analyzed.stats.missingTime} thiếu ngày/giờ).`;

      metric("ai.import.requests", 1, { outcome: "success", sourceType, mode });
      metric("ai.import.duration_ms", performance.now() - startedAt, { outcome: "success", sourceType });

      return Response.json({
        data: {
          summary,
          insights: aiInsights.slice(0, 7),
          ocrPreview,
          overloadedDays: analyzed.overloadedDays,
          sourceType,
          mode,
          provider: llmRes.provider,
          model: llmRes.model,
          stats: analyzed.stats,
          items: analyzed.items,
          needsClarification: analyzed.needsClarification,
        },
      });
    } catch (err: any) {
      console.error("Smart Import analyze error:", err);
      metric("ai.import.requests", 1, { outcome: "error", sourceType });
      metric("ai.import.duration_ms", performance.now() - startedAt, { outcome: "error", sourceType });
      return Response.json(
        {
          error:
            sourceType === "image" || sourceType === "pdf"
              ? "AI chưa đọc rõ ảnh/PDF này. Hãy thử ảnh chụp rõ chữ hơn hoặc dán văn bản lịch trực tiếp."
              : "AI tạm thời chưa phân tích được lịch này. Vui lòng kiểm tra nội dung và thử lại.",
        },
        { status: 502 }
      );
    }
  }

  // ─── 2. Bulk Commit Verified Imported Events to Neon PostgreSQL ───
  if ((path === "/import/commit" || path === "/events/bulk") && method === "POST") {
    const parsed = await readJson<{
      events?: Array<{
        title?: string;
        location?: string | null;
        description?: string | null;
        start?: string;
        end?: string;
        category?: string;
        priority?: number;
        pomodoroCount?: number;
        workspaceId?: string | null;
      }>;
      skipDuplicates?: boolean;
    }>(req);

    if (!parsed.ok || !Array.isArray(parsed.data.events) || parsed.data.events.length === 0) {
      return Response.json({ error: "Danh sách sự kiện cần nhập không hợp lệ." }, { status: 400 });
    }

    const incoming = parsed.data.events.slice(0, 50);
    const skipDuplicates = parsed.data.skipDuplicates !== false;

    // Pre-fetch existing titles/starts in range to prevent accidental double-imports
    const validIncoming = incoming.filter(
      (ev) =>
        String(ev?.title || "").trim().length > 0 &&
        isValidIso(ev?.start) &&
        isValidIso(ev?.end) &&
        Date.parse(String(ev.end)) > Date.parse(String(ev.start))
    );

    if (validIncoming.length === 0) {
      return Response.json({ error: "Không có sự kiện hợp lệ nào để lưu (giờ kết thúc phải sau giờ bắt đầu)." }, { status: 400 });
    }

    const minMs = Math.min(...validIncoming.map((e) => Date.parse(String(e.start)))) - 10 * 60_000;
    const maxMs = Math.max(...validIncoming.map((e) => Date.parse(String(e.end)))) + 10 * 60_000;
    const existingRows = skipDuplicates
      ? await db.sql`
          SELECT title, start_at FROM sw_events
          WHERE user_id = ${userId} AND start_at >= ${new Date(minMs).toISOString()} AND start_at <= ${new Date(maxMs).toISOString()}
        `
      : [];

    const existingFingerprints = existingRows.map((r: any) => ({
      title: String(r.title || "").trim().toLowerCase(),
      startMs: new Date(r.start_at).getTime(),
    }));

    const createdEvents: any[] = [];
    let skippedDuplicates = 0;

    for (const ev of validIncoming) {
      const title = String(ev.title || "").trim().slice(0, 200);
      const startIso = new Date(String(ev.start)).toISOString();
      const endIso = new Date(String(ev.end)).toISOString();
      const startMs = Date.parse(startIso);

      if (
        skipDuplicates &&
        existingFingerprints.some((ex) => ex.title === title.toLowerCase() && Math.abs(ex.startMs - startMs) <= 5 * 60_000)
      ) {
        skippedDuplicates++;
        continue;
      }

      const id = `ev-${crypto.randomUUID()}`;
      const category = VALID_CATEGORIES.has(String(ev.category || "")) ? String(ev.category) : "study";
      const priority = Math.min(5, Math.max(1, Math.round(Number(ev.priority ?? 2) || 2)));
      const pomodoroCount = Math.min(20, Math.max(0, Math.round(Number(ev.pomodoroCount ?? 0) || 0)));
      const location = ev.location ? String(ev.location).trim().slice(0, 120) : null;
      const description = ev.description ? String(ev.description).trim().slice(0, 1000) : null;
      const workspaceId = ev.workspaceId ? String(ev.workspaceId) : null;

      const rows = await db.sql`
        INSERT INTO sw_events (id, user_id, title, location, description, start_at, end_at, category, priority, pomodoro_count, workspace_id)
        VALUES (${id}, ${userId}, ${title}, ${location}, ${description}, ${startIso}, ${endIso}, ${category}, ${priority}, ${pomodoroCount}, ${workspaceId})
        RETURNING *
      `;
      if (rows[0]) {
        createdEvents.push(mapEventRow(rows[0]));
        existingFingerprints.push({ title: title.toLowerCase(), startMs });
      }
    }

    metric("events.bulk_created", createdEvents.length, { skippedDuplicates: String(skippedDuplicates) });

    return Response.json({
      data: {
        createdCount: createdEvents.length,
        skippedDuplicates,
        events: createdEvents,
      },
    });
  }

  return null;
}
