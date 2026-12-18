import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Modal,
  Alert,
  Platform,
  ActivityIndicator,
} from 'react-native';
import {
  mobileApi,
  handleSmartEmailChange,
  normalizeSmartEmail,
  type MobileEvent,
  type RoleTier,
  type UserRoleSummary,
  type WorkspaceItem,
  type WorkspaceEventItem,
  type WorkspaceMemberDetail,
  type WorkspaceRole,
  type WorkspaceType,
} from '../api';
import type { AppTheme } from '../theme';

interface Props {
  theme: AppTheme;
  userId: string;
  roleSummary: UserRoleSummary | null;
  workspaces: WorkspaceItem[];
  onRefreshWorkspaces: () => Promise<void>;
  onOpenMemberCalendar: (
    member: { userId: string; name: string; positionLabel: string },
    events: MobileEvent[],
    redacted: boolean
  ) => void;
  onCreateSharedEvent?: (workspaceId: string) => void;
}

const CREATOR_OPTIONS: Record<
  WorkspaceType,
  Array<{ role: WorkspaceRole; label: string; hint: string }>
> = {
  FAMILY: [
    { role: 'OWNER', label: '👑 Ba / Mẹ', hint: 'Toàn quyền quản lý, xem & sửa lịch gia đình' },
    { role: 'MANAGER', label: '🛡️ Anh / Chị', hint: 'Tạo lịch chung & mời thành viên mới' },
    { role: 'MEMBER', label: '👤 Con cái', hint: 'Xem lịch chung & xin phép xem lịch Ba/Mẹ' },
  ],
  COMPANY: [
    { role: 'OWNER', label: '👑 Sếp / Giám đốc', hint: 'Toàn quyền: xem, sửa, xóa lịch & quản lý nhân sự' },
    { role: 'ADMIN', label: '👑 Phó GĐ', hint: 'Quản lý lịch chung, Trưởng phòng & Nhân viên' },
    { role: 'MANAGER', label: '🛡️ Trưởng phòng', hint: 'Tạo lịch chung & mời Nhân viên' },
    { role: 'MEMBER', label: '👤 Nhân viên', hint: 'Xem lịch chung công ty' },
  ],
  GROUP: [
    { role: 'OWNER', label: '👑 Trưởng nhóm', hint: 'Toàn quyền quản lý nhóm & thành viên' },
    { role: 'MANAGER', label: '🛡️ Phó nhóm', hint: 'Tạo lịch nhóm & mời Thành viên' },
    { role: 'MEMBER', label: '👤 Thành viên', hint: 'Xem lịch chung của nhóm' },
  ],
};

const TYPE_ICON: Record<WorkspaceType, string> = {
  FAMILY: '🏠',
  COMPANY: '🏢',
  GROUP: '🤝',
};

function tierBadge(tier?: RoleTier | 'PERSONAL') {
  if (tier === 'HIGH') return { icon: '👑', short: 'Quản lý' };
  if (tier === 'MEDIUM') return { icon: '🛡️', short: 'Điều phối' };
  return { icon: '👤', short: 'Thành viên' };
}

export function FamilyWorkspaceTab({
  theme,
  userId,
  roleSummary,
  workspaces,
  onRefreshWorkspaces,
  onOpenMemberCalendar,
  onCreateSharedEvent,
}: Props) {
  // Selected Group & Mode
  const [selectedWsId, setSelectedWsId] = useState('');
  const [detailMode, setDetailMode] = useState<'members' | 'events'>('members');
  const [wsMembers, setWsMembers] = useState<WorkspaceMemberDetail[]>([]);
  const [sharedEvents, setSharedEvents] = useState<WorkspaceEventItem[]>([]);
  const [wsMsg, setWsMsg] = useState('');
  const [wsBusy, setWsBusy] = useState(false);
  const detailReqSeqRef = useRef(0);

  // Create Group Modal
  const [createOpen, setCreateOpen] = useState(false);
  const [wsName, setWsName] = useState('');
  const [wsType, setWsType] = useState<WorkspaceType>('FAMILY');
  const [creatorRole, setCreatorRole] = useState<WorkspaceRole>('OWNER');

  // Invite Member Modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [wsMemberEmail, setWsMemberEmail] = useState('');
  const [wsMemberTier, setWsMemberTier] = useState<RoleTier>('LOW');
  const [wsCustomTitle, setWsCustomTitle] = useState('');

  // Member Action Modal (tap on any member row -> Xem lịch / Xin quyền / Đổi chức vụ / Gỡ)
  const [activeMember, setActiveMember] = useState<WorkspaceMemberDetail | null>(null);
  const [incomingCalReqs, setIncomingCalReqs] = useState<
    Array<{
      id: string;
      requesterId: string;
      requesterName: string;
      requesterEmail: string;
      requesterPosition: string;
    }>
  >([]);
  const [outgoingCalMap, setOutgoingCalMap] = useState<Record<string, string>>({});

  const selectedSpace = workspaces.find((w) => w.id === selectedWsId) || null;
  const creatorOpts = CREATOR_OPTIONS[wsType];
  const activeCreatorOpt = creatorOpts.find((o) => o.role === creatorRole) || creatorOpts[0];

  const loadWorkspaceDetail = useCallback(async (wsId: string, mode?: 'members' | 'events') => {
    const reqId = ++detailReqSeqRef.current;
    setSelectedWsId(wsId);
    if (mode) setDetailMode(mode);
    setWsBusy(true);
    try {
      const [mems, evs, calReqs] = await Promise.all([
        mobileApi.getWorkspaceMembers(wsId),
        mobileApi.getWorkspaceEvents(wsId),
        mobileApi.getWorkspaceCalendarRequests(wsId).catch(() => ({ incoming: [], outgoing: [] })),
      ]);
      if (reqId !== detailReqSeqRef.current) return;
      setWsMembers(Array.isArray(mems) ? mems : []);
      setSharedEvents(Array.isArray(evs) ? evs : []);
      setIncomingCalReqs(Array.isArray(calReqs?.incoming) ? calReqs.incoming : []);
      const outMap: Record<string, string> = {};
      for (const o of calReqs?.outgoing || []) {
        outMap[o.targetId] = o.status;
      }
      setOutgoingCalMap(outMap);
    } catch {
      if (reqId === detailReqSeqRef.current) {
        setWsMsg('⚠️ Không thể tải dữ liệu nhóm.');
      }
    } finally {
      if (reqId === detailReqSeqRef.current) {
        setWsBusy(false);
      }
    }
  }, []);

  useEffect(() => {
    if (workspaces.length > 0 && (!selectedWsId || !workspaces.some((w) => w.id === selectedWsId))) {
      void loadWorkspaceDetail(workspaces[0].id, 'members');
    }
  }, [workspaces, selectedWsId, loadWorkspaceDetail]);

  useEffect(() => {
    if (!selectedSpace) return;
    if (selectedSpace.myTier === 'MEDIUM') setWsMemberTier('LOW');
    else if (selectedSpace.myRole === 'ADMIN' && wsMemberTier === 'HIGH') setWsMemberTier('MEDIUM');
  }, [selectedSpace, wsMemberTier]);

  // Refresh shared events whenever workspaces mutate while viewing shared events
  useEffect(() => {
    if (selectedWsId && detailMode === 'events') {
      void loadWorkspaceDetail(selectedWsId, 'events');
    }
  }, [workspaces, selectedWsId, detailMode, loadWorkspaceDetail]);

  const handleCreateWorkspace = async () => {
    if (wsName.trim().length < 2) return;
    setWsBusy(true);
    setWsMsg('');
    try {
      const created = await mobileApi.createWorkspace(wsName.trim(), wsType, undefined, creatorRole);
      setWsName('');
      setCreateOpen(false);
      setWsMsg(`✅ Đã tạo "${created.name}" (${created.myPositionLabel || created.myRole})`);
      await onRefreshWorkspaces();
      await loadWorkspaceDetail(created.id, 'members');
    } catch {
      setWsMsg('⚠️ Tạo nhóm thất bại.');
    } finally {
      setWsBusy(false);
    }
  };

  const handleDeleteWorkspace = (w: WorkspaceItem) => {
    const run = async () => {
      setWsBusy(true);
      setWsMsg('');
      try {
        detailReqSeqRef.current++;
        await mobileApi.deleteWorkspace(w.id);
        setWsMsg(`🗑️ Đã xóa "${w.name}".`);
        await onRefreshWorkspaces();
        if (selectedWsId === w.id) {
          setSelectedWsId('');
          setWsMembers([]);
          setSharedEvents([]);
        }
      } catch {
        setWsMsg('⚠️ Chỉ người lập nhóm mới được xóa.');
      } finally {
        setWsBusy(false);
      }
    };
    if (Platform.OS === 'web') {
      if (window.confirm(`Xóa nhóm "${w.name}"?`)) void run();
    } else {
      Alert.alert('Xóa nhóm', `Xóa "${w.name}"?`, [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Xóa', style: 'destructive', onPress: () => void run() },
      ]);
    }
  };

  const handleAddWorkspaceMember = async () => {
    const finalEmail = normalizeSmartEmail(wsMemberEmail);
    if (!selectedWsId || !finalEmail) return;
    setWsBusy(true);
    setWsMsg('');
    try {
      const added = await mobileApi.addWorkspaceMember(selectedWsId, {
        email: finalEmail,
        tier: wsMemberTier,
        positionTitle: wsCustomTitle.trim() || undefined,
      });
      setWsMemberEmail('');
      setWsCustomTitle('');
      setInviteOpen(false);
      setWsMsg(`✅ Đã thêm ${finalEmail} (${added.positionLabel}).`);
      await onRefreshWorkspaces();
      await loadWorkspaceDetail(selectedWsId, 'members');
    } catch (err: any) {
      const map: Record<string, string> = {
        USER_NOT_FOUND: `Chưa có tài khoản "${finalEmail}".`,
        ONLY_OWNER_CAN_ADD_ADMIN: 'Chỉ chủ nhóm mới được bổ nhiệm cấp quản lý cao nhất.',
        MEDIUM_CAN_ONLY_ADD_LOW: 'Bạn chỉ được phép thêm thành viên thường.',
        CANNOT_CHANGE_OWNER: 'Không thể đổi chủ nhóm.',
        FORBIDDEN: 'Bạn không có quyền mời thành viên.',
      };
      setWsMsg(`⚠️ ${map[err?.code || ''] || err?.message || 'Thêm thất bại.'}`);
    } finally {
      setWsBusy(false);
    }
  };

  const handleChangeMemberTier = async (m: WorkspaceMemberDetail, nextTier: RoleTier) => {
    if (!selectedWsId) return;
    setWsBusy(true);
    try {
      const updated = await mobileApi.updateWorkspaceMember(selectedWsId, m.userId, {
        tier: nextTier,
        positionTitle: null,
      });
      setWsMsg(`✅ ${m.name} → ${updated.positionLabel}`);
      setActiveMember((prev) =>
        prev && prev.userId === m.userId
          ? { ...prev, tier: nextTier, positionLabel: updated.positionLabel }
          : prev
      );
      await loadWorkspaceDetail(selectedWsId, 'members');
      await onRefreshWorkspaces();
    } catch {
      setWsMsg('⚠️ Không đủ quyền đổi bậc thành viên này.');
    } finally {
      setWsBusy(false);
    }
  };

  const handleOpenWorkspaceMemberCalendar = async (m: WorkspaceMemberDetail) => {
    if (!selectedSpace) return;
    setWsBusy(true);
    try {
      const res = await mobileApi.getWorkspaceMemberCalendar(selectedSpace.id, m.userId);
      setActiveMember(null);
      onOpenMemberCalendar(res.member, res.events || [], res.redacted);
    } catch {
      setWsMsg('⚠️ Không tải được lịch thành viên.');
    } finally {
      setWsBusy(false);
    }
  };

  const handleRequestMemberCalendar = async (m: WorkspaceMemberDetail) => {
    if (!selectedSpace) return;
    setWsBusy(true);
    try {
      await mobileApi.requestWorkspaceMemberCalendar(selectedSpace.id, m.userId);
      setOutgoingCalMap((prev) => ({ ...prev, [m.userId]: 'PENDING' }));
      setWsMsg(`📨 Đã gửi yêu cầu xin xem chi tiết lịch tới ${m.name}.`);
    } catch {
      setWsMsg('⚠️ Không thể gửi yêu cầu.');
    } finally {
      setWsBusy(false);
    }
  };

  const handleRespondCalRequest = async (requestId: string, requesterName: string, approve: boolean) => {
    if (!selectedSpace) return;
    setWsBusy(true);
    try {
      await mobileApi.respondWorkspaceCalendarRequest(selectedSpace.id, requestId, approve);
      setWsMsg(approve ? `✅ Đã cho phép ${requesterName} xem lịch của bạn.` : `Đã từ chối ${requesterName}.`);
      await loadWorkspaceDetail(selectedSpace.id);
    } catch {
      setWsMsg('⚠️ Xử lý yêu cầu thất bại.');
    } finally {
      setWsBusy(false);
    }
  };

  const handleRemoveWorkspaceMember = (m: WorkspaceMemberDetail) => {
    if (!selectedSpace) return;
    const isSelf = m.userId === userId;
    const run = async () => {
      setWsBusy(true);
      try {
        await mobileApi.removeWorkspaceMember(selectedSpace.id, m.userId);
        setWsMsg(isSelf ? `👋 Đã rời "${selectedSpace.name}".` : `🗑️ Đã gỡ ${m.name}.`);
        await onRefreshWorkspaces();
        if (isSelf) {
          setSelectedWsId('');
          setWsMembers([]);
        } else {
          await loadWorkspaceDetail(selectedSpace.id, 'members');
        }
      } catch {
        setWsMsg('⚠️ Không thể gỡ thành viên.');
      } finally {
        setWsBusy(false);
      }
    };
    const msg = isSelf ? `Rời nhóm "${selectedSpace.name}"?` : `Gỡ ${m.name} khỏi "${selectedSpace.name}"?`;
    if (Platform.OS === 'web') {
      if (window.confirm(msg)) void run();
    } else {
      Alert.alert(isSelf ? 'Rời nhóm' : 'Gỡ thành viên', msg, [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Xác nhận', style: 'destructive', onPress: () => void run() },
      ]);
    }
  };

  const handleDeleteSharedEvent = async (eventId: string) => {
    if (!selectedSpace) return;
    setWsBusy(true);
    try {
      await mobileApi.deleteWorkspaceEvent(selectedSpace.id, eventId);
      setWsMsg('🗑️ Đã xóa sự kiện chung.');
      await loadWorkspaceDetail(selectedSpace.id, 'events');
    } catch {
      setWsMsg('🔒 Không đủ quyền xóa sự kiện này.');
    } finally {
      setWsBusy(false);
    }
  };

  const canInviteInSelected =
    selectedSpace &&
    (selectedSpace.myTier === 'HIGH' ||
      selectedSpace.myTier === 'MEDIUM' ||
      ['OWNER', 'ADMIN', 'MANAGER'].includes(selectedSpace.myRole));

  const allowedInviteTiers = (selectedSpace?.tierPresets || []).filter((p) => {
    if (!selectedSpace) return false;
    if (selectedSpace.myRole === 'OWNER') return true;
    if (selectedSpace.myRole === 'ADMIN') return p.tier !== 'HIGH';
    if (selectedSpace.myTier === 'MEDIUM' || selectedSpace.myRole === 'MANAGER') return p.tier === 'LOW';
    return false;
  });

  const canEditMember = (m: WorkspaceMemberDetail) => {
    if (!selectedSpace || m.role === 'OWNER') return false;
    if (selectedSpace.myRole === 'OWNER') return true;
    if (selectedSpace.myRole === 'ADMIN') return m.tier !== 'HIGH';
    return false;
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.scrollBody} keyboardShouldPersistTaps="handled">
        {/* 1. Compact Header Card: Role + Create Group Button */}
        <View style={[styles.headerCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ fontSize: 10.5, fontWeight: '700', color: theme.textSubtle }}>VAI TRÒ CỦA BẠN</Text>
            <Text style={{ fontSize: 14, fontWeight: '800', color: theme.text, marginTop: 2 }} numberOfLines={1}>
              {roleSummary?.badgeText || '👤 Người dùng cá nhân (Chưa có nhóm)'}
            </Text>
          </View>
          <TouchableOpacity
            onPress={() => setCreateOpen(true)}
            style={[styles.addGroupBtn, { backgroundColor: theme.primary }]}
          >
            <Text style={{ color: '#fff', fontSize: 12.5, fontWeight: '700' }}>+ Lập nhóm</Text>
          </TouchableOpacity>
        </View>

        {wsMsg ? (
          <View style={[styles.toastBar, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
            <Text style={{ fontSize: 12, fontWeight: '700', color: theme.primaryText }}>{wsMsg}</Text>
          </View>
        ) : null}

        {/* 2. Horizontal Group Pills */}
        {workspaces.length > 0 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.wsPillRow}>
            {workspaces.map((w) => {
              const active = w.id === selectedWsId;
              return (
                <TouchableOpacity
                  key={w.id}
                  onPress={() => void loadWorkspaceDetail(w.id, detailMode)}
                  style={[
                    styles.wsPill,
                    {
                      backgroundColor: active ? theme.primary : theme.card,
                      borderColor: active ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: active ? '#fff' : theme.text }}>
                    {TYPE_ICON[w.type] || '🤝'} {w.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        ) : null}

        {/* 3. Active Group Card */}
        {selectedSpace ? (
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {/* Group Title + Actions */}
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ fontSize: 16, fontWeight: '800', color: theme.text }} numberOfLines={1}>
                  {TYPE_ICON[selectedSpace.type] || '🤝'} {selectedSpace.name}
                </Text>
                <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primaryText, marginTop: 2 }}>
                  {tierBadge(selectedSpace.myTier).icon} {selectedSpace.myPositionLabel || selectedSpace.myRole} •{' '}
                  {selectedSpace.typeLabel || (selectedSpace.type === 'FAMILY' ? 'Gia đình' : selectedSpace.type === 'COMPANY' ? 'Công ty' : 'Hội nhóm')}
                </Text>
              </View>
              <View style={{ flexDirection: 'row', gap: 6 }}>
                {canInviteInSelected ? (
                  <TouchableOpacity
                    onPress={() => setInviteOpen(true)}
                    style={[styles.smallBtn, { backgroundColor: theme.primarySoft, borderWidth: 1, borderColor: theme.primary }]}
                  >
                    <Text style={{ color: theme.primaryText, fontSize: 11.5, fontWeight: '800' }}>+ Mời</Text>
                  </TouchableOpacity>
                ) : null}
                {selectedSpace.myRole === 'OWNER' ? (
                  <TouchableOpacity
                    onPress={() => handleDeleteWorkspace(selectedSpace)}
                    style={[styles.smallBtn, { backgroundColor: theme.dangerSoft }]}
                  >
                    <Text style={{ color: theme.danger, fontSize: 11.5, fontWeight: '700' }}>Xóa</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>

            {/* Incoming Calendar View Requests from lower-tier members */}
            {incomingCalReqs.length > 0 ? (
              <View style={{ gap: 6 }}>
                {incomingCalReqs.map((r) => (
                  <View
                    key={r.id}
                    style={[
                      styles.memberItem,
                      { backgroundColor: theme.warningSoft, borderColor: theme.warningBorder },
                    ]}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: theme.text }}>
                      🔔 {r.requesterName} ({r.requesterPosition}) xin xem chi tiết lịch của bạn
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                      <TouchableOpacity
                        disabled={wsBusy}
                        onPress={() => void handleRespondCalRequest(r.id, r.requesterName, true)}
                        style={[styles.smallBtn, { flex: 1, backgroundColor: theme.success }]}
                      >
                        <Text style={{ color: '#fff', fontWeight: '700', fontSize: 11.5 }}>✓ Cho phép</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={wsBusy}
                        onPress={() => void handleRespondCalRequest(r.id, r.requesterName, false)}
                        style={[styles.smallBtn, { flex: 1, backgroundColor: theme.dangerSoft }]}
                      >
                        <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 11.5 }}>Từ chối</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ))}
              </View>
            ) : null}

            {/* Segmented Switch: Thành viên | Lịch chung */}
            <View style={[styles.segmentBar, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}>
              <TouchableOpacity
                onPress={() => setDetailMode('members')}
                style={[styles.segmentBtn, detailMode === 'members' && { backgroundColor: theme.card }]}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: detailMode === 'members' ? theme.text : theme.textSubtle,
                  }}
                >
                  Thành viên ({wsMembers.length})
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                onPress={() => setDetailMode('events')}
                style={[styles.segmentBtn, detailMode === 'events' && { backgroundColor: theme.card }]}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: '700',
                    color: detailMode === 'events' ? theme.text : theme.textSubtle,
                  }}
                >
                  Lịch chung ({sharedEvents.length})
                </Text>
              </TouchableOpacity>
            </View>

            {wsBusy ? (
              <ActivityIndicator color={theme.primary} style={{ marginVertical: 12 }} />
            ) : detailMode === 'members' ? (
              <View style={{ gap: 8 }}>
                {wsMembers.map((m) => {
                  const isSelf = m.userId === userId;
                  const b = tierBadge(m.tier);
                  return (
                    <TouchableOpacity
                      key={m.userId}
                      activeOpacity={0.8}
                      onPress={() => setActiveMember(m)}
                      style={[
                        styles.memberItem,
                        {
                          backgroundColor: theme.cardAlt,
                          borderColor: theme.border,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        },
                      ]}
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <Text style={{ fontSize: 13.5, fontWeight: '700', color: theme.text }}>
                            {b.icon} {m.name} {isSelf ? '(Bạn)' : ''}
                          </Text>
                          <View style={[styles.rolePill, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}>
                            <Text style={{ fontSize: 10.5, fontWeight: '700', color: theme.primaryText }}>
                              {m.positionLabel}
                            </Text>
                          </View>
                        </View>
                        <Text style={{ fontSize: 11, color: theme.textSubtle, marginTop: 2 }}>{m.email}</Text>
                      </View>
                      <Text style={{ fontSize: 15, color: theme.textSubtle, fontWeight: '700' }}>›</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : (
              <View style={{ gap: 8 }}>
                {canInviteInSelected && onCreateSharedEvent ? (
                  <TouchableOpacity
                    onPress={() => onCreateSharedEvent(selectedSpace.id)}
                    style={[styles.primaryBtn, { backgroundColor: theme.primary, paddingVertical: 9 }]}
                  >
                    <Text style={{ color: '#fff', fontWeight: '700', fontSize: 12.5 }}>
                      + Thêm lịch chung cho "{selectedSpace.name}"
                    </Text>
                  </TouchableOpacity>
                ) : null}
                {sharedEvents.length === 0 ? (
                  <Text style={{ fontSize: 12, color: theme.textSubtle, textAlign: 'center', paddingVertical: 10 }}>
                    Chưa có lịch chung nào trong nhóm này.
                  </Text>
                ) : (
                  sharedEvents.map((e) => (
                    <View
                      key={e.id}
                      style={[
                        styles.memberItem,
                        {
                          backgroundColor: theme.cardAlt,
                          borderColor: theme.border,
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                        },
                      ]}
                    >
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontSize: 13, fontWeight: '700', color: theme.text }}>{e.title}</Text>
                        <Text style={{ fontSize: 11, color: theme.textSubtle }}>
                          {new Date(e.start).toLocaleString('vi-VN', {
                            hour: '2-digit',
                            minute: '2-digit',
                            day: '2-digit',
                            month: '2-digit',
                          })}
                          {e.location ? ` • ${e.location}` : ''}
                        </Text>
                      </View>
                      {selectedSpace.myTier === 'HIGH' || e.userId === userId ? (
                        <TouchableOpacity
                          onPress={() => void handleDeleteSharedEvent(e.id)}
                          style={[styles.trashBtn, { backgroundColor: theme.dangerSoft }]}
                        >
                          <Text style={{ color: theme.danger, fontSize: 10.5, fontWeight: '700' }}>Xóa</Text>
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ))
                )}
              </View>
            )}
          </View>
        ) : (
          <View style={[styles.emptyCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ fontSize: 28 }}>👥</Text>
            <Text style={{ fontSize: 14, fontWeight: '800', color: theme.text }}>Chưa có nhóm nào</Text>
            <Text style={{ fontSize: 12, color: theme.textSubtle, textAlign: 'center' }}>
              Bấm "+ Lập nhóm" để tạo Gia đình, Công ty hoặc Hội nhóm.
            </Text>
          </View>
        )}
      </ScrollView>

      {/* Modal 1: Create Group (Clean & Focused) */}
      <Modal
        visible={createOpen}
        transparent
        animationType={Platform.OS === 'web' ? 'none' : 'fade'}
        onRequestClose={() => setCreateOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 16, fontWeight: '800', color: theme.text }}>+ Lập nhóm mới</Text>
              <TouchableOpacity onPress={() => setCreateOpen(false)}>
                <Text style={{ fontSize: 16, color: theme.textSubtle, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.rowWrap}>
              {(['FAMILY', 'COMPANY', 'GROUP'] as const).map((key) => {
                const active = wsType === key;
                return (
                  <TouchableOpacity
                    key={key}
                    onPress={() => {
                      setWsType(key);
                      setCreatorRole('OWNER');
                    }}
                    style={[
                      styles.chip,
                      { flex: 1, alignItems: 'center', borderColor: theme.border, backgroundColor: theme.cardAlt },
                      active && { backgroundColor: theme.primary, borderColor: theme.primary },
                    ]}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '700', color: active ? '#fff' : theme.text }}>
                      {TYPE_ICON[key]} {key === 'FAMILY' ? 'Gia đình' : key === 'COMPANY' ? 'Công ty' : 'Hội nhóm'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              style={[styles.input, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
              placeholder={
                wsType === 'FAMILY'
                  ? 'Tên gia đình (VD: Nhà Dũng)'
                  : wsType === 'COMPANY'
                    ? 'Tên công ty (VD: Công ty ABC)'
                    : 'Tên hội nhóm'
              }
              placeholderTextColor={theme.textSubtle}
              value={wsName}
              onChangeText={setWsName}
            />

            <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text }}>Bạn là ai trong nhóm này?</Text>
            <View style={styles.rowWrap}>
              {creatorOpts.map((opt) => {
                const active = creatorRole === opt.role;
                return (
                  <TouchableOpacity
                    key={opt.role}
                    onPress={() => setCreatorRole(opt.role)}
                    style={[
                      styles.chip,
                      { borderColor: theme.border, backgroundColor: theme.cardAlt },
                      active && { backgroundColor: theme.primary, borderColor: theme.primary },
                    ]}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? '#fff' : theme.text }}>
                      {opt.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={{ fontSize: 11.5, color: theme.primaryText, fontWeight: '600' }}>
              {activeCreatorOpt.hint}
            </Text>

            <TouchableOpacity
              disabled={wsBusy || wsName.trim().length < 2}
              onPress={() => void handleCreateWorkspace()}
              style={[
                styles.primaryBtn,
                { backgroundColor: theme.primary },
                (wsName.trim().length < 2 || wsBusy) && { opacity: 0.5 },
              ]}
            >
              <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13.5 }}>Tạo nhóm ngay</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal 2: Invite Member (Clean & Focused) */}
      <Modal
        visible={inviteOpen}
        transparent
        animationType={Platform.OS === 'web' ? 'none' : 'fade'}
        onRequestClose={() => setInviteOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 15.5, fontWeight: '800', color: theme.text }}>
                + Mời vào "{selectedSpace?.name}"
              </Text>
              <TouchableOpacity onPress={() => setInviteOpen(false)}>
                <Text style={{ fontSize: 16, color: theme.textSubtle, fontWeight: '700' }}>✕</Text>
              </TouchableOpacity>
            </View>

            <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
              <TextInput
                style={[styles.input, { flex: 1, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                placeholder="Tên TK hoặc Email (VD: tiendung)"
                placeholderTextColor={theme.textSubtle}
                autoCapitalize="none"
                value={wsMemberEmail}
                onChangeText={(txt) => setWsMemberEmail(handleSmartEmailChange(txt, wsMemberEmail))}
              />
              {!wsMemberEmail.includes('@') ? (
                <TouchableOpacity
                  onPress={() => setWsMemberEmail(normalizeSmartEmail(wsMemberEmail || 'user'))}
                  style={[styles.chip, { backgroundColor: theme.primarySoft, borderColor: theme.primary }]}
                >
                  <Text style={{ fontSize: 11, fontWeight: '700', color: theme.primaryText }}>@smartweek.vn</Text>
                </TouchableOpacity>
              ) : null}
            </View>

            <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text }}>Chọn chức vụ:</Text>
            <View style={styles.rowWrap}>
              {allowedInviteTiers.map((preset) => {
                const active = wsMemberTier === preset.tier;
                return (
                  <TouchableOpacity
                    key={preset.tier}
                    onPress={() => setWsMemberTier(preset.tier)}
                    style={[
                      styles.chip,
                      { borderColor: theme.border, backgroundColor: theme.cardAlt },
                      active && { backgroundColor: theme.primary, borderColor: theme.primary },
                    ]}
                  >
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: active ? '#fff' : theme.text }}>
                      {preset.defaultLabel}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              style={[styles.input, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
              placeholder="Chức danh riêng (tùy chọn)"
              placeholderTextColor={theme.textSubtle}
              value={wsCustomTitle}
              onChangeText={setWsCustomTitle}
            />

            <TouchableOpacity
              disabled={wsBusy || !wsMemberEmail.trim()}
              onPress={() => void handleAddWorkspaceMember()}
              style={[
                styles.primaryBtn,
                { backgroundColor: theme.primary },
                (!wsMemberEmail.trim() || wsBusy) && { opacity: 0.5 },
              ]}
            >
              <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13.5 }}>Thêm thành viên</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Modal 4: Member Detail & Actions (View Schedule / Change Role / Remove) */}
      <Modal
        visible={!!activeMember}
        transparent
        animationType={Platform.OS === 'web' ? 'none' : 'fade'}
        onRequestClose={() => setActiveMember(null)}
      >
        <View style={styles.modalBackdrop}>
          <View style={[styles.modalBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
            {activeMember && selectedSpace ? (() => {
              const isSelf = activeMember.userId === userId;
              const editable = canEditMember(activeMember);
              const tierRank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
              const myScore = (selectedSpace.myRole === 'OWNER' ? 10 : 0) + tierRank[selectedSpace.myTier || 'LOW'];
              const targetScore = (activeMember.role === 'OWNER' ? 10 : 0) + tierRank[activeMember.tier];
              const outStatus = outgoingCalMap[activeMember.userId] || 'NONE';
              const canSeeFull = isSelf || myScore > targetScore || outStatus === 'APPROVED';

              return (
                <>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 16, fontWeight: '800', color: theme.text }}>
                      {tierBadge(activeMember.tier).icon} {activeMember.name}
                    </Text>
                    <TouchableOpacity onPress={() => setActiveMember(null)}>
                      <Text style={{ fontSize: 16, color: theme.textSubtle, fontWeight: '700' }}>✕</Text>
                    </TouchableOpacity>
                  </View>
                  <Text style={{ fontSize: 12, color: theme.textSubtle }}>{activeMember.email}</Text>
                  <View style={[styles.rolePill, { backgroundColor: theme.primarySoft, borderColor: theme.border, alignSelf: 'flex-start' }]}>
                    <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primaryText }}>
                      {activeMember.positionLabel}
                    </Text>
                  </View>

                  <TouchableOpacity
                    disabled={wsBusy}
                    onPress={() => void handleOpenWorkspaceMemberCalendar(activeMember)}
                    style={[styles.primaryBtn, { backgroundColor: theme.primary }]}
                  >
                    <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>
                      {canSeeFull ? '📅 Xem lịch chi tiết' : '🔒 Xem giờ bận (Ẩn chi tiết)'}
                    </Text>
                  </TouchableOpacity>

                  {!canSeeFull ? (
                    <TouchableOpacity
                      disabled={wsBusy || outStatus === 'PENDING'}
                      onPress={() => void handleRequestMemberCalendar(activeMember)}
                      style={[
                        styles.smallBtn,
                        {
                          paddingVertical: 10,
                          backgroundColor: theme.primarySoft,
                          borderWidth: 1,
                          borderColor: theme.primary,
                        },
                        outStatus === 'PENDING' && { opacity: 0.6 },
                      ]}
                    >
                      <Text style={{ color: theme.primaryText, fontWeight: '700', fontSize: 12.5 }}>
                        {outStatus === 'PENDING'
                          ? `⏳ Đang chờ ${activeMember.name} duyệt`
                          : outStatus === 'REJECTED'
                            ? '📨 Xin lại quyền xem lịch chi tiết'
                            : '📨 Xin xem chi tiết lịch'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}

                  {editable && selectedSpace.tierPresets ? (
                    <View style={{ gap: 6, marginTop: 4 }}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text }}>Đổi chức vụ:</Text>
                      <View style={styles.rowWrap}>
                        {selectedSpace.tierPresets
                          .filter((p) => selectedSpace.myRole === 'OWNER' || p.tier !== 'HIGH')
                          .map((p) => {
                            const isCur = activeMember.tier === p.tier;
                            return (
                              <TouchableOpacity
                                key={p.tier}
                                disabled={wsBusy || isCur}
                                onPress={() => void handleChangeMemberTier(activeMember, p.tier)}
                                style={[
                                  styles.chip,
                                  {
                                    borderColor: isCur ? theme.primary : theme.border,
                                    backgroundColor: isCur ? theme.primary : theme.cardAlt,
                                  },
                                ]}
                              >
                                <Text style={{ fontSize: 11.5, fontWeight: '700', color: isCur ? '#fff' : theme.text }}>
                                  {p.defaultLabel}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                      </View>
                    </View>
                  ) : null}

                  {editable || (isSelf && activeMember.role !== 'OWNER') ? (
                    <TouchableOpacity
                      disabled={wsBusy}
                      onPress={() => {
                        const target = activeMember;
                        setActiveMember(null);
                        handleRemoveWorkspaceMember(target);
                      }}
                      style={[styles.smallBtn, { backgroundColor: theme.dangerSoft, paddingVertical: 10 }]}
                    >
                      <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '700' }}>
                        {isSelf ? '👋 Rời khỏi nhóm' : '🗑️ Gỡ khỏi nhóm'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </>
              );
            })() : null}
          </View>
        </View>
      </Modal>

    </View>
  );
}

const styles = StyleSheet.create({
  scrollBody: { padding: 12, gap: 10, paddingBottom: 32 },
  headerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  addGroupBtn: { borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  toastBar: { borderRadius: 10, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 8 },
  wsPillRow: { gap: 8, paddingVertical: 2 },
  wsPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  emptyCard: { borderRadius: 14, borderWidth: 1, padding: 24, alignItems: 'center', gap: 6 },
  segmentBar: { flexDirection: 'row', borderRadius: 10, borderWidth: 1, padding: 3, gap: 4 },
  segmentBtn: { flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: 'center' },
  memberItem: { borderRadius: 12, borderWidth: 1, padding: 10 },
  rolePill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  trashBtn: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 8 },
  smallBtn: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 8, alignItems: 'center' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 13.5 },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 7, borderRadius: 9, borderWidth: 1 },
  miniChip: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, borderWidth: 1 },
  primaryBtn: { paddingVertical: 11, borderRadius: 10, alignItems: 'center' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.6)',
    justifyContent: 'center',
    padding: 18,
  },
  modalBox: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    gap: 10,
    maxWidth: 400,
    width: '100%',
    alignSelf: 'center',
  },
});
