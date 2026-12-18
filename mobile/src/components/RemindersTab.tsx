import React, { useState } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Switch,
  StyleSheet,
} from 'react-native';
import type {
  MobileEvent,
  MobileUser,
  ReminderSettingsData,
  UserRoleSummary,
} from '../api';
import { exportEventsToIcs } from '../ics';
import { forceUpdatePwa } from '../pwaUpdate';
import type { AppTheme, ThemeMode } from '../theme';

interface Props {
  theme: AppTheme;
  themeMode: ThemeMode;
  user: MobileUser;
  roleSummary: UserRoleSummary | null;
  events: MobileEvent[];
  settings: ReminderSettingsData;
  reminderLogs: any[];
  onChangeSettings: (updater: (prev: ReminderSettingsData) => ReminderSettingsData) => void;
  onSaveSettings: (override?: ReminderSettingsData) => Promise<void>;
  onTestDdutBanner: () => Promise<void>;
  onToggleTheme: () => void;
  onOpenWorkspaces: () => void;
  onLogout: () => void;
}

export function RemindersTab({
  theme,
  themeMode,
  user,
  roleSummary,
  events,
  settings,
  reminderLogs,
  onChangeSettings,
  onSaveSettings,
  onTestDdutBanner,
  onToggleTheme,
  onOpenWorkspaces,
  onLogout,
}: Props) {
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);

  const handleForceUpdate = async () => {
    setUpdatingApp(true);
    setStatusMsg('🔄 Đang xóa cache cũ & tải phiên bản mới nhất...');
    await forceUpdatePwa();
  };

  const applyAndSave = async (patch: Partial<ReminderSettingsData>, okText?: string) => {
    const next: ReminderSettingsData = { ...settings, ...patch };
    onChangeSettings(() => next);
    setBusy(true);
    try {
      await onSaveSettings(next);
      setStatusMsg(okText || `✅ Đã lưu! Nhắc trước ${next.minutesBefore} phút.`);
    } catch {
      setStatusMsg('⚠️ Lưu cài đặt thất bại. Hãy thử lại.');
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async () => {
    setBusy(true);
    try {
      await onSaveSettings(settings);
      setStatusMsg(`✅ Đã lưu! Hệ thống sẽ nhắc trước ${settings.minutesBefore} phút.`);
    } catch {
      setStatusMsg('⚠️ Lưu cài đặt thất bại.');
    } finally {
      setBusy(false);
    }
  };

  const handleTest = async () => {
    setBusy(true);
    try {
      await onTestDdutBanner();
      setStatusMsg('🔔 Đã gửi thông báo thử nghiệm!');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
      {/* Account & Live Workspace Role Card */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>👤 {user.name}</Text>
            <Text style={{ fontSize: 12, color: theme.textSubtle, marginTop: 2 }}>{user.email}</Text>
          </View>
          <TouchableOpacity
            onPress={onOpenWorkspaces}
            style={[
              styles.outlineBtn,
              {
                paddingHorizontal: 10,
                paddingVertical: 6,
                borderColor: theme.primary,
                backgroundColor: theme.primarySoft,
              },
            ]}
          >
            <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primaryText }}>Workspace ›</Text>
          </TouchableOpacity>
        </View>
        <View
          style={{
            borderRadius: 10,
            padding: 10,
            backgroundColor: theme.cardAlt,
            borderWidth: 1,
            borderColor: theme.border,
            gap: 4,
          }}
        >
          <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textSubtle }}>VAI TRÒ HIỆN TẠI</Text>
          <Text style={{ fontSize: 13, fontWeight: '800', color: theme.text }}>
            {roleSummary?.badgeText || '👤 Người dùng cá nhân (Chưa có nhóm)'}
          </Text>
          {roleSummary?.hasWorkspace
            ? roleSummary.workspaces.map((ws) => (
                <Text key={ws.workspaceId} style={{ fontSize: 11.5, color: theme.textMuted }}>
                  • {ws.workspaceName} ({ws.workspaceTypeLabel}): {ws.positionLabel}
                </Text>
              ))
            : null}
        </View>
      </View>

      {/* Appearance / Dark Mode */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.rowLabel, { color: theme.text }]}>
              {themeMode === 'dark' ? '🌙 Chế độ tối (Dark Mode)' : '☀️ Chế độ sáng (Light Mode)'}
            </Text>
            <Text style={{ fontSize: 11, color: theme.textSubtle }}>
              Tự động lưu tùy chọn giao diện trên thiết bị này
            </Text>
          </View>
          <Switch value={themeMode === 'dark'} onValueChange={onToggleTheme} />
        </View>
      </View>

      {/* Master Reminder Switch + Lead Time */}
      <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
        <Text style={[styles.sectionTitle, { color: theme.text }]}>
          🔔 Cài đặt nhắc lịch (đang chọn: {settings.minutesBefore}p)
        </Text>
        <View style={styles.switchRow}>
          <Text style={[styles.rowLabel, { color: theme.text }]}>Bật nhắc lịch tự động</Text>
          <Switch
            value={settings.enabled}
            onValueChange={(v) =>
              void applyAndSave(
                { enabled: v },
                v ? '✅ Đã bật nhắc lịch tự động.' : '🔕 Đã tắt nhắc lịch tự động.'
              )
            }
          />
        </View>

        <Text style={{ fontSize: 11, fontWeight: '600', color: theme.textSubtle }}>
          Nhắc trước giờ bắt đầu (bấm để lưu ngay):
        </Text>
        <View style={styles.minuteGrid}>
          {[1, 5, 10, 15, 30, 60].map((m) => {
            const active = settings.minutesBefore === m;
            return (
              <TouchableOpacity
                key={m}
                onPress={() =>
                  void applyAndSave({ minutesBefore: m }, `✅ Đã đổi thời gian nhắc trước thành ${m} phút.`)
                }
                style={[
                  styles.minuteChip,
                  { borderColor: theme.border, backgroundColor: theme.cardAlt },
                  active && { backgroundColor: theme.primary, borderColor: theme.primary },
                ]}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: active ? '#fff' : theme.text }}>
                  {m} phút
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={[styles.divider, { backgroundColor: theme.border }]} />

        <View style={styles.switchRow}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.rowLabel, { color: theme.text }]}>
              📱 Thông báo trên màn hình
            </Text>
            <Text style={{ fontSize: 11, color: theme.textSubtle, marginTop: 2 }}>
              Hiện banner + âm báo khi mở app. Xuất file .ics bên dưới để nhận báo thức nền qua Lịch iPhone.
            </Text>
          </View>
          <Switch
            value={settings.inAppEnabled}
            onValueChange={(v) =>
              void applyAndSave(
                { inAppEnabled: v },
                v ? '✅ Đã bật thông báo trên App.' : '🔕 Đã tắt thông báo trên App.'
              )
            }
          />
        </View>
      </View>

      {/* Save & Test */}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <TouchableOpacity
          disabled={busy}
          onPress={() => void handleSave()}
          style={[styles.primaryBtn, { flex: 1, backgroundColor: theme.primary }]}
        >
          <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>Lưu cài đặt</Text>
        </TouchableOpacity>
        <TouchableOpacity
          disabled={busy}
          onPress={() => void handleTest()}
          style={[
            styles.primaryBtn,
            { flex: 1, backgroundColor: theme.primarySoft, borderWidth: 1, borderColor: theme.primary },
          ]}
        >
          <Text style={{ color: theme.primaryText, fontWeight: '700', fontSize: 13 }}>🔔 Gửi thử thông báo</Text>
        </TouchableOpacity>
      </View>

      {statusMsg ? (
        <Text style={{ fontSize: 12, fontWeight: '600', color: theme.primaryText }}>{statusMsg}</Text>
      ) : null}

      {/* Update to latest PWA build (1-tap, no pull-to-refresh needed) */}
      <TouchableOpacity
        disabled={updatingApp}
        onPress={() => void handleForceUpdate()}
        style={[
          styles.outlineBtn,
          { borderColor: theme.primary, backgroundColor: theme.primarySoft },
          updatingApp && { opacity: 0.6 },
        ]}
      >
        <Text style={{ fontSize: 13, fontWeight: '700', color: theme.primaryText }}>
          {updatingApp ? '⏳ Đang tải bản mới nhất...' : '🔄 Cập nhật bản mới nhất'}
        </Text>
      </TouchableOpacity>

      {/* Export .ics shortcut */}
      <TouchableOpacity
        onPress={() => void exportEventsToIcs(events)}
        style={[styles.outlineBtn, { borderColor: theme.border, backgroundColor: theme.card }]}
      >
        <Text style={{ fontSize: 13, fontWeight: '700', color: theme.text }}>
          📥 Xuất file lịch .ics (Apple / Google Calendar)
        </Text>
      </TouchableOpacity>

      {/* Reminder History */}
      {reminderLogs.length > 0 ? (
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          <Text style={[styles.rowLabel, { color: theme.text }]}>Lịch sử nhắc lịch gần đây</Text>
          {reminderLogs.map((l) => (
            <View key={l.id} style={[styles.logRow, { borderTopColor: theme.border }]}>
              <Text style={{ flex: 1, fontSize: 12, color: theme.text }} numberOfLines={1}>
                {l.event?.title || 'Sự kiện'} {l.event?.location ? `(${l.event.location})` : ''}
              </Text>
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: '700',
                  color:
                    l.status === 'SENT'
                      ? theme.success
                      : l.status === 'FAILED'
                        ? theme.danger
                        : l.status === 'PENDING'
                          ? theme.warning
                          : theme.textSubtle,
                }}
              >
                {l.channel} • {l.status}
              </Text>
            </View>
          ))}
        </View>
      ) : null}

      {/* Account & Logout */}
      <TouchableOpacity
        onPress={onLogout}
        style={[styles.logoutBtn, { backgroundColor: theme.dangerSoft }]}
      >
        <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 13 }}>
          Đăng xuất ({user.email})
        </Text>
      </TouchableOpacity>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 12, gap: 12, paddingBottom: 32 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 10 },
  sectionTitle: { fontSize: 15, fontWeight: '800' },
  switchRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  rowLabel: { fontSize: 13, fontWeight: '700' },
  divider: { height: 1, opacity: 0.7 },
  minuteGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  minuteChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1 },
  outlineBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  primaryBtn: { paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
  logRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, paddingTop: 7 },
  logoutBtn: { paddingVertical: 12, borderRadius: 10, alignItems: 'center' },
});
