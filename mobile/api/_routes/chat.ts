import crypto from "node:crypto";
import { metric } from "@vercel/functions";
import type { TokenPayload } from "../_lib/auth";
import { isRateLimited, isValidIso, mapEventRow, readJson, VALID_CATEGORIES, type DbClient } from "../_lib/http";
import { callLLM, callLLMWithWebSearch, labelForFactKey, transcribeAudio } from "../_lib/llm";
import { buildFreeSlotsSummaryVN } from "../_lib/scheduleParser";
import { buildWeekRefVN, formatVNTime, getVNDateKey } from "../_lib/time";
import { buildRoleSummary } from "../_lib/workspaces";

const SCHEDULE_OR_MEMORY_INTENT_RE =
  /(thêm|tạo|đặt|lên|xếp|sắp xếp|lập kế hoạch|sửa|đổi|dời|xóa|xoá|hủy|huỷ|hoàn thành|xong)\s*(lịch|kế hoạch|thời khóa biểu|tkb|sự kiện|cuộc họp|buổi|việc|nhắc)|lịch\s*(hôm nay|ngày mai|tuần|của tôi|rảnh|trống|học|làm|sắp tới)|khung giờ\s*(rảnh|trống)|hôm nay\s*(tôi\s*)?(có|mấy)\s*(lịch|sự kiện|việc)|tôi là ai|tên tôi|vai trò của tôi|quyền của tôi|ghi nhớ|nhớ giúp|nhắc tôi|nhắc lịch|pomodoro|workspace|nhóm của tôi/i;

const WEB_SEARCH_INTENT_RE =
  /(tin tức|mới nhất|hiện nay|hiện tại|bây giờ|đang bị|bị bệnh|bị sao|nổi tiếng|tiktok|facebook|youtube|instagram|thời tiết|nhiệt độ|mưa không|giá vàng|tỷ giá|chứng khoán|bitcoin|bóng đá|tỷ số|trận đấu|trên mạng|google|tra cứu|tìm kiếm|ai là|là ai|ở đâu|khi nào|bao nhiêu tuổi|sinh năm|vì sao|tại sao|như thế nào|bạn biết|cho tôi biết|kể về|review|phim|ca sĩ|diễn viên|streamer|youtuber|idol|scandal|drama)/i;

function shouldUseWebSearch(msg: string): boolean {
  if (SCHEDULE_OR_MEMORY_INTENT_RE.test(msg)) return false;
  return WEB_SEARCH_INTENT_RE.test(msg);
}

export async function handleChatRoutes(
  req: Request,
  path: string,
  method: string,
  db: DbClient,
  auth: TokenPayload
): Promise<Response | null> {
  const userId = auth.sub;

  if (path === "/chat/status" && method === "GET") {
    const memRows = await db.sql`SELECT COUNT(*)::int AS cnt FROM sw_memories WHERE user_id = ${userId}`;
    return Response.json({
      data: {
        geminiConfigured: Boolean(process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY),
        provider: process.env.GEMINI_API_KEY ? "gemini" : "groq",
        memoryCount: memRows[0]?.cnt ?? 0,
      },
    });
  }

  if (path === "/chat/history" && method === "GET") {
    const rows = await db.sql`
      SELECT id, role, content, actions_taken, created_at
      FROM (
        SELECT id, role, content, actions_taken, created_at, seq
        FROM sw_chat_messages
        WHERE user_id = ${userId}
        ORDER BY seq DESC
        LIMIT 80
      ) sub
      ORDER BY seq ASC
    `;
    return Response.json({
      data: rows.map((r: any) => ({
        id: r.id,
        role: r.role,
        content: r.content,
        actionsTaken: r.actions_taken,
        createdAt: new Date(r.created_at).toISOString(),
      })),
    });
  }

  if (path === "/chat/history" && method === "DELETE") {
    await db.sql`DELETE FROM sw_chat_messages WHERE user_id = ${userId}`;
    return Response.json({ success: true });
  }

  if (path === "/chat/memories" && method === "GET") {
    const rows = await db.sql`
      SELECT id, category, fact_key, fact_value, updated_at
      FROM sw_memories WHERE user_id = ${userId}
      ORDER BY updated_at DESC
    `;
    return Response.json({
      data: rows.map((r: any) => ({
        id: r.id,
        category: r.category,
        factKey: r.fact_key,
        factValue: r.fact_value,
        label: labelForFactKey(r.fact_key),
        updatedAt: new Date(r.updated_at).toISOString(),
      })),
    });
  }

  const memDelMatch = path.match(/^\/chat\/memories\/([^/]+)$/);
  if (memDelMatch && method === "DELETE") {
    await db.sql`DELETE FROM sw_memories WHERE id = ${memDelMatch[1]} AND user_id = ${userId}`;
    return Response.json({ success: true });
  }

  if (path === "/chat/transcribe" && method === "POST") {
    if (isRateLimited(`stt:${userId}`, 30, 10 * 60_000)) {
      return Response.json({ error: "Bạn đang dùng giọng nói quá nhanh. Vui lòng thử lại sau ít phút." }, { status: 429 });
    }
    let formData: FormData;
    try {
      formData = await req.formData();
    } catch {
      return Response.json({ error: "Dữ liệu âm thanh không hợp lệ." }, { status: 400 });
    }
    const audioEntry = formData.get("file");
    if (!audioEntry || typeof audioEntry === "string") {
      return Response.json({ error: "Thiếu tệp ghi âm (file)." }, { status: 400 });
    }
    const maxBytes = 4 * 1024 * 1024;
    if (audioEntry.size <= 0 || audioEntry.size > maxBytes) {
      return Response.json(
        { error: audioEntry.size > maxBytes ? "Đoạn ghi âm quá dài (tối đa 4MB)." : "Đoạn ghi âm rỗng." },
        { status: 400 }
      );
    }
    const arrayBuf = await audioEntry.arrayBuffer();
    const bytes = new Uint8Array(arrayBuf);
    const mimeType = audioEntry.type || String(formData.get("mimeType") || "audio/webm");
    const result = await transcribeAudio(bytes, mimeType);
    return Response.json({ data: result });
  }

  if (path === "/chat/message" && method === "POST") {
    const startedAt = performance.now();
    const recentChat = await db.sql`
      SELECT COUNT(*)::int AS cnt FROM sw_chat_messages
      WHERE user_id = ${userId} AND role = 'user' AND created_at > NOW() - INTERVAL '10 minutes'
    `;
    if ((recentChat[0]?.cnt ?? 0) >= 30) {
      metric("chat.message", 1, { outcome: "rate_limited" });
      return Response.json({ error: "Bạn đang nhắn quá nhanh. Vui lòng thử lại sau ít phút." }, { status: 429 });
    }

    const parsed = await readJson<{ message?: string }>(req);
    if (!parsed.ok) return Response.json({ error: "Dữ liệu tin nhắn không hợp lệ." }, { status: 400 });
    const cleanMsg = String(parsed.data.message || "").trim();
    if (!cleanMsg || cleanMsg.length > 2000) {
      return Response.json({ error: "Tin nhắn cần từ 1 đến 2000 ký tự." }, { status: 400 });
    }

    const [evRows, memRows, histRows, roleSummary] = await Promise.all([
      db.sql`SELECT * FROM sw_events WHERE user_id = ${userId} ORDER BY start_at ASC LIMIT 60`,
      db.sql`SELECT category, fact_key, fact_value FROM sw_memories WHERE user_id = ${userId}`,
      db.sql`SELECT role, content FROM sw_chat_messages WHERE user_id = ${userId} ORDER BY seq DESC LIMIT 8`,
      buildRoleSummary(db, userId),
    ]);

    const compactEvents = evRows.map((r: any) => {
      const mapped = mapEventRow(r);
      return {
        ...mapped,
        dateVN: getVNDateKey(mapped.start),
        timeVN: `${formatVNTime(mapped.start)} - ${formatVNTime(mapped.end)}`,
      };
    });

    const memoryText = memRows.length
      ? memRows.map((m: any) => `- [${m.category}] ${labelForFactKey(m.fact_key)} (${m.fact_key}): ${m.fact_value}`).join("\n")
      : "- Chưa có ghi nhớ.";

    const roleText = roleSummary.hasWorkspace
      ? roleSummary.workspaces.map((w: any) => `- ${w.workspaceName} (${w.workspaceTypeLabel}): ${w.positionLabel}`).join("\n")
      : `- ${roleSummary.primaryLabel}`;

    const freeSlotsText = buildFreeSlotsSummaryVN(
      compactEvents.map((e) => ({ id: e.id, title: e.title, start: e.start, end: e.end, category: e.category })),
      7
    );

    const sysPrompt = `Bạn là SmartWeek Super-AI — trợ lý quản lý & tối ưu lịch tuần cực thông minh có trí nhớ dài hạn trong PostgreSQL. Trả lời bằng tiếng Việt tự nhiên, súc tích, sắc sảo và chủ động.

Hồ sơ: ${auth.name} (${auth.email})
Vai trò:
${roleText}

Bộ nhớ dài hạn (LUÔN tôn trọng thói quen/sở thích này khi tư vấn & xếp lịch):
${memoryText}

${buildWeekRefVN(14)}

KHUNG GIỜ TRỐNG THỰC TẾ 7 NGÀY TỚI (đã trừ lịch bận — BẮT BUỘC chọn trong khung trống này khi tự xếp lịch để KHÔNG bao giờ xếp trùng):
${freeSlotsText}

Lịch hiện tại (BẮT BUỘC dùng trường dateVN và timeVN khi nhắc đến ngày/giờ cho người dùng, KHÔNG dùng giờ UTC):
${JSON.stringify(compactEvents)}

CHỈ trả về JSON hợp lệ theo mẫu:
{
  "message": "Câu trả lời thông minh cho người dùng (dùng giờ Việt Nam UTC+7, giải thích ngắn gọn lý do chọn khung giờ và cảnh báo nếu có trùng lịch)",
  "actions": [
    { "type": "CREATE_EVENT", "data": { "title": "...", "start": "YYYY-MM-DDTHH:mm:00+07:00", "end": "YYYY-MM-DDTHH:mm:00+07:00", "category": "study|work|personal|urgent", "location": "...", "description": "...", "priority": 3, "pomodoroCount": 2 } }
  ],
  "memories": [
    { "category": "profile|preference|habit|goal|note", "factKey": "snake_case", "factValue": "..." }
  ]
}
Quy tắc thông minh:
- Khi người dùng nhờ lên kế hoạch/xếp nhiều buổi (VD: "xếp cho tôi 3 buổi ôn thi tuần này", "lập lịch học từ danh sách việc sau"): HÃY tự chia vào các KHUNG GIỜ TRỐNG phù hợp nhất (chừa nghỉ trưa 12:00–13:30, tôn trọng thói quen trong Bộ nhớ, tự ước lượng priority 1–5 và pomodoroCount) và trả về NHIỀU action CREATE_EVENT cùng lúc (tối đa 12 lịch/lượt).
- Trước khi tạo lịch có giờ cố định: kiểm tra xem có trùng với Lịch hiện tại không; nếu trùng, hãy cảnh báo rõ trong message và đề xuất khung giờ trống thay thế.
- Chỉ dùng định dạng ISO +07:00 (end > start).
- Có thể trả UPDATE_EVENT (kèm id) hoặc DELETE_EVENT (kèm id) khi người dùng yêu cầu sửa/xóa lịch cụ thể.
- Luôn trích xuất và lưu thông tin cá nhân mới (tên, ngành học, sở thích, thói quen, khung giờ thích học, mục tiêu) vào memories.`;

    const useSearch = shouldUseWebSearch(cleanMsg);
    if (useSearch) {
      try {
        const searchSysPrompt = `Bạn là SmartWeek AI — trợ lý thông minh có khả năng tra cứu Google thời gian thực.
Hãy trả lời bằng tiếng Việt tự nhiên, ngắn gọn, chính xác, dựa trên kết quả tìm kiếm Google mới nhất (nếu có).
Hồ sơ người dùng: ${auth.name} (${auth.email}).
${buildWeekRefVN()}
Nếu thông tin chưa rõ ràng hoặc có nhiều nguồn khác nhau, hãy nêu rõ khách quan.`;

        const searchRes = await callLLMWithWebSearch(searchSysPrompt, cleanMsg, histRows.reverse() as any);
        const sourceSuffix =
          searchRes.sources.length > 0
            ? `\n\n🌐 Nguồn tra cứu: ${searchRes.sources.map((s) => s.title).join(" • ")}`
            : "";
        const finalReply = `${searchRes.text}${sourceSuffix}`;

        await db.sql`
          INSERT INTO sw_chat_messages (id, user_id, role, content, actions_taken)
          VALUES (${`msg-${crypto.randomUUID()}`}, ${userId}, 'user', ${cleanMsg}, NULL)
        `;
        await db.sql`
          INSERT INTO sw_chat_messages (id, user_id, role, content, actions_taken)
          VALUES (${`msg-${crypto.randomUUID()}`}, ${userId}, 'assistant', ${finalReply}, NULL)
        `;

        metric("chat.message", 1, { outcome: "success", provider: searchRes.provider });
        metric("chat.duration_ms", performance.now() - startedAt, { outcome: "success" });

        return Response.json({
          data: {
            message: finalReply,
            actions: [],
            appliedOnServer: false,
            memoriesSaved: 0,
            provider: searchRes.provider,
            model: searchRes.model,
            webSearched: true,
          },
        });
      } catch (searchErr) {
        console.warn("Web search fallback to standard LLM:", searchErr);
      }
    }

    const llmRes = await callLLM(sysPrompt, cleanMsg, histRows.reverse() as any);
    let llmParsed: any = {};
    try {
      const cleaned = llmRes.text.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
      llmParsed = JSON.parse(cleaned);
    } catch {
      llmParsed = { message: llmRes.text, actions: [], memories: [] };
    }

    const replyText = String(llmParsed.message || "Tôi đã ghi nhận yêu cầu của bạn.");
    const rawActions = Array.isArray(llmParsed.actions) ? llmParsed.actions : [];
    const memories = Array.isArray(llmParsed.memories) ? llmParsed.memories : [];

    let serverAppliedCount = 0;
    const returnedActions: any[] = [];
    for (const act of rawActions.slice(0, 12)) {
      if (act?.type === "CREATE_EVENT" && act.data?.title && isValidIso(act.data?.start) && isValidIso(act.data?.end)) {
        if (Date.parse(act.data.end) > Date.parse(act.data.start)) {
          try {
            const evId = `ev-${crypto.randomUUID()}`;
            const cat = VALID_CATEGORIES.has(act.data.category) ? act.data.category : "study";
            const prio = Math.min(5, Math.max(1, Math.round(Number(act.data.priority ?? 2) || 2)));
            const pomo = Math.min(20, Math.max(0, Math.round(Number(act.data.pomodoroCount ?? 0) || 0)));
            const desc = act.data.description ? String(act.data.description).trim().slice(0, 500) : null;
            await db.sql`
              INSERT INTO sw_events (id, user_id, title, location, description, start_at, end_at, category, priority, pomodoro_count)
              VALUES (
                ${evId}, ${userId}, ${String(act.data.title).trim().slice(0, 200)},
                ${act.data.location ? String(act.data.location).trim().slice(0, 120) : null},
                ${desc},
                ${act.data.start}, ${act.data.end}, ${cat}, ${prio}, ${pomo}
              )
            `;
            serverAppliedCount++;
            returnedActions.push({ ...act, appliedOnServer: true, createdId: evId });
          } catch (e) {
            console.warn("Skipped invalid AI CREATE_EVENT:", e);
          }
        }
      } else if (act?.type === "UPDATE_EVENT" || act?.type === "DELETE_EVENT") {
        returnedActions.push({ ...act, appliedOnServer: false });
      }
    }

    let memoriesSaved = 0;
    for (const m of memories) {
      if (m?.factKey && m?.factValue) {
        const fk = String(m.factKey).trim().toLowerCase().slice(0, 60);
        const fv = String(m.factValue).trim().slice(0, 200);
        if (fk && fv) {
          await db.sql`
            INSERT INTO sw_memories (id, user_id, category, fact_key, fact_value, updated_at)
            VALUES (${`mem-${crypto.randomUUID()}`}, ${userId}, ${String(m.category || "note").slice(0, 30)}, ${fk}, ${fv}, NOW())
            ON CONFLICT (user_id, fact_key) DO UPDATE SET fact_value = EXCLUDED.fact_value, updated_at = NOW()
          `;
          memoriesSaved++;
        }
      }
    }

    await db.sql`
      INSERT INTO sw_chat_messages (id, user_id, role, content, actions_taken)
      VALUES (${`msg-${crypto.randomUUID()}`}, ${userId}, 'user', ${cleanMsg}, NULL)
    `;
    await db.sql`
      INSERT INTO sw_chat_messages (id, user_id, role, content, actions_taken)
      VALUES (
        ${`msg-${crypto.randomUUID()}`}, ${userId}, 'assistant', ${replyText},
        ${returnedActions.length ? JSON.stringify(returnedActions) : null}
      )
    `;

    metric("chat.message", 1, { outcome: "success", provider: llmRes.provider });
    metric("chat.duration_ms", performance.now() - startedAt, { outcome: "success" });

    return Response.json({
      data: {
        message: replyText,
        actions: returnedActions,
        appliedOnServer: serverAppliedCount > 0,
        memoriesSaved,
        provider: llmRes.provider,
        model: llmRes.model,
      },
    });
  }

  return null;
}
