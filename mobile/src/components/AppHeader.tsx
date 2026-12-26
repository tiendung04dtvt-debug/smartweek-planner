import React from 'react';
import { Image, Platform, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { ConnectionMode, UserRoleSummary } from '../api';
import type { AppTheme, ThemeMode } from '../theme';

interface Props {
  theme: AppTheme;
  themeMode: ThemeMode;
  connectionMode: ConnectionMode;
  completedCount: number;
  totalCount: number;
  minutesBefore: number;
  roleSummary: UserRoleSummary | null;
  keyboardVisible: boolean;
  syncing?: boolean;
  pendingSyncCount?: number;
  cloudRecoverable?: boolean;
  updateAvailable?: boolean;
  onSyncAll: () => void;
  onRecoverCloud?: () => void;
  onApplyUpdate: () => void;
  onToggleTheme: () => void;
  onTestBanner: () => void;
  onOpenGroups: () => void;
}

export function AppHeader({
  theme,
  themeMode,
  connectionMode,
  completedCount,
  totalCount,
  minutesBefore,
  roleSummary,
  keyboardVisible,
  syncing,
  pendingSyncCount = 0,
  cloudRecoverable = false,
  updateAvailable,
  onSyncAll,
  onRecoverCloud,
  onApplyUpdate,
  onToggleTheme,
  onTestBanner,
  onOpenGroups,
}: Props) {
  return (
    <>
      <View style={[styles.header, { backgroundColor: theme.card, borderBottomColor: theme.border }]}>
        <View style={styles.headerLeft}>
          <Image source={require('../../assets/smartweek-logo.png')} style={styles.miniLogoImg} />
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Text style={[styles.headerTitle, { color: theme.text }]}>SmartWeek</Text>
              <TouchableOpacity
                activeOpacity={0.75}
                onPress={onSyncAll}
                disabled={syncing}
                style={[
                  styles.syncPill,
                  {
                    backgroundColor:
                      connectionMode === 'cloud' && pendingSyncCount === 0
                        ? theme.successSoft
                        : theme.warningSoft,
                    borderColor:
                      connectionMode === 'cloud' && pendingSyncCount === 0
                        ? theme.success
                        : theme.warningBorder,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 9.5,
                    fontWeight: '700',
                    color:
                      connectionMode === 'cloud' && pendingSyncCount === 0
                        ? theme.success
                        : theme.warningText,
                  }}
                >
                  {pendingSyncCount > 0
                    ? connectionMode === 'offline'
                      ? `📱 Offline • ${pendingSyncCount} chờ`
                      : `⏳ Chờ đồng bộ (${pendingSyncCount})`
                    : connectionMode === 'cloud'
                      ? '☁️ Cloud ✓'
                      : '📱 Offline'}
                </Text>
              </TouchableOpacity>
            </View>
            <Text style={{ fontSize: 11, color: theme.textSubtle }}>
              {completedCount}/{totalCount} hoàn thành • Nhắc trước {minutesBefore}p
            </Text>
          </View>
        </View>
        <View style={[styles.headerActions, Platform.OS !== 'web' && { marginRight: 44 }]}>
          <TouchableOpacity
            onPress={onSyncAll}
            disabled={syncing}
            style={[
              styles.iconBtn,
              { backgroundColor: theme.cardAlt, borderColor: theme.border },
              syncing && { opacity: 0.55 },
            ]}
            accessibilityLabel="Đồng bộ dữ liệu & kiểm tra cập nhật"
          >
            <Text style={{ fontSize: 14 }}>{syncing ? '⏳' : '🔄'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onToggleTheme}
            style={[styles.iconBtn, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
            accessibilityLabel="Đổi giao diện Sáng / Tối"
          >
            <Text style={{ fontSize: 14 }}>{themeMode === 'dark' ? '☀️' : '🌙'}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.testNotifChip, { backgroundColor: theme.primarySoft, borderColor: theme.primary }]}
            onPress={onTestBanner}
          >
            <Text style={{ color: theme.primaryText, fontSize: 11.5, fontWeight: '700' }}>🔔 Thử báo</Text>
          </TouchableOpacity>
        </View>
      </View>

      {cloudRecoverable && onRecoverCloud ? (
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={onRecoverCloud}
          style={[styles.updateBanner, { backgroundColor: theme.warning }]}
        >
          <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '700', flex: 1 }}>
            📶 5G/Wi-Fi đã có mạng Cloud (bạn đang ở phiên cục bộ)
          </Text>
          <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '800', textDecorationLine: 'underline' }}>
            Đăng nhập Cloud ›
          </Text>
        </TouchableOpacity>
      ) : null}

      {updateAvailable ? (
        <TouchableOpacity
          activeOpacity={0.85}
          onPress={onApplyUpdate}
          style={[styles.updateBanner, { backgroundColor: theme.primary }]}
        >
          <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '700', flex: 1 }}>
            ✨ Đã có phiên bản SmartWeek mới!
          </Text>
          <Text style={{ color: '#fff', fontSize: 11.5, fontWeight: '800', textDecorationLine: 'underline' }}>
            Cập nhật ngay ›
          </Text>
        </TouchableOpacity>
      ) : null}

      {!keyboardVisible ? (
        <TouchableOpacity
          activeOpacity={0.8}
          onPress={onOpenGroups}
          style={[
            styles.roleStrip,
            {
              backgroundColor:
                roleSummary?.highestTier === 'HIGH'
                  ? theme.warningSoft
                  : roleSummary?.highestTier === 'MEDIUM'
                    ? theme.primarySoft
                    : theme.cardAlt,
              borderBottomColor: theme.border,
            },
          ]}
        >
          <Text
            style={{
              flex: 1,
              fontSize: 11.5,
              fontWeight: '700',
              color:
                roleSummary?.highestTier === 'HIGH'
                  ? theme.warningText
                  : roleSummary?.highestTier === 'MEDIUM'
                    ? theme.primaryText
                    : theme.textMuted,
            }}
            numberOfLines={1}
          >
            {roleSummary?.badgeText || '👤 Người dùng cá nhân (Chưa có nhóm)'}
          </Text>
          <Text style={{ fontSize: 10.5, fontWeight: '700', color: theme.primaryText }}>Nhóm ›</Text>
        </TouchableOpacity>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  headerLeft: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  miniLogoImg: { width: 34, height: 34, borderRadius: 9 },
  syncPill: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 6, paddingVertical: 1.5 },
  headerTitle: { fontSize: 15, fontWeight: '800' },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  testNotifChip: { borderWidth: 1, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 999 },
  updateBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  roleStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderBottomWidth: 1,
  },
});
