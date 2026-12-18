import crypto from "node:crypto";
import { metric } from "@vercel/functions";
import { hashPassword, signTokenPair, verifyJwt, verifyPassword, type TokenPayload } from "../_lib/auth";
import { EMAIL_RE, isRateLimited, readJson, type DbClient } from "../_lib/http";
import { makeVNIso } from "../_lib/time";
import { buildRoleSummary } from "../_lib/workspaces";

async function ensureDemoSeeded(db: DbClient) {
  const demoEmail = "demo@smartweek.vn";
  const existing = await db.sql`SELECT id FROM sw_users WHERE email = ${demoEmail} LIMIT 1`;
  let userId = existing[0]?.id as string | undefined;
  if (!userId) {
    userId = "demo-user-1";
    await db.sql`
      INSERT INTO sw_users (id, email, name, password_hash)
      VALUES (${userId}, ${demoEmail}, 'SmartWeek Demo', ${hashPassword("SmartWeek#2026")})
      ON CONFLICT (email) DO NOTHING
    `;
  }
  const evCount = await db.sql`SELECT COUNT(*)::int AS cnt FROM sw_events WHERE user_id = ${userId}`;
  if ((evCount[0]?.cnt ?? 0) === 0) {
    await db.sql`
      INSERT INTO sw_events (id, user_id, title, location, description, start_at, end_at, category, priority, pomodoro_count)
      VALUES
        (${`seed-${userId}-1`}, ${userId}, 'Họp lập kế hoạch tuần', 'Phòng A204', 'Tổng kết mục tiêu tuần', ${makeVNIso(0, 9, 0)}, ${makeVNIso(0, 10, 30)}, 'work', 2, 2),
        (${`seed-${userId}-2`}, ${userId}, 'Ôn tập Công nghệ phần mềm', 'Thư viện Tầng 3', 'Kiến trúc & kiểm thử', ${makeVNIso(0, 14, 0)}, ${makeVNIso(0, 16, 0)}, 'study', 2, 3),
        (${`seed-${userId}-3`}, ${userId}, 'Tập thể dục & chạy bộ', 'Công viên', NULL, ${makeVNIso(0, 17, 30)}, ${makeVNIso(0, 18, 30)}, 'personal', 1, 0),
        (${`seed-${userId}-4`}, ${userId}, 'Nộp báo cáo tiến độ đồ án', 'Online Portal', NULL, ${makeVNIso(1, 20, 0)}, ${makeVNIso(1, 21, 0)}, 'urgent', 3, 1)
      ON CONFLICT (id) DO NOTHING
    `;
  }
}

export async function handlePublicAuthRoutes(
  req: Request,
  path: string,
  method: string,
  db: DbClient,
  clientIp: string
): Promise<Response | null> {
  if (path === "/auth/login" && method === "POST") {
    if (isRateLimited(`auth:${clientIp}`, 30, 10 * 60_000)) {
      metric("auth.login", 1, { outcome: "rate_limited" });
      return Response.json({ error: "Quá nhiều lần thử đăng nhập. Vui lòng thử lại sau." }, { status: 429 });
    }
    const parsed = await readJson<{ email?: string; password?: string }>(req);
    if (!parsed.ok) return Response.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });

    await ensureDemoSeeded(db);
    const cleanEmail = String(parsed.data.email || "").trim().toLowerCase();
    const rawPassword = String(parsed.data.password || "");
    if (!EMAIL_RE.test(cleanEmail) || !rawPassword) {
      return Response.json({ error: "Email hoặc mật khẩu không hợp lệ." }, { status: 400 });
    }

    const rows = await db.sql`SELECT id, email, name, password_hash FROM sw_users WHERE email = ${cleanEmail} LIMIT 1`;
    const u = rows[0];
    const check = u ? verifyPassword(rawPassword, String(u.password_hash || "")) : { ok: false, needsUpgrade: false };
    if (!u || !check.ok) {
      metric("auth.login", 1, { outcome: "invalid_credentials" });
      return Response.json({ error: "Email hoặc mật khẩu không đúng." }, { status: 401 });
    }

    if (check.needsUpgrade) {
      await db.sql`UPDATE sw_users SET password_hash = ${hashPassword(rawPassword)} WHERE id = ${u.id}`;
    }

    const user = { id: u.id, email: u.email, name: u.name, systemRole: "USER" };
    const roleSummary = await buildRoleSummary(db, u.id);
    const { accessToken, refreshToken } = signTokenPair({ sub: u.id, email: u.email, name: u.name });
    metric("auth.login", 1, { outcome: "success" });
    return Response.json({ data: { user, roleSummary, accessToken, refreshToken } });
  }

  if (path === "/auth/register" && method === "POST") {
    if (isRateLimited(`reg:${clientIp}`, 15, 10 * 60_000)) {
      metric("auth.register", 1, { outcome: "rate_limited" });
      return Response.json({ error: "Quá nhiều yêu cầu đăng ký. Vui lòng thử lại sau." }, { status: 429 });
    }
    const parsed = await readJson<{ email?: string; password?: string; name?: string }>(req);
    if (!parsed.ok) return Response.json({ error: "Dữ liệu JSON không hợp lệ." }, { status: 400 });

    const cleanEmail = String(parsed.data.email || "").trim().toLowerCase();
    const rawPassword = String(parsed.data.password || "");
    const cleanName = String(parsed.data.name || "").trim();

    if (!EMAIL_RE.test(cleanEmail)) {
      return Response.json({ error: "Định dạng email không hợp lệ." }, { status: 400 });
    }
    if (cleanName.length < 2 || cleanName.length > 80) {
      return Response.json({ error: "Họ và tên cần từ 2 đến 80 ký tự." }, { status: 400 });
    }
    if (rawPassword.length < 8 || rawPassword.length > 128) {
      return Response.json({ error: "Mật khẩu cần từ 8 đến 128 ký tự." }, { status: 400 });
    }

    const exists = await db.sql`SELECT id FROM sw_users WHERE email = ${cleanEmail} LIMIT 1`;
    if (exists.length > 0) {
      metric("auth.register", 1, { outcome: "conflict" });
      return Response.json({ error: "Email này đã được đăng ký." }, { status: 409 });
    }

    const id = `u-${crypto.randomUUID()}`;
    await db.sql`
      INSERT INTO sw_users (id, email, name, password_hash)
      VALUES (${id}, ${cleanEmail}, ${cleanName}, ${hashPassword(rawPassword)})
    `;
    const user = { id, email: cleanEmail, name: cleanName, systemRole: "USER" };
    const roleSummary = await buildRoleSummary(db, id);
    const { accessToken, refreshToken } = signTokenPair({ sub: id, email: cleanEmail, name: cleanName });
    metric("auth.register", 1, { outcome: "success" });
    return Response.json({ data: { user, roleSummary, accessToken, refreshToken } });
  }

  if (path === "/auth/refresh" && method === "POST") {
    const parsed = await readJson<{ refreshToken?: string }>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });
    const verified = verifyJwt(parsed.data.refreshToken || null, "refresh");
    if (!verified) return Response.json({ error: "INVALID_TOKEN" }, { status: 401 });
    const { accessToken, refreshToken } = signTokenPair({
      sub: verified.sub,
      email: verified.email,
      name: verified.name,
    });
    return Response.json({ data: { accessToken, refreshToken } });
  }

  return null;
}

export async function handleAuthMeRoute(
  path: string,
  method: string,
  db: DbClient,
  auth: TokenPayload
): Promise<Response | null> {
  if (path === "/auth/me" && method === "GET") {
    const roleSummary = await buildRoleSummary(db, auth.sub);
    return Response.json({
      data: {
        user: { id: auth.sub, email: auth.email, name: auth.name, systemRole: "USER" },
        roleSummary,
      },
    });
  }
  return null;
}
