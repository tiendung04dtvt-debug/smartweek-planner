import { neon } from "@neondatabase/serverless";

export type SqlTag = (strings: TemplateStringsArray, ...values: any[]) => Promise<Record<string, any>[]>;

export interface DbClient {
  sql: SqlTag;
}

let cachedUrl = "";
let cachedClient: DbClient | null = null;
let schemaReadyPromise: Promise<void> | null = null;

function getConnectionUrl(): string {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.NEON_DATABASE_URL ||
    ""
  ).trim();
}

export function isDatabaseConfigured(): boolean {
  return getConnectionUrl().length > 0;
}

async function runSchemaInit(sql: SqlTag): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS sw_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_workspaces (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'GROUP',
      position_label TEXT NOT NULL DEFAULT 'Trưởng nhóm',
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      location TEXT,
      description TEXT,
      start_at TIMESTAMPTZ NOT NULL,
      end_at TIMESTAMPTZ NOT NULL,
      category TEXT NOT NULL DEFAULT 'study',
      priority INT NOT NULL DEFAULT 1,
      is_completed BOOLEAN NOT NULL DEFAULT FALSE,
      pomodoro_count INT NOT NULL DEFAULT 0,
      workspace_id TEXT,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`CREATE INDEX IF NOT EXISTS idx_sw_events_user_start ON sw_events (user_id, start_at)`;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_chat_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      actions_taken TEXT,
      seq BIGSERIAL,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;

  await sql`ALTER TABLE sw_chat_messages ADD COLUMN IF NOT EXISTS seq BIGSERIAL`;
  await sql`CREATE INDEX IF NOT EXISTS idx_sw_chat_user_seq ON sw_chat_messages (user_id, seq DESC)`;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_memories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      category TEXT NOT NULL DEFAULT 'note',
      fact_key TEXT NOT NULL,
      fact_value TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, fact_key)
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_reminder_settings (
      user_id TEXT PRIMARY KEY REFERENCES sw_users(id) ON DELETE CASCADE,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      minutes_before INT NOT NULL DEFAULT 15,
      in_app_enabled BOOLEAN NOT NULL DEFAULT TRUE,
      telegram_enabled BOOLEAN NOT NULL DEFAULT FALSE
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_workspace_members (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES sw_workspaces(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'MEMBER',
      tier TEXT NOT NULL DEFAULT 'LOW',
      position_label TEXT NOT NULL DEFAULT 'Thành viên',
      joined_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (workspace_id, user_id)
    )
  `;

  await sql`CREATE INDEX IF NOT EXISTS idx_sw_ws_members_ws ON sw_workspace_members (workspace_id)`;
  await sql`CREATE INDEX IF NOT EXISTS idx_sw_ws_members_user ON sw_workspace_members (user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_workspace_cal_requests (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL REFERENCES sw_workspaces(id) ON DELETE CASCADE,
      requester_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      target_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (workspace_id, requester_id, target_id)
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS sw_reminder_acks (
      user_id TEXT NOT NULL REFERENCES sw_users(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL,
      acked_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, event_id)
    )
  `;
}

export async function getDb(): Promise<DbClient | null> {
  const url = getConnectionUrl();
  if (!url) return null;

  if (!cachedClient || cachedUrl !== url) {
    const rawSql = neon(url);
    cachedUrl = url;
    cachedClient = {
      sql: (strings: TemplateStringsArray, ...values: any[]) =>
        rawSql(strings, ...values) as Promise<Record<string, any>[]>,
    };
    schemaReadyPromise = null;
  }

  if (!schemaReadyPromise) {
    schemaReadyPromise = runSchemaInit(cachedClient.sql).catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }

  await schemaReadyPromise;
  return cachedClient;
}
