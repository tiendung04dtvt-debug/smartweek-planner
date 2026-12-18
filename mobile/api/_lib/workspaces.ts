import type { DbClient } from "./db";

export type WorkspaceType = "FAMILY" | "COMPANY" | "GROUP";
export type WorkspaceRole = "OWNER" | "ADMIN" | "MANAGER" | "MEMBER";
export type RoleTier = "HIGH" | "MEDIUM" | "LOW";

export interface TierPreset {
  tier: RoleTier;
  tierLabel: string;
  role: WorkspaceRole;
  ownerLabel: string;
  defaultLabel: string;
}

export const WORKSPACE_TYPE_LABELS: Record<WorkspaceType, string> = {
  FAMILY: "Gia đình",
  COMPANY: "Công ty",
  GROUP: "Hội nhóm",
};

export function getTierPresets(type: WorkspaceType): TierPreset[] {
  if (type === "FAMILY") {
    return [
      { tier: "HIGH", tierLabel: "Quản lý", role: "ADMIN", ownerLabel: "Ba / Mẹ", defaultLabel: "Ba / Mẹ" },
      { tier: "MEDIUM", tierLabel: "Điều phối", role: "MANAGER", ownerLabel: "Anh / Chị", defaultLabel: "Anh / Chị" },
      { tier: "LOW", tierLabel: "Thành viên", role: "MEMBER", ownerLabel: "Con cái", defaultLabel: "Con cái" },
    ];
  }
  if (type === "COMPANY") {
    return [
      { tier: "HIGH", tierLabel: "Quản lý", role: "ADMIN", ownerLabel: "Sếp / Giám đốc", defaultLabel: "Phó GĐ" },
      { tier: "MEDIUM", tierLabel: "Điều phối", role: "MANAGER", ownerLabel: "Trưởng phòng", defaultLabel: "Trưởng phòng" },
      { tier: "LOW", tierLabel: "Thành viên", role: "MEMBER", ownerLabel: "Nhân viên", defaultLabel: "Nhân viên" },
    ];
  }
  return [
    { tier: "HIGH", tierLabel: "Quản lý", role: "ADMIN", ownerLabel: "Trưởng nhóm", defaultLabel: "Phó quản trị" },
    { tier: "MEDIUM", tierLabel: "Điều phối", role: "MANAGER", ownerLabel: "Phó nhóm", defaultLabel: "Phó nhóm" },
    { tier: "LOW", tierLabel: "Thành viên", role: "MEMBER", ownerLabel: "Thành viên", defaultLabel: "Thành viên" },
  ];
}

export function roleToTier(role: WorkspaceRole): RoleTier {
  if (role === "OWNER" || role === "ADMIN") return "HIGH";
  if (role === "MANAGER") return "MEDIUM";
  return "LOW";
}

export function tierToRole(tier: RoleTier): Exclude<WorkspaceRole, "OWNER"> {
  if (tier === "HIGH") return "ADMIN";
  if (tier === "MEDIUM") return "MANAGER";
  return "MEMBER";
}

export function tierLabelFor(tier: RoleTier): string {
  if (tier === "HIGH") return "Quản lý";
  if (tier === "MEDIUM") return "Điều phối";
  return "Thành viên";
}

export function defaultPositionFor(type: WorkspaceType, role: WorkspaceRole): string {
  const presets = getTierPresets(type);
  if (role === "OWNER") return presets[0].ownerLabel;
  if (role === "ADMIN") return presets[0].defaultLabel;
  if (role === "MANAGER") return presets[1].defaultLabel;
  return presets[2].defaultLabel;
}

export function permissionsForTier(tier: RoleTier, role: WorkspaceRole): string[] {
  if (role === "OWNER") return ["manage_workspace", "manage_members", "manage_events", "view_member_calendars"];
  if (tier === "HIGH") return ["manage_members", "manage_events", "view_member_calendars"];
  if (tier === "MEDIUM") return ["invite_low", "create_shared_events"];
  return ["view_shared_events"];
}

export function tierScore(role: string, tier: string): number {
  const rank = tier === "HIGH" ? 3 : tier === "MEDIUM" ? 2 : 1;
  return (role === "OWNER" ? 10 : 0) + rank;
}

export async function buildRoleSummary(db: DbClient, userId: string) {
  const rows = await db.sql`
    SELECT m.workspace_id, m.role, m.tier, m.position_label, w.name AS workspace_name, w.type AS workspace_type
    FROM sw_workspace_members m
    JOIN sw_workspaces w ON w.id = m.workspace_id
    WHERE m.user_id = ${userId}
    ORDER BY w.created_at DESC
  `;

  if (!rows || rows.length === 0) {
    return {
      hasWorkspace: false,
      highestTier: "PERSONAL",
      highestTierLabel: "Cá nhân",
      primaryLabel: "Cá nhân",
      badgeText: "👤 Người dùng cá nhân (Chưa có nhóm)",
      workspaces: [],
    };
  }

  const workspaces = rows.map((r: any) => {
    const type = (r.workspace_type || "GROUP") as WorkspaceType;
    const role = (r.role || "MEMBER") as WorkspaceRole;
    const tier = (r.tier || roleToTier(role)) as RoleTier;
    return {
      workspaceId: r.workspace_id,
      workspaceName: r.workspace_name,
      workspaceType: type,
      workspaceTypeLabel: WORKSPACE_TYPE_LABELS[type] || "Hội nhóm",
      role,
      tier,
      tierLabel: tierLabelFor(tier),
      positionLabel: r.position_label || defaultPositionFor(type, role),
      permissions: permissionsForTier(tier, role),
    };
  });

  const sorted = [...workspaces].sort((a, b) => tierScore(b.role, b.tier) - tierScore(a.role, a.tier));
  const top = sorted[0];
  const icon = top.tier === "HIGH" ? "👑" : top.tier === "MEDIUM" ? "🛡️" : "👤";

  return {
    hasWorkspace: true,
    highestTier: top.tier,
    highestTierLabel: top.tierLabel,
    primaryLabel: top.positionLabel,
    badgeText: `${icon} ${top.positionLabel} • ${top.workspaceName}${workspaces.length > 1 ? ` (+${workspaces.length - 1})` : ""}`,
    workspaces,
  };
}
