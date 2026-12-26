import { verifyAuthHeader } from "./_lib/auth";
import { getDb, isDatabaseConfigured } from "./_lib/db";
import { handleAuthMeRoute, handlePublicAuthRoutes } from "./_routes/auth";
import { handleChatRoutes } from "./_routes/chat";
import { handleEventsAndReportsRoutes } from "./_routes/events";
import { handleImportRoutes } from "./_routes/import";
import { handleReminderRoutes } from "./_routes/reminders";
import { handleWorkspaceRoutes } from "./_routes/workspaces";

function resolveApiPath(url: URL): string {
  const rewritten = url.searchParams.getAll("__path");
  if (rewritten.length > 0) {
    const joined = rewritten.join("/").replace(/^\/+/, "");
    return joined ? `/${joined}` : "/";
  }
  const stripped = url.pathname.replace(/^\/api(?=\/|$)/, "");
  return stripped || "/";
}

async function handleApiRequest(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = resolveApiPath(url);
  const method = req.method.toUpperCase();
  const forwarded = req.headers.get("x-forwarded-for") || "";
  const clientIp = forwarded.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "unknown";

  if (method === "OPTIONS") {
    return new Response(null, { status: 204 });
  }

  if (path === "/health") {
    let dbConnected = false;
    if (isDatabaseConfigured()) {
      try {
        const db = await getDb();
        if (db) {
          await db.sql`SELECT 1`;
          dbConnected = true;
        }
      } catch (err) {
        console.error("Health DB check error:", err);
      }
    }
    return Response.json({
      status: "ok",
      platform: "vercel",
      dbConnected,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY),
      groqConfigured: Boolean(process.env.GROQ_API_KEY),
      timezone: "Asia/Ho_Chi_Minh",
    });
  }

  try {
    const db = await getDb();
    if (!db) {
      return Response.json({ error: "DATABASE_NOT_PROVISIONED" }, { status: 503 });
    }

    const publicAuthRes = await handlePublicAuthRoutes(req, path, method, db, clientIp);
    if (publicAuthRes) return publicAuthRes;

    const auth = verifyAuthHeader(req.headers.get("authorization"));
    if (!auth) {
      return Response.json({ error: "UNAUTHORIZED" }, { status: 401 });
    }

    const handlers = [
      () => handleAuthMeRoute(path, method, db, auth),
      () => handleEventsAndReportsRoutes(req, url, path, method, db, auth.sub),
      () => handleImportRoutes(req, path, method, db, auth),
      () => handleChatRoutes(req, path, method, db, auth),
      () => handleReminderRoutes(req, path, method, db, auth.sub),
      () => handleWorkspaceRoutes(req, path, method, db, auth),
    ];

    for (const run of handlers) {
      const res = await run();
      if (res) return res;
    }

    return Response.json({ error: "NOT_FOUND" }, { status: 404 });
  } catch (err: any) {
    console.error("API error:", err);
    return Response.json({ error: err?.message || "INTERNAL_ERROR" }, { status: 500 });
  }
}

export async function GET(req: Request) {
  return handleApiRequest(req);
}

export async function POST(req: Request) {
  return handleApiRequest(req);
}

export async function PUT(req: Request) {
  return handleApiRequest(req);
}

export async function PATCH(req: Request) {
  return handleApiRequest(req);
}

export async function DELETE(req: Request) {
  return handleApiRequest(req);
}

export async function OPTIONS(req: Request) {
  return handleApiRequest(req);
}
