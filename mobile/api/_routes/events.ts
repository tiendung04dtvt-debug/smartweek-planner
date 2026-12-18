import crypto from "node:crypto";
import { metric } from "@vercel/functions";
import { isValidIso, mapEventRow, readJson, VALID_CATEGORIES, type DbClient } from "../_lib/http";
import { getVNDateKey } from "../_lib/time";

export async function handleEventsAndReportsRoutes(
  req: Request,
  url: URL,
  path: string,
  method: string,
  db: DbClient,
  userId: string
): Promise<Response | null> {
  if (path === "/events" && method === "GET") {
    const startParam = url.searchParams.get("start");
    const endParam = url.searchParams.get("end");
    const start = isValidIso(startParam) ? startParam : new Date(Date.now() - 7 * 86_400_000).toISOString();
    const end = isValidIso(endParam) ? endParam : new Date(Date.now() + 14 * 86_400_000).toISOString();
    const rows = await db.sql`
      SELECT * FROM sw_events
      WHERE (
        user_id = ${userId}
        OR workspace_id IN (SELECT workspace_id FROM sw_workspace_members WHERE user_id = ${userId})
      )
      AND start_at >= ${start} AND start_at <= ${end}
      ORDER BY start_at ASC
    `;
    return Response.json({ data: rows.map(mapEventRow) });
  }

  if (path === "/events" && method === "POST") {
    const parsed = await readJson<any>(req);
    if (!parsed.ok) return Response.json({ error: "Dữ liệu sự kiện không hợp lệ." }, { status: 400 });
    const body = parsed.data;
    const title = String(body.title || "").trim();
    if (!title || title.length > 200) {
      return Response.json({ error: "Tiêu đề sự kiện cần từ 1 đến 200 ký tự." }, { status: 400 });
    }
    if (!isValidIso(body.start) || !isValidIso(body.end) || Date.parse(body.end) <= Date.parse(body.start)) {
      return Response.json({ error: "Thời gian bắt đầu/kết thúc không hợp lệ." }, { status: 400 });
    }
    const category = VALID_CATEGORIES.has(body.category) ? body.category : "study";
    const priority = Math.min(5, Math.max(1, Number(body.priority ?? 1) || 1));
    const pomodoroCount = Math.min(20, Math.max(0, Number(body.pomodoroCount ?? 0) || 0));

    const id = `ev-${crypto.randomUUID()}`;
    const rows = await db.sql`
      INSERT INTO sw_events (id, user_id, title, location, description, start_at, end_at, category, priority, pomodoro_count, workspace_id)
      VALUES (
        ${id}, ${userId}, ${title},
        ${body.location ? String(body.location).trim().slice(0, 120) : null},
        ${body.description ? String(body.description).trim().slice(0, 1000) : null},
        ${body.start}, ${body.end}, ${category}, ${priority}, ${pomodoroCount},
        ${body.workspaceId ? String(body.workspaceId) : null}
      )
      RETURNING *
    `;
    metric("events.created", 1, { category });
    return Response.json({ data: mapEventRow(rows[0]) });
  }

  const completeMatch = path.match(/^\/events\/([^/]+)\/complete$/);
  if (completeMatch && method === "PATCH") {
    const parsed = await readJson<{ isCompleted?: boolean }>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });
    const rows = await db.sql`
      UPDATE sw_events SET is_completed = ${Boolean(parsed.data.isCompleted)}
      WHERE id = ${completeMatch[1]} AND user_id = ${userId}
      RETURNING *
    `;
    if (!rows[0]) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    return Response.json({ data: mapEventRow(rows[0]) });
  }

  const rescheduleMatch = path.match(/^\/events\/([^/]+)\/suggest-reschedule$/);
  if (rescheduleMatch && method === "POST") {
    const parsed = await readJson<{ searchFrom?: string; searchTo?: string; count?: number }>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });
    const targetRows = await db.sql`
      SELECT * FROM sw_events WHERE id = ${rescheduleMatch[1]} AND user_id = ${userId} LIMIT 1
    `;
    const target = targetRows[0];
    if (!target) return Response.json({ error: "NOT_FOUND" }, { status: 404 });

    const durationMs = Math.max(
      30 * 60_000,
      new Date(target.end_at).getTime() - new Date(target.start_at).getTime()
    );
    const fromIso = isValidIso(parsed.data.searchFrom) ? parsed.data.searchFrom : new Date().toISOString();
    const toIso = isValidIso(parsed.data.searchTo)
      ? parsed.data.searchTo
      : new Date(Date.parse(fromIso) + 4 * 86_400_000).toISOString();
    const maxCount = Math.min(5, Math.max(1, Number(parsed.data.count ?? 3) || 3));

    const busyRows = await db.sql`
      SELECT id, start_at, end_at FROM sw_events
      WHERE user_id = ${userId} AND id != ${target.id}
        AND end_at >= ${fromIso} AND start_at <= ${toIso}
    `;

    const startDayYmd = getVNDateKey(fromIso);
    const baseNoon = new Date(`${startDayYmd}T12:00:00+07:00`);
    const preferredHours =
      target.category === "study"
        ? [19, 14, 9, 16, 20]
        : target.category === "work"
          ? [9, 10, 14, 15, 16]
          : [17, 18, 8, 19, 12];

    const candidates: Array<{ start: string; end: string; score: number; reasons: string[] }> = [];
    for (let dayOffset = 0; dayOffset < 4 && candidates.length < maxCount; dayOffset++) {
      const d = new Date(baseNoon.getTime() + dayOffset * 86_400_000);
      const ymd = getVNDateKey(d);
      for (const h of preferredHours) {
        if (candidates.length >= maxCount) break;
        const candStartMs = new Date(`${ymd}T${String(h).padStart(2, "0")}:00:00+07:00`).getTime();
        if (candStartMs < Date.now() + 15 * 60_000) continue;
        const candEndMs = candStartMs + durationMs;
        const overlaps = busyRows.some((b: any) => {
          const bs = new Date(b.start_at).getTime();
          const be = new Date(b.end_at).getTime();
          return Math.max(candStartMs, bs) < Math.min(candEndMs, be);
        });
        if (!overlaps) {
          candidates.push({
            start: new Date(candStartMs).toISOString(),
            end: new Date(candEndMs).toISOString(),
            score: Math.max(70, 96 - candidates.length * 7 - dayOffset * 3),
            reasons: [`Khung giờ trống không trùng lịch (${ymd} ${String(h).padStart(2, "0")}:00 giờ VN)`],
          });
        }
      }
    }

    return Response.json({
      data: {
        eventId: target.id,
        eventTitle: target.title,
        candidates,
      },
    });
  }

  const eventMatch = path.match(/^\/events\/([^/]+)$/);
  if (eventMatch && method === "PATCH") {
    const parsed = await readJson<any>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });
    const body = parsed.data;
    const existing = await db.sql`SELECT * FROM sw_events WHERE id = ${eventMatch[1]} AND user_id = ${userId} LIMIT 1`;
    if (!existing[0]) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    const cur = existing[0];

    const nextTitle = body.title !== undefined ? String(body.title).trim() : cur.title;
    if (!nextTitle || nextTitle.length > 200) {
      return Response.json({ error: "Tiêu đề sự kiện không hợp lệ." }, { status: 400 });
    }
    const nextStart = body.start !== undefined ? body.start : cur.start_at;
    const nextEnd = body.end !== undefined ? body.end : cur.end_at;
    if (
      !isValidIso(String(nextStart)) ||
      !isValidIso(String(nextEnd)) ||
      Date.parse(String(nextEnd)) <= Date.parse(String(nextStart))
    ) {
      return Response.json({ error: "Thời gian bắt đầu/kết thúc không hợp lệ." }, { status: 400 });
    }

    const rows = await db.sql`
      UPDATE sw_events
      SET title = ${nextTitle},
          location = ${body.location !== undefined ? (body.location ? String(body.location).trim().slice(0, 120) : null) : cur.location},
          description = ${body.description !== undefined ? (body.description ? String(body.description).trim().slice(0, 1000) : null) : cur.description},
          start_at = ${nextStart},
          end_at = ${nextEnd},
          category = ${body.category && VALID_CATEGORIES.has(body.category) ? body.category : cur.category},
          priority = ${body.priority !== undefined ? Math.min(5, Math.max(1, Number(body.priority) || 1)) : cur.priority},
          is_completed = ${body.isCompleted !== undefined ? Boolean(body.isCompleted) : cur.is_completed},
          pomodoro_count = ${body.pomodoroCount !== undefined ? Math.min(20, Math.max(0, Number(body.pomodoroCount) || 0)) : cur.pomodoro_count},
          workspace_id = ${body.workspaceId !== undefined ? (body.workspaceId || null) : cur.workspace_id}
      WHERE id = ${eventMatch[1]} AND user_id = ${userId}
      RETURNING *
    `;
    return Response.json({ data: mapEventRow(rows[0]) });
  }

  if (eventMatch && method === "DELETE") {
    await db.sql`DELETE FROM sw_events WHERE id = ${eventMatch[1]} AND user_id = ${userId}`;
    return Response.json({ success: true });
  }

  // ─── Reports ───────────────────────────────────────────────────
  if (path === "/reports/week" && method === "GET") {
    const weekStartParam = url.searchParams.get("weekStart");
    const weekStart = isValidIso(weekStartParam) ? new Date(weekStartParam) : new Date();
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    const rows = await db.sql`
      SELECT * FROM sw_events
      WHERE user_id = ${userId} AND start_at >= ${weekStart.toISOString()} AND start_at < ${weekEnd.toISOString()}
    `;
    const timeByCategory: Record<string, number> = { study: 0, work: 0, personal: 0, urgent: 0 };
    let completedEvents = 0;
    let pomodoroTotal = 0;
    for (const r of rows) {
      if (r.is_completed) completedEvents++;
      pomodoroTotal += Number(r.pomodoro_count ?? 0);
      const mins = Math.max(15, Math.round((new Date(r.end_at).getTime() - new Date(r.start_at).getTime()) / 60_000));
      const cat = VALID_CATEGORIES.has(r.category) ? r.category : "study";
      timeByCategory[cat] = (timeByCategory[cat] || 0) + mins;
    }
    const totalEvents = rows.length;
    const completionRate = totalEvents > 0 ? Math.round((completedEvents / totalEvents) * 100) : 0;
    return Response.json({
      data: {
        weekStart: weekStart.toISOString(),
        weekEnd: weekEnd.toISOString(),
        totalEvents,
        completedEvents,
        completionRate,
        timeByCategory,
        pomodoroTotal,
        aiSummary:
          totalEvents === 0
            ? "Tuần này chưa có sự kiện nào."
            : `Tuần này có ${totalEvents} lịch, đã hoàn thành ${completedEvents}/${totalEvents} (${completionRate}%).`,
      },
    });
  }

  return null;
}
