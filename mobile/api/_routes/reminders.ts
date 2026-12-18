import { readJson, type DbClient } from "../_lib/http";
import { formatVNTime } from "../_lib/time";

export async function handleReminderRoutes(
  req: Request,
  path: string,
  method: string,
  db: DbClient,
  userId: string
): Promise<Response | null> {
  if (path === "/reminders/settings" && method === "GET") {
    const rows = await db.sql`SELECT * FROM sw_reminder_settings WHERE user_id = ${userId} LIMIT 1`;
    const s = rows[0];
    return Response.json({
      data: {
        enabled: s ? Boolean(s.enabled) : true,
        minutesBefore: s?.minutes_before ?? 15,
        inAppEnabled: s ? Boolean(s.in_app_enabled) : true,
      },
    });
  }

  if (path === "/reminders/settings" && method === "PUT") {
    const parsed = await readJson<any>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });
    const body = parsed.data;
    const mins = Math.min(180, Math.max(1, Number(body.minutesBefore ?? 15) || 15));
    await db.sql`
      INSERT INTO sw_reminder_settings (user_id, enabled, minutes_before, in_app_enabled, telegram_enabled)
      VALUES (${userId}, ${Boolean(body.enabled)}, ${mins}, ${Boolean(body.inAppEnabled)}, FALSE)
      ON CONFLICT (user_id) DO UPDATE SET
        enabled = EXCLUDED.enabled,
        minutes_before = EXCLUDED.minutes_before,
        in_app_enabled = EXCLUDED.in_app_enabled,
        telegram_enabled = FALSE
    `;
    return Response.json({
      data: {
        enabled: Boolean(body.enabled),
        minutesBefore: mins,
        inAppEnabled: Boolean(body.inAppEnabled),
      },
    });
  }

  if (path === "/reminders/due" && method === "GET") {
    const prefRows = await db.sql`SELECT * FROM sw_reminder_settings WHERE user_id = ${userId} LIMIT 1`;
    const pref = prefRows[0];
    const enabled = pref ? Boolean(pref.enabled) : true;
    const inApp = pref ? Boolean(pref.in_app_enabled) : true;
    const minsBefore = pref?.minutes_before ?? 15;
    if (!enabled || !inApp) return Response.json({ data: [] });

    const nowIso = new Date().toISOString();
    const windowEndIso = new Date(Date.now() + minsBefore * 60_000).toISOString();
    const dueRows = await db.sql`
      SELECT e.* FROM sw_events e
      LEFT JOIN sw_reminder_acks a ON a.user_id = ${userId} AND a.event_id = e.id
      WHERE e.user_id = ${userId}
        AND e.is_completed = FALSE
        AND a.event_id IS NULL
        AND e.start_at >= ${nowIso}
        AND e.start_at <= ${windowEndIso}
      ORDER BY e.start_at ASC
      LIMIT 5
    `;
    return Response.json({
      data: dueRows.map((ev: any) => ({
        id: `due-${ev.id}`,
        eventId: ev.id,
        title: `Sắp diễn ra: ${ev.title}`,
        body: ev.location
          ? `Bắt đầu lúc ${formatVNTime(ev.start_at)} tại ${ev.location}`
          : `Bắt đầu lúc ${formatVNTime(ev.start_at)}`,
        timeLabel: formatVNTime(ev.start_at),
        minutesBefore: minsBefore,
      })),
    });
  }

  const ackMatch = path.match(/^\/reminders\/([^/]+)\/ack$/);
  if (ackMatch && method === "POST") {
    const eventId = ackMatch[1].replace(/^due-/, "");
    await db.sql`
      INSERT INTO sw_reminder_acks (user_id, event_id, acked_at)
      VALUES (${userId}, ${eventId}, NOW())
      ON CONFLICT (user_id, event_id) DO UPDATE SET acked_at = NOW()
    `;
    return Response.json({ success: true });
  }

  if (path === "/reminders/test" && method === "POST") {
    const d = new Date(Date.now() + 15 * 60_000);
    return Response.json({
      data: {
        notification: {
          id: `test-${Date.now()}`,
          title: "Nhắc lịch thử nghiệm",
          body: "Hệ thống nhắc lịch SmartWeek Cloud đang hoạt động!",
          timeLabel: formatVNTime(d),
        },
        delivery: { inApp: "sent" },
      },
    });
  }

  if (path === "/reminders" && method === "GET") {
    const rows = await db.sql`
      SELECT a.event_id, a.acked_at, e.title, e.start_at, e.location
      FROM sw_reminder_acks a
      LEFT JOIN sw_events e ON e.id = a.event_id
      WHERE a.user_id = ${userId}
      ORDER BY a.acked_at DESC
      LIMIT 10
    `;
    return Response.json({
      data: rows.map((r: any) => ({
        id: `ack-${r.event_id}`,
        channel: "IN_APP",
        status: "SENT",
        remindAt: new Date(r.acked_at).toISOString(),
        event: r.title ? { title: r.title, start: new Date(r.start_at).toISOString(), location: r.location } : undefined,
      })),
    });
  }

  return null;
}
