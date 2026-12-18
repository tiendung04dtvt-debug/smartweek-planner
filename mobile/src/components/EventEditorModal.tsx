import React, { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Platform,
  Alert,
  ActivityIndicator,
} from 'react-native';
import {
  mobileApi,
  type EventCategory,
  type MobileEvent,
  type RescheduleCandidate,
  type WorkspaceItem,
} from '../api';
import { CATEGORIES, type AppTheme } from '../theme';

interface Props {
  visible: boolean;
  theme: AppTheme;
  keyboardHeight: number;
  editingEvent: MobileEvent | null;
  initialDate: Date;
  quickIn14Min: boolean;
  defaultWorkspaceId?: string;
  events: MobileEvent[];
  workspaces: WorkspaceItem[];
  onClose: () => void;
  onSaved: (saved: MobileEvent) => void;
  onDeleted: (id: string) => void;
}

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toYMD(d: Date) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function toHM(d: Date) {
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

const QUICK_SLOTS = [
  { label: '08:00–10:00', start: '08:00', end: '10:00' },
  { label: '12:30–14:30', start: '12:30', end: '14:30' },
  { label: '14:00–16:00', start: '14:00', end: '16:00' },
  { label: '19:00–21:00', start: '19:00', end: '21:00' },
];

export function EventEditorModal({
  visible,
  theme,
  keyboardHeight,
  editingEvent,
  initialDate,
  quickIn14Min,
  defaultWorkspaceId,
  events,
  workspaces,
  onClose,
  onSaved,
  onDeleted,
}: Props) {
  const [title, setTitle] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<EventCategory>('study');
  const [priority, setPriority] = useState<number>(3);
  const [pomodoroCount, setPomodoroCount] = useState<number>(1);
  const [workspaceId, setWorkspaceId] = useState<string>('');
  const [dateStr, setDateStr] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('10:00');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const [aiCandidates, setAiCandidates] = useState<RescheduleCandidate[]>([]);
  const [loadingAi, setLoadingAi] = useState(false);

  const manageableWorkspaces = useMemo(
    () => workspaces.filter((w) => ['OWNER', 'ADMIN', 'MANAGER'].includes(w.myRole)),
    [workspaces]
  );

  useEffect(() => {
    if (!visible) return;
    setError('');
    setAiCandidates([]);
    if (editingEvent) {
      const s = new Date(editingEvent.start);
      const e = new Date(editingEvent.end);
      setTitle(editingEvent.title);
      setLocation(editingEvent.location || '');
      setDescription(editingEvent.description || '');
      setCategory(editingEvent.category);
      setPriority(editingEvent.priority || 3);
      setPomodoroCount(editingEvent.pomodoroCount ?? 1);
      setWorkspaceId(editingEvent.workspaceId || '');
      setDateStr(toYMD(s));
      setStartTime(toHM(s));
      setEndTime(toHM(e));
    } else if (quickIn14Min) {
      const start = new Date(Date.now() + 14 * 60_000);
      const end = new Date(start.getTime() + 90 * 60_000);
      setTitle('Công nghệ phần mềm');
      setLocation('P.206');
      setDescription('Mang laptop để demo đồ án');
      setCategory('study');
      setPriority(4);
      setPomodoroCount(3);
      setWorkspaceId('');
      setDateStr(toYMD(start));
      setStartTime(toHM(start));
      setEndTime(toHM(end));
    } else {
      setTitle('');
      setLocation('');
      setDescription('');
      setCategory('study');
      setPriority(3);
      setPomodoroCount(1);
      setWorkspaceId(defaultWorkspaceId || '');
      setDateStr(toYMD(initialDate));
      setStartTime('12:30');
      setEndTime('14:00');
    }
  }, [visible, editingEvent, initialDate, quickIn14Min, defaultWorkspaceId]);

  const timeRange = useMemo(() => {
    if (!dateStr || !startTime || !endTime) return { valid: false, startMs: 0, endMs: 0 };
    const startMs = new Date(`${dateStr}T${startTime}:00`).getTime();
    const endMs = new Date(`${dateStr}T${endTime}:00`).getTime();
    return {
      valid: !isNaN(startMs) && !isNaN(endMs) && endMs > startMs,
      startMs,
      endMs,
    };
  }, [dateStr, startTime, endTime]);

  const conflicts = useMemo(() => {
    if (!visible || !timeRange.valid) return [];
    return events.filter((ev) => {
      if (editingEvent && ev.id === editingEvent.id) return false;
      const s = new Date(ev.start).getTime();
      const e = new Date(ev.end).getTime();
      return Math.max(timeRange.startMs, s) < Math.min(timeRange.endMs, e);
    });
  }, [visible, timeRange, events, editingEvent]);

  // Local 3 free-slot fallback suggestions in same day
  const localSuggestions = useMemo(() => {
    if (conflicts.length === 0 || !timeRange.valid) return [];
    let durationMs = timeRange.endMs - timeRange.startMs;
    if (durationMs <= 0 || durationMs > 12 * 3600_000) durationMs = 60 * 60_000;

    const hours = ['08:00', '09:00', '10:00', '11:00', '13:00', '14:00', '15:00', '16:00', '17:00', '19:00', '20:00'];
    const found: Array<{ date: string; start: string; end: string }> = [];
    for (const h of hours) {
      if (h === startTime) continue;
      const candS = new Date(`${dateStr}T${h}:00`).getTime();
      const candE = candS + durationMs;
      const overlaps = events.some((ev) => {
        if (editingEvent && ev.id === editingEvent.id) return false;
        const es = new Date(ev.start).getTime();
        const ee = new Date(ev.end).getTime();
        return Math.max(candS, es) < Math.min(candE, ee);
      });
      if (!overlaps) {
        found.push({ date: dateStr, start: h, end: toHM(new Date(candE)) });
        if (found.length >= 3) break;
      }
    }
    return found;
  }, [conflicts.length, timeRange, startTime, dateStr, events, editingEvent]);

  const handleAiReschedule = async () => {
    if (!editingEvent) return;
    setLoadingAi(true);
    try {
      const base = new Date(`${dateStr}T00:00:00`);
      const from = base.toISOString();
      const to = new Date(base.getTime() + 4 * 86_400_000).toISOString();
      const res = await mobileApi.suggestReschedule(editingEvent.id, from, to, 3);
      setAiCandidates(res.candidates || []);
    } catch {
      setError('Không thể tải gợi ý thói quen AI lúc này.');
    } finally {
      setLoadingAi(false);
    }
  };

  const applySlot = (slot: { date: string; start: string; end: string }) => {
    setDateStr(slot.date);
    setStartTime(slot.start);
    setEndTime(slot.end);
    setError('');
  };

  const handleSave = async () => {
    if (!title.trim()) {
      setError('Vui lòng nhập tiêu đề sự kiện.');
      return;
    }
    if (!timeRange.valid) {
      setError('Giờ kết thúc phải diễn ra sau giờ bắt đầu (định dạng YYYY-MM-DD và HH:mm).');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const startIso = new Date(timeRange.startMs).toISOString();
      const endIso = new Date(timeRange.endMs).toISOString();
      let saved: MobileEvent;
      if (editingEvent) {
        saved = await mobileApi.updateEvent(editingEvent.id, {
          title: title.trim(),
          location: location.trim() || null,
          description: description.trim() || null,
          category,
          priority,
          pomodoroCount,
          workspaceId: workspaceId || null,
          start: startIso,
          end: endIso,
        });
      } else {
        saved = await mobileApi.createEvent({
          title: title.trim(),
          location: location.trim() || null,
          description: description.trim() || undefined,
          category,
          priority,
          pomodoroCount,
          workspaceId: workspaceId || null,
          start: startIso,
          end: endIso,
        });
      }
      onSaved(saved);
    } catch (err: any) {
      setError(err?.message || 'Không thể lưu lịch. Vui lòng thử lại.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleDone = async () => {
    if (!editingEvent) return;
    setSaving(true);
    try {
      const updated = await mobileApi.toggleComplete(editingEvent.id, !editingEvent.isCompleted);
      onSaved(updated);
    } catch (err: any) {
      setError(err?.message || 'Không thể cập nhật trạng thái.');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = () => {
    if (!editingEvent) return;
    const runDelete = async () => {
      setSaving(true);
      try {
        await mobileApi.deleteEvent(editingEvent.id);
        onDeleted(editingEvent.id);
      } catch (err: any) {
        setError(err?.message || 'Không thể xóa sự kiện.');
      } finally {
        setSaving(false);
      }
    };

    if (Platform.OS === 'web') {
      if (window.confirm(`Xóa sự kiện "${editingEvent.title}"?`)) void runDelete();
    } else {
      Alert.alert('Xác nhận xóa', `Bạn có chắc muốn xóa "${editingEvent.title}"?`, [
        { text: 'Hủy', style: 'cancel' },
        { text: 'Xóa', style: 'destructive', onPress: () => void runDelete() },
      ]);
    }
  };

  const setRelativeDay = (offsetDays: number) => {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    setDateStr(toYMD(d));
  };

  return (
    <Modal
      visible={visible}
      animationType={Platform.OS === 'web' ? 'none' : 'slide'}
      transparent
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.backdrop,
          keyboardHeight > 0 ? { paddingBottom: Math.max(keyboardHeight - 16, 12) } : null,
        ]}
      >
        <View style={[styles.card, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {/* Header */}
          <View style={styles.headerRow}>
            <Text style={[styles.modalTitle, { color: theme.text }]}>
              {editingEvent ? 'Chỉnh sửa lịch' : 'Thêm sự kiện mới'}
            </Text>
            {editingEvent ? (
              <TouchableOpacity
                onPress={() => void handleToggleDone()}
                style={[
                  styles.doneToggle,
                  {
                    backgroundColor: editingEvent.isCompleted ? theme.successSoft : theme.cardAlt,
                    borderColor: theme.border,
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: '700',
                    color: editingEvent.isCompleted ? theme.success : theme.textMuted,
                  }}
                >
                  {editingEvent.isCompleted ? '✓ Đã xong' : 'Đánh dấu xong'}
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>

          <ScrollView
            style={{ flexShrink: 1 }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingBottom: 10 }}
          >
            {/* Workspace selector */}
            {manageableWorkspaces.length > 0 ? (
              <View style={styles.fieldGroup}>
                <Text style={[styles.label, { color: theme.textSubtle }]}>Không gian làm việc (Workspace)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => setWorkspaceId('')}
                    style={[
                      styles.chip,
                      { borderColor: theme.border, backgroundColor: theme.cardAlt },
                      workspaceId === '' && { backgroundColor: theme.primary, borderColor: theme.primary },
                    ]}
                  >
                    <Text style={[styles.chipText, { color: workspaceId === '' ? '#fff' : theme.textMuted }]}>
                      Cá nhân (riêng tư)
                    </Text>
                  </TouchableOpacity>
                  {manageableWorkspaces.map((w) => {
                    const active = workspaceId === w.id;
                    return (
                      <TouchableOpacity
                        key={w.id}
                        onPress={() => setWorkspaceId(w.id)}
                        style={[
                          styles.chip,
                          { borderColor: theme.border, backgroundColor: theme.cardAlt },
                          active && { backgroundColor: theme.primary, borderColor: theme.primary },
                        ]}
                      >
                        <Text style={[styles.chipText, { color: active ? '#fff' : theme.textMuted }]}>
                          🏢 {w.name}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            ) : null}

            {/* Title */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: theme.textSubtle }]}>Tiêu đề sự kiện *</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                placeholder="VD: Công nghệ phần mềm, Họp nhóm Đồ án..."
                placeholderTextColor={theme.textSubtle}
                value={title}
                onChangeText={setTitle}
              />
            </View>

            {/* Location */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: theme.textSubtle }]}>📍 Phòng học / Địa điểm</Text>
              <TextInput
                style={[styles.input, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                placeholder="VD: P.206, Hội trường F, Online Zoom..."
                placeholderTextColor={theme.textSubtle}
                value={location}
                onChangeText={setLocation}
              />
            </View>

            {/* Category */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: theme.textSubtle }]}>Phân loại</Text>
              <View style={styles.rowWrap}>
                {CATEGORIES.map((c) => {
                  const selected = category === c.key;
                  return (
                    <TouchableOpacity
                      key={c.key}
                      onPress={() => setCategory(c.key)}
                      style={[
                        styles.chip,
                        { borderColor: theme.border, backgroundColor: theme.cardAlt },
                        selected && { backgroundColor: c.color, borderColor: c.color },
                      ]}
                    >
                      <Text style={[styles.chipText, { color: selected ? '#fff' : theme.text }]}>
                        {c.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>

            {/* Date & Time + Quick presets */}
            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={[styles.label, { color: theme.textSubtle }]}>Ngày & Giờ</Text>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  <TouchableOpacity
                    onPress={() => setRelativeDay(0)}
                    style={[styles.miniPill, { backgroundColor: theme.primarySoft }]}
                  >
                    <Text style={{ fontSize: 10, fontWeight: '700', color: theme.primaryText }}>Hôm nay</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => setRelativeDay(1)}
                    style={[styles.miniPill, { backgroundColor: theme.primarySoft }]}
                  >
                    <Text style={{ fontSize: 10, fontWeight: '700', color: theme.primaryText }}>Ngày mai</Text>
                  </TouchableOpacity>
                </View>
              </View>

              <View style={{ flexDirection: 'row', gap: 6 }}>
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1.45, minWidth: 0, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text },
                  ]}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={theme.textSubtle}
                  value={dateStr}
                  onChangeText={setDateStr}
                />
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1, minWidth: 0, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text },
                  ]}
                  placeholder="HH:mm"
                  placeholderTextColor={theme.textSubtle}
                  value={startTime}
                  onChangeText={setStartTime}
                />
                <TextInput
                  style={[
                    styles.input,
                    { flex: 1, minWidth: 0, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text },
                  ]}
                  placeholder="HH:mm"
                  placeholderTextColor={theme.textSubtle}
                  value={endTime}
                  onChangeText={setEndTime}
                />
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6, marginTop: 6 }}>
                {QUICK_SLOTS.map((slot) => (
                  <TouchableOpacity
                    key={slot.label}
                    onPress={() => {
                      setStartTime(slot.start);
                      setEndTime(slot.end);
                    }}
                    style={[styles.miniPill, { backgroundColor: theme.cardAlt, borderWidth: 1, borderColor: theme.border }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '600', color: theme.textMuted }}>{slot.label}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </View>

            {/* Conflict Warning + Smart Reschedule 1-tap */}
            {conflicts.length > 0 ? (
              <View
                style={[
                  styles.conflictBox,
                  { backgroundColor: theme.warningSoft, borderColor: theme.warningBorder },
                ]}
              >
                <Text style={{ fontSize: 12, fontWeight: '700', color: theme.warningText }}>
                  ⚠️ Trùng với {conflicts.length} sự kiện:
                </Text>
                {conflicts.map((ce) => (
                  <Text key={ce.id} style={{ fontSize: 11, color: theme.warningText, marginTop: 2 }}>
                    • {ce.title} ({toHM(new Date(ce.start))} – {toHM(new Date(ce.end))})
                  </Text>
                ))}

                <View style={styles.rescheduleHeader}>
                  <Text style={{ fontSize: 11, fontWeight: '700', color: theme.warningText }}>
                    💡 Gợi ý đổi giờ trống (1 chạm):
                  </Text>
                  {editingEvent ? (
                    <TouchableOpacity onPress={() => void handleAiReschedule()} disabled={loadingAi}>
                      {loadingAi ? (
                        <ActivityIndicator size="small" color={theme.primary} />
                      ) : (
                        <Text style={{ fontSize: 11, fontWeight: '700', color: theme.primaryText }}>
                          ✨ Phân tích thói quen AI
                        </Text>
                      )}
                    </TouchableOpacity>
                  ) : null}
                </View>

                <View style={styles.rowWrap}>
                  {aiCandidates.length > 0
                    ? aiCandidates.map((cand, idx) => {
                        const s = new Date(cand.start);
                        const e = new Date(cand.end);
                        return (
                          <TouchableOpacity
                            key={idx}
                            onPress={() =>
                              applySlot({ date: toYMD(s), start: toHM(s), end: toHM(e) })
                            }
                            style={[styles.slotChip, { backgroundColor: theme.primary }]}
                          >
                            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>
                              ✨ {toHM(s)}–{toHM(e)} ({pad2(s.getDate())}/{pad2(s.getMonth() + 1)})
                            </Text>
                          </TouchableOpacity>
                        );
                      })
                    : localSuggestions.map((slot, idx) => (
                        <TouchableOpacity
                          key={idx}
                          onPress={() => applySlot(slot)}
                          style={[
                            styles.slotChip,
                            { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.warningBorder },
                          ]}
                        >
                          <Text style={{ color: theme.warningText, fontSize: 11, fontWeight: '700' }}>
                            Đổi {slot.start}–{slot.end}
                          </Text>
                        </TouchableOpacity>
                      ))}
                </View>

                {aiCandidates[0]?.reasons?.length ? (
                  <Text style={{ fontSize: 11, fontStyle: 'italic', color: theme.warningText, marginTop: 6 }}>
                    {aiCandidates[0].reasons[aiCandidates[0].reasons.length - 1]}
                  </Text>
                ) : null}
              </View>
            ) : editingEvent ? (
              <View
                style={[
                  styles.conflictBox,
                  { backgroundColor: theme.primarySoft, borderColor: theme.primary },
                ]}
              >
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primaryText }}>
                    ✨ Gợi ý đổi giờ tối ưu (Smart Reschedule)
                  </Text>
                  <TouchableOpacity onPress={() => void handleAiReschedule()} disabled={loadingAi}>
                    {loadingAi ? (
                      <ActivityIndicator size="small" color={theme.primary} />
                    ) : (
                      <Text style={{ fontSize: 11, fontWeight: '800', color: theme.primaryText }}>
                        Phân tích thói quen AI
                      </Text>
                    )}
                  </TouchableOpacity>
                </View>
                {aiCandidates.length > 0 ? (
                  <View style={{ marginTop: 8, gap: 6 }}>
                    <View style={styles.rowWrap}>
                      {aiCandidates.map((cand, idx) => {
                        const s = new Date(cand.start);
                        const e = new Date(cand.end);
                        return (
                          <TouchableOpacity
                            key={idx}
                            onPress={() => applySlot({ date: toYMD(s), start: toHM(s), end: toHM(e) })}
                            style={[styles.slotChip, { backgroundColor: theme.primary }]}
                          >
                            <Text style={{ color: '#fff', fontSize: 11, fontWeight: '700' }}>
                              ✨ {toHM(s)}–{toHM(e)} ({pad2(s.getDate())}/{pad2(s.getMonth() + 1)})
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    {aiCandidates[0]?.reasons?.length ? (
                      <Text style={{ fontSize: 11, fontStyle: 'italic', color: theme.textMuted }}>
                        {aiCandidates[0].reasons[aiCandidates[0].reasons.length - 1]}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Priority & Pomodoro */}
            <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }}>
              <View style={{ flex: 1.2 }}>
                <Text style={[styles.label, { color: theme.textSubtle }]}>Độ ưu tiên (1–5)</Text>
                <View style={{ flexDirection: 'row', gap: 4 }}>
                  {[1, 2, 3, 4, 5].map((lvl) => {
                    const active = priority === lvl;
                    return (
                      <TouchableOpacity
                        key={lvl}
                        onPress={() => setPriority(lvl)}
                        style={[
                          styles.priorityBtn,
                          { borderColor: theme.border, backgroundColor: theme.cardAlt },
                          active && { backgroundColor: theme.primary, borderColor: theme.primary },
                        ]}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: active ? '#fff' : theme.text }}>
                          {lvl}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={{ flex: 1 }}>
                <Text style={[styles.label, { color: theme.textSubtle }]}>Pomodoro (x25p)</Text>
                <View style={styles.stepper}>
                  <TouchableOpacity
                    onPress={() => setPomodoroCount((p) => Math.max(0, p - 1))}
                    style={[styles.stepBtn, { borderColor: theme.border, backgroundColor: theme.cardAlt }]}
                  >
                    <Text style={{ fontSize: 16, fontWeight: '700', color: theme.text }}>−</Text>
                  </TouchableOpacity>
                  <Text style={{ fontSize: 14, fontWeight: '700', color: theme.text, minWidth: 26, textAlign: 'center' }}>
                    🍅 {pomodoroCount}
                  </Text>
                  <TouchableOpacity
                    onPress={() => setPomodoroCount((p) => Math.min(12, p + 1))}
                    style={[styles.stepBtn, { borderColor: theme.border, backgroundColor: theme.cardAlt }]}
                  >
                    <Text style={{ fontSize: 16, fontWeight: '700', color: theme.text }}>+</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {/* Description */}
            <View style={styles.fieldGroup}>
              <Text style={[styles.label, { color: theme.textSubtle }]}>Ghi chú chi tiết</Text>
              <TextInput
                style={[
                  styles.input,
                  {
                    minHeight: 60,
                    textAlignVertical: 'top',
                    backgroundColor: theme.inputBg,
                    borderColor: theme.border,
                    color: theme.text,
                  },
                ]}
                placeholder="Nội dung cần chuẩn bị, tài liệu liên quan..."
                placeholderTextColor={theme.textSubtle}
                multiline
                value={description}
                onChangeText={setDescription}
              />
            </View>

            {error ? <Text style={{ color: theme.danger, fontSize: 12, marginBottom: 6 }}>⚠️ {error}</Text> : null}
          </ScrollView>

          {/* Footer actions */}
          <View style={[styles.footerRow, { borderTopColor: theme.border }]}>
            {editingEvent ? (
              <TouchableOpacity
                onPress={confirmDelete}
                disabled={saving}
                style={[styles.deleteBtn, { backgroundColor: theme.dangerSoft }]}
              >
                <Text style={{ color: theme.danger, fontWeight: '700', fontSize: 13 }}>Xóa</Text>
              </TouchableOpacity>
            ) : null}
            <TouchableOpacity
              onPress={onClose}
              style={[styles.cancelBtn, { borderColor: theme.border, backgroundColor: theme.cardAlt }]}
            >
              <Text style={{ color: theme.text, fontWeight: '600', fontSize: 13 }}>Hủy</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => void handleSave()}
              disabled={saving || !timeRange.valid}
              style={[
                styles.saveBtn,
                { backgroundColor: theme.primary },
                (saving || !timeRange.valid) && { opacity: 0.5 },
              ]}
            >
              <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>
                {saving ? 'Đang lưu...' : editingEvent ? 'Lưu thay đổi' : 'Thêm vào lịch'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(2, 6, 23, 0.62)',
    justifyContent: 'center',
    padding: 14,
  },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    padding: 15,
    maxHeight: '86%',
    maxWidth: 430,
    width: '100%',
    alignSelf: 'center',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  modalTitle: { fontSize: 17, fontWeight: '800' },
  doneToggle: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, borderWidth: 1 },
  fieldGroup: { marginBottom: 10 },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 },
  label: { fontSize: 11, fontWeight: '600', marginBottom: 4 },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    fontSize: 14,
  },
  rowWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 9, borderWidth: 1 },
  chipText: { fontSize: 12, fontWeight: '600' },
  miniPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  conflictBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    marginBottom: 10,
  },
  rescheduleHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 6,
  },
  slotChip: { paddingHorizontal: 9, paddingVertical: 6, borderRadius: 8 },
  priorityBtn: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
  },
  stepper: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerRow: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
  },
  deleteBtn: { paddingHorizontal: 14, paddingVertical: 11, borderRadius: 10, justifyContent: 'center' },
  cancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
  },
  saveBtn: {
    flex: 1.4,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
});
