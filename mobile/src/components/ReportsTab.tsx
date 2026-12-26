import React, { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
} from 'react-native';
import { mobileApi, type MobileEvent, type WeekReportData } from '../api';
import { exportEventsToCsv, exportEventsToIcs } from '../ics';
import { CATEGORIES, type AppTheme } from '../theme';

interface Props {
  theme: AppTheme;
  weekAnchor: Date;
  events: MobileEvent[];
  onShiftWeek: (deltaDays: number) => void;
  onResetToday: () => void;
}

export function ReportsTab({ theme, weekAnchor, events, onShiftWeek, onResetToday }: Props) {
  const [report, setReport] = useState<WeekReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');

  const loadReport = useCallback(async () => {
    setLoading(true);
    setErr('');
    try {
      const data = await mobileApi.getWeekReport(weekAnchor.toISOString());
      setReport(data);
    } catch {
      setErr('Không tải được báo cáo tuần.');
    } finally {
      setLoading(false);
    }
  }, [weekAnchor]);

  useEffect(() => {
    void loadReport();
  }, [loadReport, events.length]);

  const totalMinutes = report
    ? Object.values(report.timeByCategory || {}).reduce((a, b) => a + b, 0)
    : 0;
  const totalHours = Math.round((totalMinutes / 60) * 10) / 10;

  return (
    <ScrollView contentContainerStyle={styles.body}>
      {/* Week switcher */}
      <View style={styles.weekBar}>
        <TouchableOpacity
          onPress={() => onShiftWeek(-7)}
          style={[styles.navBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: theme.text }}>‹ Tuần trước</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onResetToday}
          style={[styles.navBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
        >
          <Text style={{ fontSize: 12, fontWeight: '700', color: theme.primaryText }}>Tuần này</Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={() => onShiftWeek(7)}
          style={[styles.navBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
        >
          <Text style={{ fontSize: 12, fontWeight: '600', color: theme.text }}>Tuần sau ›</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={{ paddingVertical: 40, alignItems: 'center' }}>
          <ActivityIndicator size="large" color={theme.primary} />
          <Text style={{ fontSize: 12, color: theme.textSubtle, marginTop: 8 }}>
            Đang tổng hợp dữ liệu & phân tích từ AI...
          </Text>
        </View>
      ) : err ? (
        <Text style={{ color: theme.danger, fontSize: 13 }}>{err}</Text>
      ) : report ? (
        <>
          {/* 3 KPI Cards */}
          <View style={styles.kpiGrid}>
            <View style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.kpiLabel, { color: theme.textSubtle }]}>Hoàn thành</Text>
              <Text style={[styles.kpiVal, { color: theme.success }]}>{report.completionRate}%</Text>
              <Text style={[styles.kpiSub, { color: theme.textSubtle }]}>
                {report.completedEvents}/{report.totalEvents} lịch
              </Text>
            </View>

            <View style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.kpiLabel, { color: theme.textSubtle }]}>Pomodoro</Text>
              <Text style={[styles.kpiVal, { color: theme.warning }]}>🍅 {report.pomodoroTotal}</Text>
              <Text style={[styles.kpiSub, { color: theme.textSubtle }]}>
                ~{Math.round((report.pomodoroTotal * 25) / 60)}h tập trung
              </Text>
            </View>

            <View style={[styles.kpiCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <Text style={[styles.kpiLabel, { color: theme.textSubtle }]}>Tổng giờ</Text>
              <Text style={[styles.kpiVal, { color: theme.primaryText }]}>{totalHours}h</Text>
              <Text style={[styles.kpiSub, { color: theme.textSubtle }]}>Trong tuần</Text>
            </View>
          </View>

          {/* AI Narrative Card */}
          <View
            style={[
              styles.card,
              { backgroundColor: theme.primarySoft, borderColor: theme.primary },
            ]}
          >
            <Text style={{ fontSize: 12, fontWeight: '800', color: theme.primaryText }}>
              ✨ Nhận xét từ SmartWeek AI
            </Text>
            <Text style={{ fontSize: 13, color: theme.text, lineHeight: 20, fontStyle: 'italic' }}>
              "{report.aiSummary}"
            </Text>
          </View>

          {/* Category Time Distribution Chart */}
          <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={[styles.sectionTitle, { color: theme.text }]}>
              Phân bổ thời lượng theo danh mục
            </Text>

            {totalMinutes > 0 ? (
              <>
                {/* Stacked horizontal bar */}
                <View style={[styles.stackedBar, { backgroundColor: theme.cardAlt }]}>
                  {CATEGORIES.map((cat) => {
                    const mins = report.timeByCategory[cat.key] || 0;
                    if (mins <= 0) return null;
                    return (
                      <View
                        key={cat.key}
                        style={{ flex: mins, backgroundColor: cat.color, height: '100%' }}
                      />
                    );
                  })}
                </View>

                {/* Detailed rows */}
                <View style={{ gap: 8, marginTop: 6 }}>
                  {CATEGORIES.map((cat) => {
                    const mins = report.timeByCategory[cat.key] || 0;
                    const hrs = Math.round((mins / 60) * 10) / 10;
                    const pct = totalMinutes > 0 ? Math.round((mins / totalMinutes) * 100) : 0;
                    return (
                      <View key={cat.key} style={{ gap: 4 }}>
                        <View style={styles.catRow}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <View style={[styles.dot, { backgroundColor: cat.color }]} />
                            <Text style={{ fontSize: 13, fontWeight: '600', color: theme.text }}>
                              {cat.label}
                            </Text>
                          </View>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: theme.textMuted }}>
                            {hrs}h ({pct}%)
                          </Text>
                        </View>
                        <View style={[styles.miniTrack, { backgroundColor: theme.cardAlt }]}>
                          <View
                            style={{
                              width: `${pct}%`,
                              height: '100%',
                              backgroundColor: cat.color,
                              borderRadius: 999,
                            }}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              </>
            ) : (
              <Text style={{ fontSize: 12, color: theme.textSubtle }}>
                Chưa có dữ liệu thời gian cho tuần này.
              </Text>
            )}
          </View>

          {/* Export ICS + CSV Cards */}
          <TouchableOpacity
            onPress={() => void exportEventsToIcs(events)}
            style={[styles.exportBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: theme.primaryText }}>
              📤 Xuất lịch tuần này sang file .ics (Apple / Google Calendar)
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => void exportEventsToCsv(events)}
            style={[styles.exportBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
          >
            <Text style={{ fontSize: 13, fontWeight: '700', color: theme.text }}>
              📊 Xuất lịch tuần này sang bảng Excel (.csv tiếng Việt)
            </Text>
          </TouchableOpacity>
        </>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: { padding: 12, gap: 12, paddingBottom: 32 },
  weekBar: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  navBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  kpiGrid: { flexDirection: 'row', gap: 8 },
  kpiCard: { flex: 1, borderRadius: 14, borderWidth: 1, padding: 12 },
  kpiLabel: { fontSize: 11, fontWeight: '600' },
  kpiVal: { fontSize: 20, fontWeight: '800', marginTop: 4 },
  kpiSub: { fontSize: 10, marginTop: 2 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  sectionTitle: { fontSize: 14, fontWeight: '800' },
  stackedBar: {
    height: 12,
    borderRadius: 999,
    overflow: 'hidden',
    flexDirection: 'row',
  },
  catRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  dot: { width: 10, height: 10, borderRadius: 999 },
  miniTrack: { height: 6, borderRadius: 999, overflow: 'hidden' },
  exportBtn: {
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
});
