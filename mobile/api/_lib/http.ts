import type { DbClient } from "./db";

export type { DbClient };

export const VALID_CATEGORIES = new Set(["study", "work", "personal", "urgent"]);
export const VALID_WS_TYPES = new Set<"FAMILY" | "COMPANY" | "GROUP">(["FAMILY", "COMPANY", "GROUP"]);
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const ipHitWindow = new Map<string, number[]>();

export function isRateLimited(key: string, maxHits: number, windowMs: number): boolean {
  const now = Date.now();
  const hits = (ipHitWindow.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= maxHits) {
    ipHitWindow.set(key, hits);
    return true;
  }
  hits.push(now);
  ipHitWindow.set(key, hits);
  return false;
}

export async function readJson<T = Record<string, any>>(
  req: Request
): Promise<{ ok: true; data: T } | { ok: false }> {
  try {
    const text = await req.text();
    if (!text) return { ok: true, data: {} as T };
    if (text.length > 64_000) return { ok: false };
    const parsed = JSON.parse(text);
    if (parsed === null || typeof parsed !== "object") return { ok: false };
    return { ok: true, data: parsed as T };
  } catch {
    return { ok: false };
  }
}

export function isValidIso(val: unknown): val is string {
  return typeof val === "string" && !Number.isNaN(Date.parse(val));
}

export function mapEventRow(r: any) {
  return {
    id: r.id,
    title: r.title,
    location: r.location ?? null,
    description: r.description ?? null,
    start: new Date(r.start_at).toISOString(),
    end: new Date(r.end_at).toISOString(),
    category: VALID_CATEGORIES.has(r.category) ? r.category : "study",
    priority: Number(r.priority ?? 1),
    isCompleted: Boolean(r.is_completed),
    pomodoroCount: Number(r.pomodoro_count ?? 0),
    workspaceId: r.workspace_id ?? null,
  };
}
