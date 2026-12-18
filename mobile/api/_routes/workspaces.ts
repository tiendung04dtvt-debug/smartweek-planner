import crypto from "node:crypto";
import type { TokenPayload } from "../_lib/auth";
import { mapEventRow, readJson, VALID_WS_TYPES, type DbClient } from "../_lib/http";
import {
  defaultPositionFor,
  getTierPresets,
  permissionsForTier,
  roleToTier,
  tierLabelFor,
  tierScore,
  tierToRole,
  WORKSPACE_TYPE_LABELS,
  type RoleTier,
  type WorkspaceRole,
  type WorkspaceType,
} from "../_lib/workspaces";

export async function handleWorkspaceRoutes(
  req: Request,
  path: string,
  method: string,
  db: DbClient,
  auth: TokenPayload
): Promise<Response | null> {
  const userId = auth.sub;

  if (path === "/workspaces" && method === "GET") {
    const rows = await db.sql`
      SELECT w.*, m.role AS my_role, m.tier AS my_tier, m.position_label AS my_position_label,
             (SELECT COUNT(*)::int FROM sw_workspace_members mm WHERE mm.workspace_id = w.id) AS member_count,
             (SELECT COUNT(*)::int FROM sw_events ee WHERE ee.workspace_id = w.id) AS event_count
      FROM sw_workspaces w
      JOIN sw_workspace_members m ON m.workspace_id = w.id AND m.user_id = ${userId}
      ORDER BY w.created_at DESC
    `;
    return Response.json({
      data: rows.map((w: any) => {
        const type = (VALID_WS_TYPES.has(w.type) ? w.type : "GROUP") as WorkspaceType;
        const myRole = (w.my_role || "OWNER") as WorkspaceRole;
        const myTier = (w.my_tier || roleToTier(myRole)) as RoleTier;
        return {
          id: w.id,
          name: w.name,
          type,
          typeLabel: WORKSPACE_TYPE_LABELS[type],
          memberCount: w.member_count ?? 1,
          eventCount: w.event_count ?? 0,
          myRole,
          myTier,
          myTierLabel: tierLabelFor(myTier),
          myPositionLabel: w.my_position_label || defaultPositionFor(type, myRole),
          myPermissions: permissionsForTier(myTier, myRole),
          tierPresets: getTierPresets(type),
        };
      }),
    });
  }

  if (path === "/workspaces" && method === "POST") {
    const parsed = await readJson<any>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });
    const body = parsed.data;
    const wsName = String(body.name || "").trim();
    if (wsName.length < 2 || wsName.length > 80) {
      return Response.json({ error: "Tên nhóm cần từ 2 đến 80 ký tự." }, { status: 400 });
    }
    const type = (VALID_WS_TYPES.has(body.type) ? body.type : "GROUP") as WorkspaceType;
    const creatorRole: WorkspaceRole = ["OWNER", "ADMIN", "MANAGER", "MEMBER"].includes(body.creatorRole)
      ? body.creatorRole
      : "OWNER";
    const posLabel = String(body.ownerPositionTitle || "").trim() || defaultPositionFor(type, creatorRole);

    const id = `ws-${crypto.randomUUID()}`;
    await db.sql`
      INSERT INTO sw_workspaces (id, user_id, name, type, position_label)
      VALUES (${id}, ${userId}, ${wsName}, ${type}, ${posLabel})
    `;
    await db.sql`
      INSERT INTO sw_workspace_members (id, workspace_id, user_id, email, name, role, tier, position_label)
      VALUES (${`wm-${crypto.randomUUID()}`}, ${id}, ${userId}, ${auth.email}, ${auth.name}, 'OWNER', 'HIGH', ${posLabel})
      ON CONFLICT (workspace_id, user_id) DO NOTHING
    `;

    return Response.json({
      data: {
        id,
        name: wsName,
        type,
        typeLabel: WORKSPACE_TYPE_LABELS[type],
        myRole: "OWNER",
        myTier: "HIGH",
        myTierLabel: tierLabelFor("HIGH"),
        myPositionLabel: posLabel,
        myPermissions: permissionsForTier("HIGH", "OWNER"),
        tierPresets: getTierPresets(type),
        memberCount: 1,
        eventCount: 0,
      },
    });
  }

  const wsDeleteMatch = path.match(/^\/workspaces\/([^/]+)$/);
  if (wsDeleteMatch && method === "DELETE") {
    const wsId = wsDeleteMatch[1];
    const owned = await db.sql`
      SELECT role FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1
    `;
    if (!owned[0] || owned[0].role !== "OWNER") {
      return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    await db.sql`UPDATE sw_events SET workspace_id = NULL WHERE workspace_id = ${wsId}`;
    await db.sql`DELETE FROM sw_workspaces WHERE id = ${wsId}`;
    return Response.json({ success: true });
  }

  const wsMembersMatch = path.match(/^\/workspaces\/([^/]+)\/members$/);
  if (wsMembersMatch && method === "GET") {
    const wsId = wsMembersMatch[1];
    const selfMem = await db.sql`SELECT role FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`;
    if (!selfMem[0]) return Response.json({ error: "FORBIDDEN" }, { status: 403 });

    const rows = await db.sql`
      SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} ORDER BY joined_at ASC
    `;
    return Response.json({
      data: rows.map((m: any) => {
        const tier = (m.tier || "LOW") as RoleTier;
        const role = (m.role || "MEMBER") as WorkspaceRole;
        return {
          userId: m.user_id,
          name: m.name,
          email: m.email,
          role,
          tier,
          tierLabel: tierLabelFor(tier),
          positionLabel: m.position_label,
          permissions: permissionsForTier(tier, role),
          joinedAt: new Date(m.joined_at).toISOString(),
        };
      }),
    });
  }

  if (wsMembersMatch && method === "POST") {
    const wsId = wsMembersMatch[1];
    const parsed = await readJson<{ email?: string; tier?: RoleTier; role?: Exclude<WorkspaceRole, "OWNER">; positionTitle?: string }>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });

    const wsRows = await db.sql`SELECT * FROM sw_workspaces WHERE id = ${wsId} LIMIT 1`;
    const selfRows = await db.sql`SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`;
    if (!wsRows[0] || !selfRows[0]) return Response.json({ error: "FORBIDDEN" }, { status: 403 });

    const actor = selfRows[0];
    const reqTier: RoleTier = parsed.data.tier || (parsed.data.role ? roleToTier(parsed.data.role) : "LOW");
    if (actor.tier === "LOW") return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    if (actor.tier === "MEDIUM" && reqTier !== "LOW") {
      return Response.json({ error: "MEDIUM_CAN_ONLY_ADD_LOW" }, { status: 403 });
    }
    if (actor.role !== "OWNER" && reqTier === "HIGH") {
      return Response.json({ error: "ONLY_OWNER_CAN_ADD_ADMIN" }, { status: 403 });
    }

    const targetEmail = String(parsed.data.email || "").trim().toLowerCase();
    const targetUsers = await db.sql`SELECT id, email, name FROM sw_users WHERE email = ${targetEmail} LIMIT 1`;
    if (!targetUsers[0]) {
      return Response.json({ error: "USER_NOT_FOUND" }, { status: 404 });
    }
    const targetUser = targetUsers[0];
    const wsType = (VALID_WS_TYPES.has(wsRows[0].type) ? wsRows[0].type : "GROUP") as WorkspaceType;
    const newRole = tierToRole(reqTier);
    const posLabel = String(parsed.data.positionTitle || "").trim() || defaultPositionFor(wsType, newRole);

    await db.sql`
      INSERT INTO sw_workspace_members (id, workspace_id, user_id, email, name, role, tier, position_label)
      VALUES (${`wm-${crypto.randomUUID()}`}, ${wsId}, ${targetUser.id}, ${targetUser.email}, ${targetUser.name}, ${newRole}, ${reqTier}, ${posLabel})
      ON CONFLICT (workspace_id, user_id) DO UPDATE SET
        role = EXCLUDED.role,
        tier = EXCLUDED.tier,
        position_label = EXCLUDED.position_label
    `;
    return Response.json({ data: { userId: targetUser.id, positionLabel: posLabel, role: newRole, tier: reqTier } });
  }

  const wsMemberItemMatch = path.match(/^\/workspaces\/([^/]+)\/members\/([^/]+)$/);
  if (wsMemberItemMatch && method === "PATCH") {
    const [, wsId, memberUserId] = wsMemberItemMatch;
    const parsed = await readJson<{ tier?: RoleTier; positionTitle?: string | null }>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });

    const [wsRows, actorRows, targetRows] = await Promise.all([
      db.sql`SELECT * FROM sw_workspaces WHERE id = ${wsId} LIMIT 1`,
      db.sql`SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`,
      db.sql`SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${memberUserId} LIMIT 1`,
    ]);
    if (!wsRows[0] || !actorRows[0] || !targetRows[0]) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    if (targetRows[0].role === "OWNER") return Response.json({ error: "CANNOT_CHANGE_OWNER" }, { status: 403 });
    if (actorRows[0].role !== "OWNER" && (actorRows[0].role !== "ADMIN" || targetRows[0].tier === "HIGH")) {
      return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    }

    const nextTier: RoleTier = parsed.data.tier || targetRows[0].tier;
    const nextRole = tierToRole(nextTier);
    const wsType = (VALID_WS_TYPES.has(wsRows[0].type) ? wsRows[0].type : "GROUP") as WorkspaceType;
    const nextPos = parsed.data.positionTitle || defaultPositionFor(wsType, nextRole);

    await db.sql`
      UPDATE sw_workspace_members SET role = ${nextRole}, tier = ${nextTier}, position_label = ${nextPos}
      WHERE workspace_id = ${wsId} AND user_id = ${memberUserId}
    `;
    return Response.json({ data: { userId: memberUserId, role: nextRole, tier: nextTier, positionLabel: nextPos } });
  }

  if (wsMemberItemMatch && method === "DELETE") {
    const [, wsId, memberUserId] = wsMemberItemMatch;
    const [actorRows, targetRows] = await Promise.all([
      db.sql`SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`,
      db.sql`SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${memberUserId} LIMIT 1`,
    ]);
    if (!actorRows[0] || !targetRows[0]) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    if (targetRows[0].role === "OWNER") return Response.json({ error: "CANNOT_REMOVE_OWNER" }, { status: 403 });
    const isSelf = memberUserId === userId;
    if (!isSelf && actorRows[0].role !== "OWNER" && actorRows[0].role !== "ADMIN") {
      return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    await db.sql`DELETE FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${memberUserId}`;
    return Response.json({ success: true });
  }

  const wsEventsMatch = path.match(/^\/workspaces\/([^/]+)\/events$/);
  if (wsEventsMatch && method === "GET") {
    const wsId = wsEventsMatch[1];
    const selfMem = await db.sql`SELECT role FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`;
    if (!selfMem[0]) return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    const rows = await db.sql`
      SELECT * FROM sw_events WHERE workspace_id = ${wsId} ORDER BY start_at ASC LIMIT 100
    `;
    return Response.json({
      data: rows.map((e: any) => ({ ...mapEventRow(e), userId: e.user_id })),
    });
  }

  const wsEventDelMatch = path.match(/^\/workspaces\/([^/]+)\/events\/([^/]+)$/);
  if (wsEventDelMatch && method === "DELETE") {
    const [, wsId, evId] = wsEventDelMatch;
    const [selfMem, evRows] = await Promise.all([
      db.sql`SELECT role, tier FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`,
      db.sql`SELECT user_id FROM sw_events WHERE id = ${evId} AND workspace_id = ${wsId} LIMIT 1`,
    ]);
    if (!selfMem[0] || !evRows[0]) return Response.json({ error: "NOT_FOUND" }, { status: 404 });
    if (selfMem[0].tier !== "HIGH" && evRows[0].user_id !== userId) {
      return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    }
    await db.sql`DELETE FROM sw_events WHERE id = ${evId} AND workspace_id = ${wsId}`;
    return Response.json({ success: true });
  }

  const wsMemberCalMatch = path.match(/^\/workspaces\/([^/]+)\/members\/([^/]+)\/calendar$/);
  if (wsMemberCalMatch && method === "GET") {
    const [, wsId, targetUserId] = wsMemberCalMatch;
    const [actorRows, targetRows, reqRows] = await Promise.all([
      db.sql`SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`,
      db.sql`SELECT * FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${targetUserId} LIMIT 1`,
      db.sql`SELECT status FROM sw_workspace_cal_requests WHERE workspace_id = ${wsId} AND requester_id = ${userId} AND target_id = ${targetUserId} LIMIT 1`,
    ]);
    if (!actorRows[0] || !targetRows[0]) return Response.json({ error: "NOT_FOUND" }, { status: 404 });

    const actor = actorRows[0];
    const target = targetRows[0];
    const accessStatus = reqRows[0]?.status || "NONE";
    const canSeeFull =
      userId === targetUserId ||
      tierScore(actor.role, actor.tier) > tierScore(target.role, target.tier) ||
      accessStatus === "APPROVED";

    const evRows = await db.sql`
      SELECT * FROM sw_events WHERE user_id = ${targetUserId} ORDER BY start_at ASC LIMIT 80
    `;
    const events = evRows.map((e: any) => {
      const mapped = mapEventRow(e);
      return canSeeFull ? mapped : { ...mapped, title: "Bận", location: null, description: null };
    });

    return Response.json({
      data: {
        member: {
          userId: target.user_id,
          name: target.name,
          positionLabel: target.position_label,
          tier: target.tier,
        },
        redacted: !canSeeFull,
        accessStatus,
        events,
      },
    });
  }

  const wsReqCalMatch = path.match(/^\/workspaces\/([^/]+)\/members\/([^/]+)\/request-calendar$/);
  if (wsReqCalMatch && method === "POST") {
    const [, wsId, targetUserId] = wsReqCalMatch;
    const selfMem = await db.sql`SELECT id FROM sw_workspace_members WHERE workspace_id = ${wsId} AND user_id = ${userId} LIMIT 1`;
    if (!selfMem[0]) return Response.json({ error: "FORBIDDEN" }, { status: 403 });
    await db.sql`
      INSERT INTO sw_workspace_cal_requests (id, workspace_id, requester_id, target_id, status, updated_at)
      VALUES (${`wcr-${crypto.randomUUID()}`}, ${wsId}, ${userId}, ${targetUserId}, 'PENDING', NOW())
      ON CONFLICT (workspace_id, requester_id, target_id) DO UPDATE SET status = 'PENDING', updated_at = NOW()
    `;
    return Response.json({ success: true });
  }

  const wsCalReqsMatch = path.match(/^\/workspaces\/([^/]+)\/calendar-requests$/);
  if (wsCalReqsMatch && method === "GET") {
    const wsId = wsCalReqsMatch[1];
    const [incoming, outgoing] = await Promise.all([
      db.sql`
        SELECT r.id, r.requester_id, r.status, m.name AS requester_name, m.email AS requester_email, m.position_label AS requester_position
        FROM sw_workspace_cal_requests r
        JOIN sw_workspace_members m ON m.workspace_id = r.workspace_id AND m.user_id = r.requester_id
        WHERE r.workspace_id = ${wsId} AND r.target_id = ${userId} AND r.status = 'PENDING'
      `,
      db.sql`
        SELECT id, target_id, status FROM sw_workspace_cal_requests
        WHERE workspace_id = ${wsId} AND requester_id = ${userId}
      `,
    ]);
    return Response.json({
      data: {
        incoming: incoming.map((r: any) => ({
          id: r.id,
          requesterId: r.requester_id,
          requesterName: r.requester_name,
          requesterEmail: r.requester_email,
          requesterPosition: r.requester_position,
          status: r.status,
        })),
        outgoing: outgoing.map((o: any) => ({
          id: o.id,
          targetId: o.target_id,
          status: o.status,
        })),
      },
    });
  }

  const wsCalRespondMatch = path.match(/^\/workspaces\/([^/]+)\/calendar-requests\/([^/]+)\/respond$/);
  if (wsCalRespondMatch && method === "POST") {
    const [, wsId, reqId] = wsCalRespondMatch;
    const parsed = await readJson<{ approve?: boolean }>(req);
    if (!parsed.ok) return Response.json({ error: "INVALID_JSON" }, { status: 400 });
    const status = parsed.data.approve ? "APPROVED" : "REJECTED";
    await db.sql`
      UPDATE sw_workspace_cal_requests SET status = ${status}, updated_at = NOW()
      WHERE id = ${reqId} AND workspace_id = ${wsId} AND target_id = ${userId}
    `;
    return Response.json({ success: true, status });
  }

  return null;
}
