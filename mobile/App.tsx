import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import {
  clearSession,
  flushOfflineEventQueue,
  getConnectionMode,
  getPendingSyncCount,
  hydrateSession,
  isLocalOnlySession,
  mobileApi,
  probeCloudHealth,
  refreshPendingSyncCount,
  saveTheme,
  subscribeConnectionMode,
  subscribePendingSyncCount,
  type ConnectionMode,
  type DdutNotificationItem,
  type MobileEvent,
  type MobileUser,
  type ReminderSettingsData,
  type UserRoleSummary,
  type WorkspaceItem,
} from './src/api';
import {
  formatDdutCopy,
  requestNotificationPermission,
  triggerWebOrSoundAlert,
} from './src/notifications';
import { checkForPwaUpdate, forceUpdatePwa, subscribePwaUpdateAvailable } from './src/pwaUpdate';
import { DARK_THEME, LIGHT_THEME, type ThemeMode } from './src/theme';
import { formatDateYMD, formatHHMM, getMonday, pad2 } from './src/utils/date';
import { useReminderMonitor } from './src/hooks/useReminderMonitor';
import { AppHeader } from './src/components/AppHeader';
import { AuthScreen } from './src/components/AuthScreen';
import { ChatTab, type ChatItem } from './src/components/ChatTab';
import { DdutNotificationBanner } from './src/components/DdutNotificationBanner';
import { EventEditorModal } from './src/components/EventEditorModal';
import { FamilyWorkspaceTab } from './src/components/FamilyWorkspaceTab';
import { RemindersTab } from './src/components/RemindersTab';
import { ReportsTab } from './src/components/ReportsTab';
import { ScheduleTab } from './src/components/ScheduleTab';
import { SmartImportModal } from './src/components/SmartImportModal';

type TabKey = 'schedule' | 'chat' | 'groups' | 'reports' | 'reminders';

const DEFAULT_SETTINGS: ReminderSettingsData = {
  enabled: true,
  minutesBefore: 15,
  inAppEnabled: true,
};

export default function App() {
  const { width: windowWidth } = useWindowDimensions();
  const isDesktopWeb = Platform.OS === 'web' && windowWidth > 500;

  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState<MobileUser | null>(null);
  const [roleSummary, setRoleSummary] = useState<UserRoleSummary | null>(null);
  const [themeMode, setThemeMode] = useState<ThemeMode>('light');
  const [connectionMode, setConnectionMode] = useState<ConnectionMode>(() => getConnectionMode());
  const [activeTab, setActiveTab] = useState<TabKey>('schedule');

  const theme = themeMode === 'dark' ? DARK_THEME : LIGHT_THEME;

  // Schedule state
  const [weekAnchor, setWeekAnchor] = useState<Date>(() => getMonday(new Date()));
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(() => {
    const d = new Date().getDay();
    return d === 0 ? 6 : d - 1;
  });
  const [scheduleView, setScheduleView] = useState<'day' | 'week'>('day');
  const [events, setEvents] = useState<MobileEvent[]>([]);
  const [loadingEvents, setLoadingEvents] = useState(false);
  const eventsReqSeqRef = useRef(0);

  // Event editor & Smart AI import modals
  const [modalOpen, setModalOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [editingEvent, setEditingEvent] = useState<MobileEvent | null>(null);
  const [quickIn14Min, setQuickIn14Min] = useState(false);
  const [defaultWorkspaceId, setDefaultWorkspaceId] = useState('');

  // Workspace viewer
  const [viewingCalendar, setViewingCalendar] = useState<{
    id: string;
    name: string;
    subtitle: string;
    redacted?: boolean;
    events: MobileEvent[];
  } | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]);

  // Notifications & reminder settings
  const [banners, setBanners] = useState<DdutNotificationItem[]>([]);
  const shownBannerIdsRef = useRef<Set<string>>(new Set());
  const [settings, setSettings] = useState<ReminderSettingsData>(DEFAULT_SETTINGS);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const [reminderLogs, setReminderLogs] = useState<any[]>([]);

  // Chat & keyboard
  const [chatMessages, setChatMessages] = useState<ChatItem[]>([]);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const keyboardVisible = keyboardHeight > 0;
  const [syncingAll, setSyncingAll] = useState(false);
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(() => getPendingSyncCount());
  const [cloudRecoverable, setCloudRecoverable] = useState(false);
  const [updateAvailable, setUpdateAvailable] = useState(false);

  useEffect(() => {
    const onShow = (e: any) => setKeyboardHeight(e?.endCoordinates?.height || 310);
    const onHide = () => setKeyboardHeight(0);
    const subs = [
      Keyboard.addListener('keyboardWillShow', onShow),
      Keyboard.addListener('keyboardDidShow', onShow),
      Keyboard.addListener('keyboardWillHide', onHide),
      Keyboard.addListener('keyboardDidHide', onHide),
    ];
    return () => subs.forEach((s) => s.remove());
  }, []);

  const pushBanner = useCallback((item: DdutNotificationItem) => {
    setBanners((prev) => (prev.some((x) => x.id === item.id) ? prev : [item, ...prev].slice(0, 3)));
    void triggerWebOrSoundAlert(item);
  }, []);

  useEffect(() => {
    const unsubMode = subscribeConnectionMode(setConnectionMode);
    const unsubPending = subscribePendingSyncCount(setPendingSyncCount);
    const unsubUpdate = subscribePwaUpdateAvailable(() => setUpdateAvailable(true));
    hydrateSession()
      .then(({ user: savedUser, theme: savedTheme }) => {
        setThemeMode(savedTheme);
        if (savedUser) setUser(savedUser);
        void refreshPendingSyncCount();
      })
      .finally(() => setBooting(false));
    return () => {
      unsubMode();
      unsubPending();
      unsubUpdate();
    };
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeMode((prev) => {
      const next: ThemeMode = prev === 'light' ? 'dark' : 'light';
      void saveTheme(next);
      return next;
    });
  }, []);

  const weekDays = useMemo(
    () =>
      Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weekAnchor);
        d.setDate(weekAnchor.getDate() + i);
        return d;
      }),
    [weekAnchor]
  );

  const loadEvents = useCallback(async () => {
    if (!user) return;
    const reqId = ++eventsReqSeqRef.current;
    setLoadingEvents(true);
    try {
      const start = new Date(weekAnchor);
      const end = new Date(weekAnchor);
      end.setDate(end.getDate() + 6);
      end.setHours(23, 59, 59, 999);
      const list = await mobileApi.getEvents(start.toISOString(), end.toISOString());
      if (reqId !== eventsReqSeqRef.current) return;
      const safe = Array.isArray(list) ? list : [];
      setEvents(safe);
    } catch (err) {
      if (reqId === eventsReqSeqRef.current) console.warn('Load events failed:', err);
    } finally {
      if (reqId === eventsReqSeqRef.current) setLoadingEvents(false);
    }
  }, [user, weekAnchor]);

  const loadReminderState = useCallback(async () => {
    if (!user) return;
    try {
      const [cfg, logs] = await Promise.all([
        mobileApi.getReminderSettings(),
        mobileApi.getReminderHistory().catch(() => []),
      ]);
      setSettings((prev) => ({ ...prev, ...cfg }));
      setReminderLogs(Array.isArray(logs) ? logs.slice(0, 10) : []);
    } catch {}
  }, [user]);

  const loadMe = useCallback(async () => {
    if (!user) return;
    try {
      const me = await mobileApi.getMe();
      setRoleSummary(me.roleSummary);
    } catch {}
  }, [user]);

  const loadWorkspaces = useCallback(async () => {
    if (!user) return;
    try {
      const list = await mobileApi.getWorkspaces();
      setWorkspaces(Array.isArray(list) ? list : []);
    } catch {}
  }, [user]);

  const loadChatHistory = useCallback(async () => {
    if (!user) return;
    try {
      const hist = await mobileApi.getChatHistory();
      if (Array.isArray(hist)) {
        setChatMessages(
          hist.map((m) => {
            let count = 0;
            if (m.actionsTaken) {
              try {
                const parsed = JSON.parse(m.actionsTaken);
                if (Array.isArray(parsed)) count = parsed.length;
              } catch {}
            }
            return { id: m.id, role: m.role, content: m.content, actionsCount: count };
          })
        );
      }
    } catch {}
  }, [user]);

  const loadEventsRef = useRef(loadEvents);
  loadEventsRef.current = loadEvents;

  // Initial user-scoped data hydration (does NOT re-run when shifting weeks)
  useEffect(() => {
    if (!user) return;
    void requestNotificationPermission();
    void refreshPendingSyncCount();
    void loadMe();
    void loadReminderState();
    void loadWorkspaces();
    void loadChatHistory();
  }, [user, loadMe, loadReminderState, loadWorkspaces, loadChatHistory]);

  // Automatically flush queued offline events when browser regains connectivity or returns to foreground
  useEffect(() => {
    if (!user || Platform.OS !== 'web' || typeof window === 'undefined') return;
    const tryAutoSync = async () => {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      if (isLocalOnlySession()) {
        const reachable = await probeCloudHealth();
        setCloudRecoverable(reachable);
        return;
      }
      setCloudRecoverable(false);
      await probeCloudHealth();
      const res = await flushOfflineEventQueue().catch(() => ({ synced: 0, remaining: 0 }));
      if (res.synced > 0) {
        await loadEventsRef.current();
        pushBanner({
          id: `offline-synced-${Date.now()}`,
          title: '☁️ Đã đồng bộ lịch ngoại tuyến',
          body: `Đã tự động cập nhật ${res.synced} thay đổi lên Cloud PostgreSQL.`,
          timeLabel: `${pad2(new Date().getHours())}:${pad2(new Date().getMinutes())}`,
        });
      }
    };
    void tryAutoSync();
    const onOnline = () => {
      void tryAutoSync();
    };
    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        void tryAutoSync();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [user, pushBanner]);

  // Week-scoped events fetch
  useEffect(() => {
    if (!user) return;
    void loadEvents();
  }, [user, loadEvents]);

  useReminderMonitor({
    enabled: Boolean(user),
    events,
    settings,
    shownBannerIdsRef,
    onPushBanner: pushBanner,
  });

  const activeEvents = viewingCalendar ? viewingCalendar.events : events;
  const isReadOnly = Boolean(viewingCalendar);
  const selectedDayDate = weekDays[selectedDayIdx];

  const dayEvents = useMemo(() => {
    const targetYmd = formatDateYMD(selectedDayDate);
    return activeEvents
      .filter((e) => formatDateYMD(new Date(e.start)) === targetYmd)
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  }, [activeEvents, selectedDayDate]);

  const completedCount = activeEvents.filter((e) => e.isCompleted).length;
  const totalCount = activeEvents.length;

  const workspaceMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const w of workspaces) map[w.id] = w.name;
    return map;
  }, [workspaces]);

  const shiftWeek = (deltaDays: number) => {
    setWeekAnchor((prev) => {
      const next = new Date(prev);
      next.setDate(prev.getDate() + deltaDays);
      return next;
    });
  };

  const resetToToday = () => {
    setWeekAnchor(getMonday(new Date()));
    const d = new Date().getDay();
    setSelectedDayIdx(d === 0 ? 6 : d - 1);
  };

  const openCreateModal = (quick14 = false, wsId = '') => {
    if (isReadOnly) return;
    setEditingEvent(null);
    setQuickIn14Min(quick14);
    setDefaultWorkspaceId(wsId);
    setModalOpen(true);
  };

  const handleEventTap = (ev: MobileEvent) => {
    if (isReadOnly) {
      const msg = viewingCalendar?.redacted
        ? `🔒 Khung giờ bận của ${viewingCalendar.name}\n⏰ ${formatHHMM(ev.start)} – ${formatHHMM(ev.end)}\n\nThông tin chi tiết được ẩn vì đây là lịch của cấp trên / ngang bậc.`
        : `📌 ${ev.title}\n⏰ ${formatHHMM(ev.start)} – ${formatHHMM(ev.end)}${
            ev.location ? `\n📍 Phòng: ${ev.location}` : ''
          }\n\n🔒 Chế độ xem lịch của ${viewingCalendar?.name} (Chỉ đọc).`;
      if (Platform.OS === 'web') window.alert(msg);
      else Alert.alert('Xem lịch', msg);
      return;
    }
    setEditingEvent(ev);
    setQuickIn14Min(false);
    setModalOpen(true);
  };

  const handleToggleComplete = async (ev: MobileEvent) => {
    if (isReadOnly) return;
    try {
      const updated = await mobileApi.toggleComplete(ev.id, !ev.isCompleted);
      setEvents((prev) => prev.map((x) => (x.id === ev.id ? updated : x)));
    } catch {}
  };

  const handleEventSaved = async (saved: MobileEvent) => {
    setModalOpen(false);
    await loadEvents();
    await loadReminderState();
    if (saved.workspaceId) await loadWorkspaces();

    const minsLeft = (new Date(saved.start).getTime() - Date.now()) / 60_000;
    if (!saved.isCompleted && minsLeft > 0 && minsLeft <= settings.minutesBefore) {
      const copy = formatDdutCopy(saved, settings.minutesBefore);
      pushBanner({
        id: `instant-${saved.id}`,
        eventId: saved.id,
        title: copy.title,
        body: copy.body,
        timeLabel: `${pad2(new Date().getHours())}:${pad2(new Date().getMinutes())}`,
        minutesBefore: settings.minutesBefore,
      });
    }
  };

  const handleSaveSettings = async (override?: ReminderSettingsData) => {
    const target = override || settingsRef.current;
    setSettings(target);
    await mobileApi.updateReminderSettings({
      enabled: target.enabled,
      minutesBefore: target.minutesBefore,
      inAppEnabled: target.inAppEnabled,
    });
    await loadReminderState();
  };

  const handleTestDdutBanner = async () => {
    try {
      const res = await mobileApi.sendTestReminder();
      pushBanner(res.notification);
    } catch {
      const sample = formatDdutCopy(
        {
          title: 'Công nghệ phần mềm',
          start: new Date(Date.now() + settings.minutesBefore * 60_000),
          category: 'study',
          location: 'P.206',
        },
        settings.minutesBefore
      );
      pushBanner({
        id: `local-test-${Date.now()}`,
        title: sample.title,
        body: sample.body,
        timeLabel: sample.timeLabel,
      });
    }
  };

  const handleSyncAll = useCallback(async () => {
    if (!user || syncingAll) return;
    setSyncingAll(true);
    try {
      const cloudOk = await probeCloudHealth();
      if (isLocalOnlySession()) {
        setCloudRecoverable(cloudOk);
      } else {
        setCloudRecoverable(false);
      }
      const syncRes = await flushOfflineEventQueue().catch(() => ({ synced: 0, remaining: 0 }));
      const [hasUpdate] = await Promise.all([
        checkForPwaUpdate(),
        loadEvents(),
        loadMe(),
        loadWorkspaces(),
        loadChatHistory(),
        loadReminderState(),
      ]);
      if (syncRes.synced > 0) {
        pushBanner({
          id: `manual-sync-${Date.now()}`,
          title: '☁️ Đã đồng bộ lịch ngoại tuyến',
          body: `Đã cập nhật ${syncRes.synced} thay đổi lên Cloud PostgreSQL.`,
          timeLabel: `${pad2(new Date().getHours())}:${pad2(new Date().getMinutes())}`,
        });
      }
      if (hasUpdate) setUpdateAvailable(true);
    } finally {
      setSyncingAll(false);
    }
  }, [user, syncingAll, loadEvents, loadMe, loadWorkspaces, loadChatHistory, loadReminderState, pushBanner]);

  const handleLogout = () => {
    void clearSession();
    eventsReqSeqRef.current++;
    shownBannerIdsRef.current.clear();
    setEvents([]);
    setWorkspaces([]);
    setReminderLogs([]);
    setBanners([]);
    setViewingCalendar(null);
    setChatMessages([]);
    setRoleSummary(null);
    setPendingSyncCount(0);
    setCloudRecoverable(false);
    setActiveTab('schedule');
    setUser(null);
  };

  const content = booting ? (
    <View style={[styles.center, { backgroundColor: theme.bg }]}>
      <ActivityIndicator size="large" color={theme.primary} />
    </View>
  ) : !user ? (
    <AuthScreen
      theme={theme}
      keyboardHeight={keyboardHeight}
      onAuthenticated={(authedUser, authedRole) => {
        setActiveTab('schedule');
        setViewingCalendar(null);
        setRoleSummary(authedRole);
        setUser(authedUser);
      }}
    />
  ) : (
    <View
      style={[
        styles.appBody,
        { backgroundColor: theme.bg },
        keyboardHeight > 0
          ? { paddingBottom: Platform.OS === 'ios' ? Math.max(keyboardHeight - 24, 0) : keyboardHeight }
          : null,
      ]}
    >
      <AppHeader
        theme={theme}
        themeMode={themeMode}
        connectionMode={connectionMode}
        completedCount={completedCount}
        totalCount={totalCount}
        minutesBefore={settings.minutesBefore}
        roleSummary={roleSummary}
        keyboardVisible={keyboardVisible}
        syncing={syncingAll}
        pendingSyncCount={pendingSyncCount}
        cloudRecoverable={cloudRecoverable}
        updateAvailable={updateAvailable}
        onSyncAll={() => void handleSyncAll()}
        onRecoverCloud={handleLogout}
        onApplyUpdate={() => void forceUpdatePwa()}
        onToggleTheme={toggleTheme}
        onTestBanner={() => void handleTestDdutBanner()}
        onOpenGroups={() => setActiveTab('groups')}
      />

      {activeTab === 'schedule' ? (
        <ScheduleTab
          theme={theme}
          themeMode={themeMode}
          weekDays={weekDays}
          selectedDayIdx={selectedDayIdx}
          scheduleView={scheduleView}
          activeEvents={activeEvents}
          dayEvents={dayEvents}
          loadingEvents={loadingEvents}
          isReadOnly={isReadOnly}
          viewingCalendar={viewingCalendar}
          workspaceMap={workspaceMap}
          minutesBefore={settings.minutesBefore}
          onShiftWeek={shiftWeek}
          onResetToday={resetToToday}
          onChangeScheduleView={setScheduleView}
          onSelectDayIdx={setSelectedDayIdx}
          onExitSharedCalendar={() => setViewingCalendar(null)}
          onEventTap={handleEventTap}
          onToggleComplete={(ev) => void handleToggleComplete(ev)}
          onOpenCreate={() => openCreateModal(false)}
          onOpenSmartImport={() => setImportModalOpen(true)}
        />
      ) : activeTab === 'chat' ? (
        <ChatTab
          theme={theme}
          minutesBefore={settings.minutesBefore}
          messages={chatMessages}
          keyboardVisible={keyboardVisible}
          onAppendMessages={(items) => setChatMessages((prev) => [...prev, ...items])}
          onClearHistory={() => setChatMessages([])}
          onEventsMutated={async () => {
            await loadEvents();
            await loadReminderState();
          }}
          onOpenSmartImport={() => setImportModalOpen(true)}
        />
      ) : activeTab === 'groups' ? (
        <FamilyWorkspaceTab
          theme={theme}
          userId={user.id}
          roleSummary={roleSummary}
          workspaces={workspaces}
          onRefreshWorkspaces={async () => {
            await Promise.all([loadWorkspaces(), loadMe()]);
          }}
          onOpenMemberCalendar={(member, memberEvents, redacted) => {
            setViewingCalendar({
              id: member.userId,
              name: member.name,
              subtitle: redacted ? `${member.positionLabel} • Ẩn chi tiết` : `${member.positionLabel} • Chi tiết`,
              redacted,
              events: memberEvents,
            });
            setActiveTab('schedule');
          }}
          onCreateSharedEvent={(wsId) => openCreateModal(false, wsId)}
        />
      ) : activeTab === 'reports' ? (
        <ReportsTab
          theme={theme}
          weekAnchor={weekAnchor}
          events={events}
          onShiftWeek={shiftWeek}
          onResetToday={resetToToday}
        />
      ) : (
        <RemindersTab
          theme={theme}
          themeMode={themeMode}
          user={user}
          roleSummary={roleSummary}
          events={events}
          settings={settings}
          reminderLogs={reminderLogs}
          onChangeSettings={setSettings}
          onSaveSettings={handleSaveSettings}
          onTestDdutBanner={handleTestDdutBanner}
          onToggleTheme={toggleTheme}
          onOpenWorkspaces={() => setActiveTab('groups')}
          onLogout={handleLogout}
        />
      )}

      {!keyboardVisible ? (
        <View style={[styles.tabBar, { backgroundColor: theme.card, borderTopColor: theme.border }]}>
          {[
            { key: 'schedule', icon: '📅', label: 'Lịch' },
            { key: 'chat', icon: '💬', label: 'Trợ lý' },
            { key: 'groups', icon: '👥', label: 'Nhóm' },
            { key: 'reports', icon: '📊', label: 'Thống kê' },
            { key: 'reminders', icon: '⚙️', label: 'Cài đặt' },
          ].map((t) => {
            const active = activeTab === t.key;
            return (
              <TouchableOpacity
                key={t.key}
                style={[styles.tabItem, active && { backgroundColor: theme.primarySoft }]}
                onPress={() => setActiveTab(t.key as TabKey)}
              >
                <Text style={{ fontSize: 15 }}>{t.icon}</Text>
                <Text
                  style={{
                    fontSize: 10.5,
                    marginTop: 2,
                    fontWeight: active ? '800' : '600',
                    color: active ? theme.primaryText : theme.textSubtle,
                  }}
                  numberOfLines={1}
                >
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      <EventEditorModal
        visible={modalOpen}
        theme={theme}
        keyboardHeight={keyboardHeight}
        editingEvent={editingEvent}
        initialDate={selectedDayDate}
        quickIn14Min={quickIn14Min}
        defaultWorkspaceId={defaultWorkspaceId}
        events={events}
        workspaces={workspaces}
        onClose={() => setModalOpen(false)}
        onSaved={(saved) => void handleEventSaved(saved)}
        onDeleted={(id) => {
          setEvents((prev) => prev.filter((x) => x.id !== id));
          setModalOpen(false);
        }}
      />

      <SmartImportModal
        visible={importModalOpen}
        theme={theme}
        themeMode={themeMode}
        weekAnchor={weekAnchor}
        onClose={() => setImportModalOpen(false)}
        onImported={async (res) => {
          setImportModalOpen(false);
          setActiveTab('schedule');
          if (res.events && res.events.length > 0) {
            const firstDate = new Date(res.events[0].start);
            const targetMon = getMonday(firstDate);
            if (formatDateYMD(targetMon) !== formatDateYMD(weekAnchor)) {
              setWeekAnchor(targetMon);
              const d = firstDate.getDay();
              setSelectedDayIdx(d === 0 ? 6 : d - 1);
            }
          }
          await loadEvents();
          await loadReminderState();
          pushBanner({
            id: `ai-import-${Date.now()}`,
            title: `✨ AI đã tạo ${res.createdCount} lịch trình mới!`,
            body:
              res.skippedDuplicates > 0
                ? `Đã lưu lên Neon PostgreSQL (bỏ qua ${res.skippedDuplicates} lịch trùng lặp sẵn có).`
                : 'Toàn bộ lịch trình đã được tối ưu và lưu lên Neon PostgreSQL.',
            timeLabel: `${pad2(new Date().getHours())}:${pad2(new Date().getMinutes())}`,
          });
        }}
      />
    </View>
  );

  return (
    <SafeAreaView
      style={[
        styles.outerShell,
        { backgroundColor: isDesktopWeb ? theme.shellBg : theme.card },
        isDesktopWeb ? { alignItems: 'center', justifyContent: 'center' } : null,
      ]}
    >
      <StatusBar style={themeMode === 'dark' ? 'light' : 'dark'} />
      <View
        style={[
          styles.phoneFrame,
          { backgroundColor: theme.bg },
          isDesktopWeb ? [styles.desktopPhoneFrame, { borderColor: theme.border }] : null,
        ]}
      >
        <DdutNotificationBanner
          items={banners}
          onDismiss={(id) => setBanners((prev) => prev.filter((x) => x.id !== id))}
          onMarkDone={async (item) => {
            if (item.eventId) {
              try {
                const updated = await mobileApi.toggleComplete(item.eventId, true);
                setEvents((prev) => prev.map((e) => (e.id === item.eventId ? updated : e)));
              } catch {}
            }
            setBanners((prev) => prev.filter((x) => x.id !== item.id));
          }}
        />
        {content}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  outerShell: {
    flex: 1,
    paddingTop: Platform.OS === 'android' ? RNStatusBar.currentHeight || 32 : 0,
  },
  phoneFrame: { flex: 1, width: '100%', overflow: 'hidden' },
  desktopPhoneFrame: {
    maxWidth: 440,
    maxHeight: 900,
    borderRadius: 24,
    borderWidth: 1,
    shadowColor: '#0F172A',
    shadowOpacity: 0.16,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 10 },
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  appBody: { flex: 1 },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 6,
    paddingBottom: Platform.OS === 'android' ? 16 : 6,
    paddingHorizontal: 6,
    gap: 4,
  },
  tabItem: { flex: 1, alignItems: 'center', paddingVertical: 6, borderRadius: 10 },
});
