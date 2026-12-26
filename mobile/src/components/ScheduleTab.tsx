import React from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import type { MobileEvent } from '../api';
import { exportEventsToCsv, exportEventsToIcs } from '../ics';
import { CATEGORIES, getCategoryColor, type AppTheme, type ThemeMode } from '../theme';
import { DAY_LABELS, formatDateYMD, formatHHMM, pad2 } from '../utils/date';

interface ViewingCalendar {
  id: string;
  name: string;
  subtitle: string;
  redacted?: boolean;
  events: MobileEvent[];
}

interface Props {
  theme: AppTheme;
  themeMode: ThemeMode;
  weekDays: Date[];
  selectedDayIdx: number;
  scheduleView: 'day' | 'week';
  activeEvents: MobileEvent[];
  dayEvents: MobileEvent[];
  loadingEvents: boolean;
  isReadOnly: boolean;
  viewingCalendar: ViewingCalendar | null;
  workspaceMap: Record<string, string>;
  minutesBefore: number;
  onShiftWeek: (deltaDays: number) => void;
  onResetToday: () => void;
  onChangeScheduleView: (view: 'day' | 'week') => void;
  onSelectDayIdx: (idx: number) => void;
  onExitSharedCalendar: () => void;
  onEventTap: (ev: MobileEvent) => void;
  onToggleComplete: (ev: MobileEvent) => void;
  onOpenCreate: () => void;
  onOpenSmartImport: () => void;
}

export function ScheduleTab({
  theme,
  themeMode,
  weekDays,
  selectedDayIdx,
  scheduleView,
  activeEvents,
  dayEvents,
  loadingEvents,
  isReadOnly,
  viewingCalendar,
  workspaceMap,
  minutesBefore,
  onShiftWeek,
  onResetToday,
  onChangeScheduleView,
  onSelectDayIdx,
  onExitSharedCalendar,
  onEventTap,
  onToggleComplete,
  onOpenCreate,
  onOpenSmartImport,
}: Props) {
  const renderEventCard = (ev: MobileEvent) => {
    const cat = CATEGORIES.find((c) => c.key === ev.category) || CATEGORIES[0];
    const catColor = getCategoryColor(ev.category, themeMode);
    const wsName = ev.workspaceId ? workspaceMap[ev.workspaceId] : null;
    return (
      <TouchableOpacity
        key={ev.id}
        style={[
          styles.eventCard,
          { backgroundColor: theme.card, borderColor: theme.border },
          ev.isCompleted && { opacity: 0.56 },
        ]}
        onPress={() => onEventTap(ev)}
        activeOpacity={0.85}
      >
        <View style={[styles.catBar, { backgroundColor: catColor }]} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={styles.eventCardTop}>
            <Text style={[styles.eventTime, { color: theme.textMuted }]}>
              {formatHHMM(ev.start)} – {formatHHMM(ev.end)}
            </Text>
            <Text style={{ fontSize: 11, fontWeight: '700', color: catColor }}>{cat.label}</Text>
          </View>
          <Text
            style={[
              styles.eventTitle,
              { color: theme.text },
              ev.isCompleted && { textDecorationLine: 'line-through' },
            ]}
          >
            {ev.title}
          </Text>
          {ev.location ? (
            <Text style={{ fontSize: 12, color: theme.primaryText, marginTop: 2, fontWeight: '600' }}>
              📍 {ev.location}
            </Text>
          ) : null}
          {wsName ? (
            <Text style={{ fontSize: 11, color: theme.textSubtle, marginTop: 2 }}>🏢 Workspace: {wsName}</Text>
          ) : null}
          {ev.description ? (
            <Text style={{ fontSize: 11, color: theme.textSubtle, marginTop: 2 }} numberOfLines={1}>
              📝 {ev.description}
            </Text>
          ) : null}
        </View>
        {!isReadOnly ? (
          <TouchableOpacity
            onPress={() => onToggleComplete(ev)}
            style={[
              styles.checkCircle,
              { borderColor: theme.border },
              ev.isCompleted && { backgroundColor: theme.success, borderColor: theme.success },
            ]}
          >
            <Text style={{ color: ev.isCompleted ? '#fff' : theme.textSubtle, fontSize: 12, fontWeight: '700' }}>
              ✓
            </Text>
          </TouchableOpacity>
        ) : (
          <Text style={{ fontSize: 12 }}>🔒</Text>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      {viewingCalendar ? (
        <View
          style={[
            styles.familyBanner,
            { backgroundColor: theme.primarySoft, borderBottomColor: theme.primary },
          ]}
        >
          <Text style={{ flex: 1, fontSize: 12, fontWeight: '700', color: theme.primaryText }} numberOfLines={1}>
            {viewingCalendar.redacted ? '🔒' : '👁️'} Lịch của {viewingCalendar.name} ({viewingCalendar.subtitle})
          </Text>
          <TouchableOpacity
            onPress={onExitSharedCalendar}
            style={[styles.backMyCalBtn, { backgroundColor: theme.card, borderColor: theme.primary }]}
          >
            <Text style={{ fontSize: 11, fontWeight: '700', color: theme.primaryText }}>Quay lại ✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      <View style={styles.weekNav}>
        <View style={{ flexDirection: 'row', gap: 5 }}>
          <TouchableOpacity
            onPress={() => onShiftWeek(-7)}
            style={[styles.navPill, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: theme.text }}>‹</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={onResetToday}
            style={[styles.navPill, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <Text style={{ fontSize: 12, fontWeight: '700', color: theme.primaryText }}>Hôm nay</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onShiftWeek(7)}
            style={[styles.navPill, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: theme.text }}>›</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.viewSwitch, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}>
          <TouchableOpacity
            onPress={() => onChangeScheduleView('day')}
            style={[styles.viewOpt, scheduleView === 'day' && { backgroundColor: theme.primary }]}
          >
            <Text style={{ fontSize: 11, fontWeight: '700', color: scheduleView === 'day' ? '#fff' : theme.textMuted }}>
              Ngày
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => onChangeScheduleView('week')}
            style={[styles.viewOpt, scheduleView === 'week' && { backgroundColor: theme.primary }]}
          >
            <Text style={{ fontSize: 11, fontWeight: '700', color: scheduleView === 'week' ? '#fff' : theme.textMuted }}>
              Cả tuần
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {scheduleView === 'day' ? (
        <View style={styles.dayStrip}>
          {weekDays.map((d, idx) => {
            const active = idx === selectedDayIdx;
            const ymd = formatDateYMD(d);
            const count = activeEvents.filter((e) => formatDateYMD(new Date(e.start)) === ymd).length;
            return (
              <TouchableOpacity
                key={idx}
                onPress={() => onSelectDayIdx(idx)}
                style={[
                  styles.dayItem,
                  { backgroundColor: theme.card, borderColor: theme.border },
                  active && { backgroundColor: theme.primary, borderColor: theme.primary },
                ]}
              >
                <Text style={{ fontSize: 11, fontWeight: '600', color: active ? '#DBEAFE' : theme.textSubtle }}>
                  {DAY_LABELS[idx]}
                </Text>
                <Text style={{ fontSize: 14, fontWeight: '700', color: active ? '#fff' : theme.text, marginTop: 2 }}>
                  {d.getDate()}
                </Text>
                {count > 0 ? (
                  <View style={[styles.dot, { backgroundColor: active ? '#fff' : theme.primary }]} />
                ) : (
                  <View style={{ height: 5 }} />
                )}
              </TouchableOpacity>
            );
          })}
        </View>
      ) : null}

      <View style={styles.quickBar}>
        {!isReadOnly ? (
          <TouchableOpacity
            style={[
              styles.icsBtn,
              {
                flex: 1.35,
                alignItems: 'center',
                backgroundColor: theme.primarySoft,
                borderColor: theme.primary,
              },
            ]}
            onPress={onOpenSmartImport}
          >
            <Text style={{ color: theme.primaryText, fontSize: 11.5, fontWeight: '800' }}>
              ✨ Nhập lịch AI
            </Text>
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[styles.icsBtn, { flex: 1, alignItems: 'center', backgroundColor: theme.card, borderColor: theme.border }]}
          onPress={() => void exportEventsToIcs(activeEvents)}
        >
          <Text style={{ color: theme.textMuted, fontSize: 11.5, fontWeight: '700' }}>📤 Xuất .ics</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.icsBtn, { flex: 0.9, alignItems: 'center', backgroundColor: theme.card, borderColor: theme.border }]}
          onPress={() => void exportEventsToCsv(activeEvents)}
        >
          <Text style={{ color: theme.textMuted, fontSize: 11.5, fontWeight: '700' }}>📊 Excel</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.eventList}>
        {loadingEvents ? (
          <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} />
        ) : scheduleView === 'day' ? (
          dayEvents.length === 0 ? (
            <View style={[styles.emptyBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={{ fontSize: 15, fontWeight: '700', color: theme.text }}>Ngày này chưa có lịch trình</Text>
              <Text style={{ fontSize: 12, color: theme.textSubtle, textAlign: 'center', marginTop: 6, lineHeight: 18 }}>
                {isReadOnly
                  ? `${viewingCalendar?.name} không có lịch trong ngày này.`
                  : `Bấm "+ Thêm lịch" bên dưới hoặc nhắn AI Copilot để tạo lịch (nhắc trước ${minutesBefore}p).`}
              </Text>
            </View>
          ) : (
            dayEvents.map(renderEventCard)
          )
        ) : (
          weekDays.map((d, idx) => {
            const ymd = formatDateYMD(d);
            const list = activeEvents
              .filter((e) => formatDateYMD(new Date(e.start)) === ymd)
              .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
            return (
              <View key={ymd} style={{ gap: 6 }}>
                <Text style={{ fontSize: 12, fontWeight: '800', color: theme.primaryText, marginTop: 4 }}>
                  📅 {DAY_LABELS[idx]} • {pad2(d.getDate())}/{pad2(d.getMonth() + 1)} ({list.length})
                </Text>
                {list.length === 0 ? (
                  <Text style={{ fontSize: 11, color: theme.textSubtle, marginLeft: 4 }}>Trống lịch</Text>
                ) : (
                  list.map(renderEventCard)
                )}
              </View>
            );
          })
        )}
      </ScrollView>

      {!isReadOnly ? (
        <TouchableOpacity style={[styles.fab, { backgroundColor: theme.primary }]} onPress={onOpenCreate}>
          <Text style={styles.fabText}>+ Thêm lịch</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  familyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderBottomWidth: 1,
  },
  backMyCalBtn: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 },
  weekNav: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 5,
  },
  navPill: { borderWidth: 1, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8 },
  viewSwitch: { flexDirection: 'row', borderWidth: 1, borderRadius: 9, padding: 2 },
  viewOpt: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 7 },
  dayStrip: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 12, paddingVertical: 5, gap: 4 },
  dayItem: { flex: 1, alignItems: 'center', paddingVertical: 7, borderRadius: 11, borderWidth: 1 },
  dot: { width: 5, height: 5, borderRadius: 999, marginTop: 3 },
  quickBar: { flexDirection: 'row', paddingHorizontal: 12, paddingTop: 4, gap: 6 },
  icsBtn: { borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, justifyContent: 'center' },
  eventList: { padding: 12, paddingBottom: 98, gap: 9 },
  emptyBox: { borderRadius: 14, padding: 20, borderWidth: 1, alignItems: 'center', marginTop: 8 },
  eventCard: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, padding: 12, borderWidth: 1, gap: 10 },
  catBar: { width: 4, alignSelf: 'stretch', borderRadius: 4 },
  eventCardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  eventTime: { fontSize: 12, fontWeight: '700' },
  eventTitle: { fontSize: 14.5, fontWeight: '700', marginTop: 2 },
  checkCircle: {
    width: 26,
    height: 26,
    borderRadius: 999,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fab: {
    position: 'absolute',
    right: 14,
    bottom: 14,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 8,
    elevation: 6,
  },
  fabText: { color: '#FFFFFF', fontWeight: '700', fontSize: 13.5 },
});
