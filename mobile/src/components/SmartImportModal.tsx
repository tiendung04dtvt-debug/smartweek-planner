import React, { useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  mobileApi,
  type AnalyzedImportEvent,
  type EventCategory,
  type ImportMode,
  type MobileEvent,
  type NeedsClarificationItem,
  type SmartImportAnalysis,
} from '../api';
import { CATEGORIES, getCategoryColor, type AppTheme, type ThemeMode } from '../theme';
import { formatDateYMD, formatHHMM } from '../utils/date';

interface Props {
  visible: boolean;
  theme: AppTheme;
  themeMode: ThemeMode;
  weekAnchor: Date;
  onClose: () => void;
  onImported: (result: { createdCount: number; skippedDuplicates: number; events: MobileEvent[] }) => void;
}

interface EditableDraft extends AnalyzedImportEvent {
  selected: boolean;
  useSuggested: boolean;
  editedTitle: string;
  editedLocation: string;
  editedDate: string;
  editedStartHM: string;
  editedEndHM: string;
  editing: boolean;
}

const DEMO_PRESETS: Array<{ label: string; mode: ImportMode; text: string; instruction: string }> = [
  {
    label: '📚 Mẫu TKB đại học',
    mode: 'smart_resolve',
    text: `THỜI KHÓA BIỂU TUẦN NÀY:
- Thứ 2: Tiết 1-3 Công nghệ phần mềm (Phòng A204), Tiết 7-9 Thực hành Mạng máy tính (Lab B302)
- Thứ 3: Tiết 2-4 Cơ sở dữ liệu nâng cao (Phòng C105)
- Thứ 4: 14:00-16:00 Họp nhóm Đồ án SmartWeek (Thư viện Tầng 3)
- Thứ 5: Tiết 1-3 Trí tuệ nhân tạo (Phòng A301), 19:30-21:00 Tự học IELTS Speaking
- Thứ 6: 09:00-11:00 Bảo vệ giữa kỳ CNPM (Hội trường B1) — RẤT QUAN TRỌNG`,
    instruction: 'Nếu có môn trùng lịch hiện tại thì tự đề xuất giờ trống tối ưu, tránh giờ trưa 12:00-13:30.',
  },
  {
    label: '🎯 Mẫu AI tự xếp mục tiêu',
    mode: 'auto_plan',
    text: `MỤC TIÊU TUẦN NÀY (CHƯA CÓ GIỜ — NHỜ AI TỰ XẾP):
1. Ôn thi Công nghệ phần mềm (cần 2 buổi, mỗi buổi 2 tiếng)
2. Hoàn thiện slide & báo cáo bảo vệ đồ án (cần 1 buổi 2 tiếng trước Thứ 6)
3. Tập gym / chạy bộ nâng cao sức khỏe (2 buổi, mỗi buổi 1 tiếng buổi chiều)
4. Đọc tài liệu PostgreSQL & luyện vấn đáp (1 buổi 1.5 tiếng)
5. Thứ 6 lúc 15:00-16:30: Báo cáo tiến độ với giảng viên hướng dẫn (Phòng C202)`,
    instruction: 'Ưu tiên xếp các buổi học nặng vào khung giờ trống tốt nhất, chèn khoảng nghỉ giữa các buổi và tự thêm 1 buổi tổng duyệt trước giờ gặp giảng viên.',
  },
  {
    label: '🔥 Mẫu Lịch thi & Deadline',
    mode: 'auto_plan',
    text: `LỊCH THI & HẠN NỘP BÀI TUẦN NÀY:
- Thứ 4 08:00-10:00: Thi giữa kỳ Cơ sở dữ liệu (Phòng B205)
- Thứ 5 23:00: Deadline nộp báo cáo đồ án CNPM trên Portal
- Thứ 6 13:30-15:30: Thi vấn đáp Trí tuệ nhân tạo (Phòng A102)`,
    instruction: 'Tự động xếp thêm các buổi ôn tập 1.5-2 tiếng trước từng môn thi vào khung giờ trống hợp lý!',
  },
];

const MODE_OPTIONS: Array<{ key: ImportMode; icon: string; title: string; desc: string }> = [
  {
    key: 'smart_resolve',
    icon: '🧠',
    title: 'Thông minh + Tránh trùng',
    desc: 'Đọc lịch & tự dời nếu trùng',
  },
  {
    key: 'auto_plan',
    icon: '🎯',
    title: 'AI Tự lập kế hoạch',
    desc: 'Tự xếp giờ trống + thêm buổi ôn',
  },
  {
    key: 'keep_original',
    icon: '📌',
    title: 'Giữ giờ gốc',
    desc: 'Chỉ cảnh báo, không tự dời',
  },
];

/**
 * Keeps crisp PNG screenshots lossless up to 2.4MB so tiny Vietnamese timetable/exam digits stay sharp;
 * only compresses oversized camera photos (> 2.2MB) to 2400px high-quality JPEG (0.92).
 */
async function compressImageIfNeeded(file: File): Promise<{ blob: Blob; name: string }> {
  if (!file.type.startsWith('image/') || typeof document === 'undefined') {
    return { blob: file, name: file.name };
  }
  if (file.type === 'image/png' && file.size <= 2.4 * 1024 * 1024) {
    return { blob: file, name: file.name };
  }
  if (file.size <= 2.2 * 1024 * 1024) {
    return { blob: file, name: file.name };
  }
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        const maxDim = 2400;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const scale = maxDim / Math.max(width, height);
          width = Math.round(width * scale);
          height = Math.round(height * scale);
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve({ blob: file, name: file.name });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (outBlob) => {
            URL.revokeObjectURL(url);
            if (outBlob && outBlob.size < file.size) {
              const baseName = file.name.replace(/\.[^.]+$/, '') || 'timetable';
              resolve({ blob: outBlob, name: `${baseName}.jpg` });
            } else {
              resolve({ blob: file, name: file.name });
            }
          },
          'image/jpeg',
          0.92
        );
      } catch {
        URL.revokeObjectURL(url);
        resolve({ blob: file, name: file.name });
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ blob: file, name: file.name });
    };
    img.src = url;
  });
}

function toEditableDraft(item: AnalyzedImportEvent): EditableDraft {
  const useSuggested = Boolean(item.useSuggestionByDefault && item.suggestedStart && item.suggestedEnd);
  const activeStart = useSuggested && item.suggestedStart ? item.suggestedStart : item.start;
  const activeEnd = useSuggested && item.suggestedEnd ? item.suggestedEnd : item.end;
  return {
    ...item,
    // Auto-untick duplicates AND already-passed events so user never accidentally imports expired exam tables
    selected: !item.isDuplicate && !item.isPast,
    useSuggested,
    editedTitle: item.title,
    editedLocation: item.location || '',
    editedDate: formatDateYMD(new Date(activeStart)),
    editedStartHM: formatHHMM(activeStart),
    editedEndHM: formatHHMM(activeEnd),
    editing: false,
  };
}

export function SmartImportModal({
  visible,
  theme,
  themeMode,
  weekAnchor,
  onClose,
  onImported,
}: Props) {
  const [step, setStep] = useState<'input' | 'review'>('input');
  const [mode, setMode] = useState<ImportMode>('smart_resolve');
  const [rawText, setRawText] = useState('');
  const [userInstruction, setUserInstruction] = useState('');
  const [pickedFile, setPickedFile] = useState<{ blob: Blob; name: string; sizeLabel: string } | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [error, setError] = useState('');

  const [analysis, setAnalysis] = useState<SmartImportAnalysis | null>(null);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const [clarifications, setClarifications] = useState<NeedsClarificationItem[]>([]);
  const [showOcr, setShowOcr] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const resetAll = () => {
    setStep('input');
    setError('');
    setAnalysis(null);
    setDrafts([]);
    setClarifications([]);
    setShowOcr(false);
  };

  const handleClose = () => {
    if (analyzing || committing) return;
    onClose();
  };

  const handleFileChange = async (e: any) => {
    const file: File | undefined = e?.target?.files?.[0];
    if (!file) return;
    setError('');
    if (file.size > 12 * 1024 * 1024) {
      setError('Tệp quá lớn (> 12MB). Hãy chọn ảnh hoặc tài liệu nhỏ hơn.');
      return;
    }
    const processed = await compressImageIfNeeded(file);
    if (processed.blob.size > 4 * 1024 * 1024) {
      setError('Tệp sau nén vẫn lớn hơn 4MB. Vui lòng chọn tệp gọn hơn hoặc dán văn bản lịch.');
      return;
    }
    const kb = Math.max(1, Math.round(processed.blob.size / 1024));
    const sizeLabel = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb} KB`;
    setPickedFile({ blob: processed.blob, name: processed.name, sizeLabel });
    if (e?.target) e.target.value = '';
  };

  const handleAnalyze = async () => {
    if (!pickedFile && !rawText.trim()) {
      setError('Hãy tải lên Ảnh TKB / Excel / PDF / .ics hoặc dán nội dung lịch (hoặc chọn 1 Mẫu thử bên dưới)!');
      return;
    }
    setAnalyzing(true);
    setError('');
    try {
      const res = await mobileApi.analyzeImportSchedule({
        file: pickedFile ? { blob: pickedFile.blob, name: pickedFile.name } : null,
        rawText: rawText.trim(),
        userInstruction: userInstruction.trim(),
        mode,
        targetWeekStart: weekAnchor.toISOString(),
      });
      const missingList = Array.isArray(res.needsClarification) ? res.needsClarification : [];
      if ((!res.items || res.items.length === 0) && missingList.length === 0) {
        setError('AI không tìm thấy môn học hay sự kiện nào trong tệp này. Hãy dùng ảnh rõ nét hơn hoặc dán nội dung trực tiếp.');
        return;
      }
      setAnalysis(res);
      setDrafts((res.items || []).map(toEditableDraft));
      setClarifications(missingList);
      setShowOcr(false);
      setStep('review');
    } catch (err: any) {
      setError(err?.message || 'Không thể phân tích lịch lúc này. Vui lòng kiểm tra kết nối mạng và thử lại.');
    } finally {
      setAnalyzing(false);
    }
  };

  const selectedCount = useMemo(() => drafts.filter((d) => d.selected).length, [drafts]);
  const conflictResolvableCount = useMemo(
    () => drafts.filter((d) => d.conflicts.length > 0 && d.suggestedStart && !d.useSuggested).length,
    [drafts]
  );

  const toggleDraftSelect = (tempId: string) => {
    setDrafts((prev) => prev.map((d) => (d.tempId === tempId ? { ...d, selected: !d.selected } : d)));
  };

  const toggleDraftSuggested = (tempId: string, useSuggested: boolean) => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (d.tempId !== tempId) return d;
        const targetStart = useSuggested && d.suggestedStart ? d.suggestedStart : d.start;
        const targetEnd = useSuggested && d.suggestedEnd ? d.suggestedEnd : d.end;
        return {
          ...d,
          useSuggested,
          editedDate: formatDateYMD(new Date(targetStart)),
          editedStartHM: formatHHMM(targetStart),
          editedEndHM: formatHHMM(targetEnd),
        };
      })
    );
  };

  const applyAllAiSuggestions = () => {
    setDrafts((prev) =>
      prev.map((d) => {
        if (!d.suggestedStart || !d.suggestedEnd) return d;
        return {
          ...d,
          useSuggested: true,
          editedDate: formatDateYMD(new Date(d.suggestedStart)),
          editedStartHM: formatHHMM(d.suggestedStart),
          editedEndHM: formatHHMM(d.suggestedEnd),
        };
      })
    );
  };

  const updateDraftField = (tempId: string, patch: Partial<EditableDraft>) => {
    setDrafts((prev) => prev.map((d) => (d.tempId === tempId ? { ...d, ...patch } : d)));
  };

  const promoteClarificationToManualDraft = (nc: NeedsClarificationItem) => {
    const todayYmd = formatDateYMD(new Date());
    const startIso = `${todayYmd}T09:00:00+07:00`;
    const endIso = `${todayYmd}T10:30:00+07:00`;
    const newDraft: EditableDraft = {
      tempId: `manual-${nc.tempId}-${Date.now()}`,
      title: nc.title,
      start: startIso,
      end: endIso,
      dateVN: todayYmd,
      timeVN: '09:00–10:30',
      category: nc.category,
      location: nc.location,
      description: nc.reason,
      priority: 3,
      pomodoroCount: 2,
      isAutoAdded: false,
      aiReason: 'Bạn tự bổ sung ngày/giờ cho mục thiếu thời gian từ nguồn.',
      sourceDateText: nc.rawDateText,
      sourceTimeText: nc.rawTimeText,
      isPast: false,
      daysAgo: 0,
      isDuplicate: false,
      conflicts: [],
      suggestedStart: null,
      suggestedEnd: null,
      suggestedDateVN: null,
      suggestedTimeVN: null,
      suggestionReason: null,
      useSuggestionByDefault: false,
      selected: true,
      useSuggested: false,
      editedTitle: nc.title,
      editedLocation: nc.location || '',
      editedDate: todayYmd,
      editedStartHM: '09:00',
      editedEndHM: '10:30',
      editing: true,
    };
    setDrafts((prev) => [newDraft, ...prev]);
    setClarifications((prev) => prev.filter((x) => x.tempId !== nc.tempId));
  };

  const handleCommit = async () => {
    const chosen = drafts.filter((d) => d.selected);
    if (chosen.length === 0) {
      setError('Hãy tick chọn ít nhất 1 lịch để thêm vào SmartWeek.');
      return;
    }

    const payloadEvents: Array<{
      title: string;
      location?: string | null;
      description?: string | null;
      start: string;
      end: string;
      category: EventCategory;
      priority?: number;
      pomodoroCount?: number;
    }> = [];

    for (const d of chosen) {
      const title = d.editedTitle.trim();
      if (!title) {
        setError('Có sự kiện đang bị trống tiêu đề. Vui lòng kiểm tra lại.');
        return;
      }
      const startIso = `${d.editedDate}T${d.editedStartHM}:00+07:00`;
      const endIso = `${d.editedDate}T${d.editedEndHM}:00+07:00`;
      const sMs = Date.parse(startIso);
      const eMs = Date.parse(endIso);
      if (Number.isNaN(sMs) || Number.isNaN(eMs) || eMs <= sMs) {
        setError(`Lịch "${title}" có giờ kết thúc phải muộn hơn giờ bắt đầu (YYYY-MM-DD và HH:mm).`);
        return;
      }
      payloadEvents.push({
        title,
        location: d.editedLocation.trim() || null,
        description: d.description || d.aiReason || null,
        start: new Date(sMs).toISOString(),
        end: new Date(eMs).toISOString(),
        category: d.category,
        priority: d.priority,
        pomodoroCount: d.pomodoroCount,
      });
    }

    setCommitting(true);
    setError('');
    try {
      const result = await mobileApi.commitImportedEvents(payloadEvents, true);
      resetAll();
      setPickedFile(null);
      setRawText('');
      setUserInstruction('');
      onImported(result);
    } catch (err: any) {
      setError(err?.message || 'Không thể lưu lịch vào hệ thống. Vui lòng thử lại.');
    } finally {
      setCommitting(false);
    }
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={handleClose}>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { backgroundColor: theme.card, borderColor: theme.border }]}>
          {/* Header */}
          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.text }]}>
                {step === 'input' ? '✨ Nhập & Lập lịch bằng AI' : '🧠 AI Đã phân tích lịch của bạn'}
              </Text>
              <Text style={{ fontSize: 11, color: theme.textSubtle, marginTop: 2 }}>
                {step === 'input'
                  ? 'Ảnh TKB • Excel (.xlsx) • PDF • .ics • .csv • Văn bản mục tiêu'
                  : `${analysis?.stats.total || 0} lịch đọc được • ${analysis?.stats.conflicts || 0} xung đột • Model: ${analysis?.model || 'AI'}`}
              </Text>
            </View>
            <TouchableOpacity
              onPress={handleClose}
              style={[styles.closeBtn, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
            >
              <Text style={{ fontSize: 13, fontWeight: '800', color: theme.textMuted }}>✕</Text>
            </TouchableOpacity>
          </View>

          {step === 'input' ? (
            <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
              {/* Hidden HTML file input for Web/iOS Safari PWA */}
              {Platform.OS === 'web' ? (
                <input
                  ref={fileInputRef as any}
                  type="file"
                  accept="image/*,.pdf,.xlsx,.csv,.ics,.txt"
                  style={{ display: 'none' }}
                  onChange={(e) => void handleFileChange(e)}
                />
              ) : null}

              {/* Upload Zone */}
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => {
                  if (Platform.OS === 'web') fileInputRef.current?.click();
                }}
                style={[
                  styles.uploadBox,
                  {
                    backgroundColor: pickedFile ? theme.successSoft : theme.primarySoft,
                    borderColor: pickedFile ? theme.success : theme.primary,
                  },
                ]}
              >
                <Text style={{ fontSize: 24 }}>{pickedFile ? '📎' : '📷'}</Text>
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '800',
                    color: pickedFile ? theme.success : theme.primaryText,
                    textAlign: 'center',
                    marginTop: 4,
                  }}
                >
                  {pickedFile ? `${pickedFile.name} (${pickedFile.sizeLabel})` : 'Chọn Ảnh TKB / File Excel / PDF / .ics / .csv'}
                </Text>
                <Text style={{ fontSize: 11, color: theme.textSubtle, textAlign: 'center', marginTop: 3 }}>
                  {pickedFile
                    ? 'Bấm để đổi tệp khác • AI sẽ tự động đọc và tối ưu lịch'
                    : 'Hỗ trợ chụp trực tiếp Thời khóa biểu, file lịch Google/Apple (.ics), Excel (.xlsx) tối đa 4MB'}
                </Text>
                {pickedFile ? (
                  <TouchableOpacity
                    onPress={(ev) => {
                      ev.stopPropagation?.();
                      setPickedFile(null);
                    }}
                    style={[styles.removeFileChip, { backgroundColor: theme.card, borderColor: theme.border }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: theme.danger }}>✕ Gỡ tệp</Text>
                  </TouchableOpacity>
                ) : null}
              </TouchableOpacity>

              {/* AI Strategy Mode Selector */}
              <View style={{ gap: 6 }}>
                <Text style={[styles.label, { color: theme.textMuted }]}>CHẾ ĐỘ AI XỬ LÝ THÔNG MINH</Text>
                <View style={styles.modeRow}>
                  {MODE_OPTIONS.map((opt) => {
                    const active = mode === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        onPress={() => setMode(opt.key)}
                        style={[
                          styles.modeCard,
                          {
                            backgroundColor: active ? theme.primarySoft : theme.cardAlt,
                            borderColor: active ? theme.primary : theme.border,
                          },
                        ]}
                      >
                        <Text style={{ fontSize: 15 }}>{opt.icon}</Text>
                        <Text
                          style={{
                            fontSize: 11,
                            fontWeight: '800',
                            color: active ? theme.primaryText : theme.text,
                            marginTop: 2,
                          }}
                          numberOfLines={2}
                        >
                          {opt.title}
                        </Text>
                        <Text style={{ fontSize: 9.5, color: theme.textSubtle, marginTop: 2 }} numberOfLines={2}>
                          {opt.desc}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              {/* Quick Demo Presets */}
              <View style={{ gap: 5 }}>
                <Text style={[styles.label, { color: theme.textMuted }]}>HOẶC DÙNG NHANH MẪU DEMO 1 CHẠM</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                  {DEMO_PRESETS.map((p) => (
                    <TouchableOpacity
                      key={p.label}
                      onPress={() => {
                        setRawText(p.text);
                        setUserInstruction(p.instruction);
                        setMode(p.mode);
                        setError('');
                      }}
                      style={[styles.presetChip, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
                    >
                      <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.primaryText }}>{p.label}</Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>

              {/* Raw Text / Goals Input */}
              <View style={{ gap: 5 }}>
                <Text style={[styles.label, { color: theme.textMuted }]}>
                  DÁN THỜI KHÓA BIỂU / DANH SÁCH VIỆC CẦN AI XẾP
                </Text>
                <TextInput
                  value={rawText}
                  onChangeText={setRawText}
                  multiline
                  numberOfLines={5}
                  placeholder="Dán TKB từ Zalo/email, nội dung file .ics, hoặc viết tự do: 'Thứ 2 Tiết 1-3 CNPM P.204; Tuần này xếp thêm 3 buổi ôn thi mỗi buổi 2 tiếng vào khung giờ trống...'"
                  placeholderTextColor={theme.textSubtle}
                  style={[
                    styles.textArea,
                    { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text },
                  ]}
                />
              </View>

              {/* Custom AI Instruction */}
              <View style={{ gap: 5 }}>
                <Text style={[styles.label, { color: theme.textMuted }]}>YÊU CẦU RIÊNG CHO AI (TÙY CHỌN)</Text>
                <TextInput
                  value={userInstruction}
                  onChangeText={setUserInstruction}
                  placeholder="VD: Ưu tiên học tối, tránh buổi sáng sớm, tự thêm buổi ôn trước ngày thi..."
                  placeholderTextColor={theme.textSubtle}
                  style={[
                    styles.input,
                    { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text },
                  ]}
                />
              </View>

              {error ? (
                <View style={[styles.errBox, { backgroundColor: theme.dangerSoft, borderColor: theme.danger }]}>
                  <Text style={{ fontSize: 12, color: theme.danger, fontWeight: '600' }}>⚠️ {error}</Text>
                </View>
              ) : null}

              <TouchableOpacity
                disabled={analyzing}
                onPress={() => void handleAnalyze()}
                style={[styles.primaryBtn, { backgroundColor: theme.primary }, analyzing && { opacity: 0.7 }]}
              >
                {analyzing ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <ActivityIndicator color="#fff" size="small" />
                    <Text style={styles.primaryBtnText}>AI đang đọc, kiểm tra trùng & tối ưu lịch...</Text>
                  </View>
                ) : (
                  <Text style={styles.primaryBtnText}>✨ Phân tích & Lập lịch bằng AI</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          ) : (
            /* STEP 2: SMART REVIEW & CONFLICT RESOLUTION */
            <View style={{ flex: 1 }}>
              <ScrollView contentContainerStyle={styles.body}>
                {/* AI Reasoning Summary Card */}
                {analysis ? (
                  <View
                    style={[
                      styles.aiSummaryCard,
                      { backgroundColor: theme.primarySoft, borderColor: theme.primary },
                    ]}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: theme.primaryText }}>
                      ✨ Chiến lược SmartWeek AI
                    </Text>
                    <Text style={{ fontSize: 12.5, color: theme.text, lineHeight: 18, marginTop: 3 }}>
                      {analysis.summary}
                    </Text>
                    {analysis.insights.length > 0 ? (
                      <View style={{ gap: 3, marginTop: 6 }}>
                        {analysis.insights.map((ins, i) => (
                          <Text key={i} style={{ fontSize: 11.5, color: theme.textMuted, lineHeight: 16 }}>
                            • {ins}
                          </Text>
                        ))}
                      </View>
                    ) : null}
                    {analysis.ocrPreview ? (
                      <View style={{ marginTop: 8 }}>
                        <TouchableOpacity
                          onPress={() => setShowOcr((v) => !v)}
                          style={[
                            styles.smallChip,
                            { alignSelf: 'flex-start', backgroundColor: theme.card, borderColor: theme.primary },
                          ]}
                        >
                          <Text style={{ fontSize: 10.5, fontWeight: '700', color: theme.primaryText }}>
                            {showOcr ? '▲ Ẩn nội dung OCR AI đọc được' : '🔍 Kiểm tra chữ AI đọc từ ảnh/tệp (OCR)'}
                          </Text>
                        </TouchableOpacity>
                        {showOcr ? (
                          <Text
                            style={{
                              marginTop: 6,
                              fontSize: 11,
                              color: theme.text,
                              backgroundColor: theme.card,
                              padding: 8,
                              borderRadius: 8,
                              lineHeight: 16,
                            }}
                          >
                            {analysis.ocrPreview}
                          </Text>
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                ) : null}

                {/* Prominent Past-Schedule Alert Banner */}
                {analysis && (analysis.stats.past ?? 0) > 0 ? (
                  <View
                    style={[
                      styles.errBox,
                      { backgroundColor: theme.warningSoft, borderColor: theme.warning },
                    ]}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '800', color: theme.warningText }}>
                      ⏳ Phát hiện {analysis.stats.past}/{analysis.stats.total} lịch ĐÃ QUA!
                    </Text>
                    <Text style={{ fontSize: 11.5, color: theme.textMuted, marginTop: 2, lineHeight: 16 }}>
                      Các lịch thi/học có ngày trước hôm nay đã được tự động bỏ chọn để bạn không lưu nhầm lịch cũ. Nếu vẫn muốn lưu để lưu trữ, hãy tick chọn lại.
                    </Text>
                  </View>
                ) : null}

                {/* Missing Date/Time Items (AI refused to hallucinate!) */}
                {clarifications.length > 0 ? (
                  <View
                    style={[
                      styles.aiSummaryCard,
                      { backgroundColor: theme.warningSoft, borderColor: theme.warning, gap: 6 },
                    ]}
                  >
                    <Text style={{ fontSize: 12.5, fontWeight: '800', color: theme.warningText }}>
                      ❓ {clarifications.length} mục thiếu ngày hoặc giờ cụ thể (AI không tự bịa)
                    </Text>
                    {clarifications.map((nc) => (
                      <View
                        key={nc.tempId}
                        style={{
                          backgroundColor: theme.card,
                          borderColor: theme.border,
                          borderWidth: 1,
                          borderRadius: 10,
                          padding: 8,
                          gap: 4,
                        }}
                      >
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                          <Text style={{ fontSize: 12.5, fontWeight: '800', color: theme.text, flex: 1 }}>
                            {nc.title}
                          </Text>
                          <TouchableOpacity
                            onPress={() => promoteClarificationToManualDraft(nc)}
                            style={[styles.smallChip, { backgroundColor: theme.primarySoft, borderColor: theme.primary }]}
                          >
                            <Text style={{ fontSize: 10.5, fontWeight: '800', color: theme.primaryText }}>
                              + Tự nhập giờ
                            </Text>
                          </TouchableOpacity>
                        </View>
                        <Text style={{ fontSize: 11, color: theme.textMuted }}>
                          {nc.reason}
                          {nc.rawDateText ? ` • Ngày gốc: "${nc.rawDateText}"` : ''}
                          {nc.rawTimeText ? ` • Giờ gốc: "${nc.rawTimeText}"` : ''}
                        </Text>
                      </View>
                    ))}
                  </View>
                ) : null}

                {/* Quick Batch Controls */}
                <View style={styles.batchBar}>
                  <TouchableOpacity
                    onPress={() => setDrafts((prev) => prev.map((d) => ({ ...d, selected: true })))}
                    style={[styles.smallChip, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: theme.text }}>✓ Chọn hết</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() =>
                      setDrafts((prev) => prev.map((d) => ({ ...d, selected: !d.isDuplicate && !d.isPast })))
                    }
                    style={[styles.smallChip, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
                  >
                    <Text style={{ fontSize: 11, fontWeight: '700', color: theme.textMuted }}>
                      Chỉ chọn lịch sắp tới
                    </Text>
                  </TouchableOpacity>
                  {conflictResolvableCount > 0 ? (
                    <TouchableOpacity
                      onPress={applyAllAiSuggestions}
                      style={[styles.smallChip, { backgroundColor: theme.successSoft, borderColor: theme.success }]}
                    >
                      <Text style={{ fontSize: 11, fontWeight: '800', color: theme.success }}>
                        ✨ Áp dụng giờ AI ({conflictResolvableCount})
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>

                {error ? (
                  <View style={[styles.errBox, { backgroundColor: theme.dangerSoft, borderColor: theme.danger }]}>
                    <Text style={{ fontSize: 12, color: theme.danger, fontWeight: '600' }}>⚠️ {error}</Text>
                  </View>
                ) : null}

                {/* Preview Event Cards */}
                {drafts.map((d) => {
                  const cat = CATEGORIES.find((c) => c.key === d.category) || CATEGORIES[0];
                  const catColor = getCategoryColor(d.category, themeMode);
                  const hasConflict = d.conflicts.length > 0 && !d.isDuplicate;
                  return (
                    <View
                      key={d.tempId}
                      style={[
                        styles.previewCard,
                        {
                          backgroundColor: theme.card,
                          borderColor: hasConflict && !d.useSuggested ? theme.warning : theme.border,
                        },
                        !d.selected && { opacity: 0.52 },
                      ]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                        <TouchableOpacity
                          onPress={() => toggleDraftSelect(d.tempId)}
                          style={[
                            styles.checkbox,
                            { borderColor: d.selected ? theme.primary : theme.border },
                            d.selected && { backgroundColor: theme.primary },
                          ]}
                        >
                          <Text style={{ color: '#fff', fontSize: 11, fontWeight: '800' }}>
                            {d.selected ? '✓' : ''}
                          </Text>
                        </TouchableOpacity>

                        <View style={{ flex: 1, minWidth: 0 }}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 }}>
                            <Text style={{ fontSize: 11, fontWeight: '800', color: catColor }}>{cat.label}</Text>
                            <Text style={{ fontSize: 11, color: theme.textSubtle }}>
                              📅 {d.editedDate} • ⏰ {d.editedStartHM}–{d.editedEndHM}
                            </Text>
                            {d.pomodoroCount > 0 ? (
                              <Text style={{ fontSize: 10.5, color: theme.warning, fontWeight: '700' }}>
                                🍅{d.pomodoroCount}
                              </Text>
                            ) : null}
                          </View>

                          <Text style={{ fontSize: 13.5, fontWeight: '800', color: theme.text, marginTop: 3 }}>
                            {d.editedTitle}
                          </Text>

                          {d.editedLocation ? (
                            <Text style={{ fontSize: 11.5, color: theme.primaryText, marginTop: 2, fontWeight: '600' }}>
                              📍 {d.editedLocation}
                            </Text>
                          ) : null}

                          {/* Status Badges */}
                          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                            {d.isPast ? (
                              <View style={[styles.tagPill, { backgroundColor: theme.dangerSoft }]}>
                                <Text style={{ fontSize: 10, fontWeight: '800', color: theme.danger }}>
                                  ⏳ Đã qua{(d.daysAgo ?? 0) > 0 ? ` (${d.daysAgo} ngày trước)` : ' (hôm nay)'}
                                </Text>
                              </View>
                            ) : null}
                            {d.isAutoAdded ? (
                              <View style={[styles.tagPill, { backgroundColor: theme.primarySoft }]}>
                                <Text style={{ fontSize: 10, fontWeight: '700', color: theme.primaryText }}>
                                  ✨ AI tự xếp tối ưu
                                </Text>
                              </View>
                            ) : null}
                            {d.isDuplicate ? (
                              <View style={[styles.tagPill, { backgroundColor: theme.cardAlt }]}>
                                <Text style={{ fontSize: 10, fontWeight: '700', color: theme.textSubtle }}>
                                  🔁 Đã có sẵn trong lịch
                                </Text>
                              </View>
                            ) : null}
                            {hasConflict ? (
                              <View
                                style={[
                                  styles.tagPill,
                                  {
                                    backgroundColor: d.useSuggested ? theme.successSoft : theme.warningSoft,
                                  },
                                ]}
                              >
                                <Text
                                  style={{
                                    fontSize: 10,
                                    fontWeight: '700',
                                    color: d.useSuggested ? theme.success : theme.warningText,
                                  }}
                                >
                                  {d.useSuggested
                                    ? `🔄 Đã dời tránh trùng "${d.conflicts[0].title}"`
                                    : `⚠️ Trùng "${d.conflicts[0].title}" (${d.conflicts[0].timeVN})`}
                                </Text>
                              </View>
                            ) : null}
                          </View>

                          {d.sourceDateText || d.sourceTimeText ? (
                            <Text style={{ fontSize: 10.5, color: theme.textSubtle, marginTop: 3 }}>
                              📄 Nguồn gốc: {[d.sourceDateText, d.sourceTimeText].filter(Boolean).join(' • ')}
                            </Text>
                          ) : null}

                          {d.aiReason ? (
                            <Text style={{ fontSize: 11, color: theme.textSubtle, marginTop: 3, fontStyle: 'italic' }}>
                              💡 {d.aiReason}
                            </Text>
                          ) : null}

                          {/* 1-Tap Conflict Resolution Switch */}
                          {hasConflict && d.suggestedStart && d.suggestedTimeVN ? (
                            <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                              <TouchableOpacity
                                onPress={() => toggleDraftSuggested(d.tempId, false)}
                                style={[
                                  styles.resolveBtn,
                                  {
                                    backgroundColor: !d.useSuggested ? theme.warningSoft : theme.cardAlt,
                                    borderColor: !d.useSuggested ? theme.warning : theme.border,
                                  },
                                ]}
                              >
                                <Text
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: '700',
                                    color: !d.useSuggested ? theme.warningText : theme.textMuted,
                                  }}
                                >
                                  Giờ gốc ({d.timeVN})
                                </Text>
                              </TouchableOpacity>
                              <TouchableOpacity
                                onPress={() => toggleDraftSuggested(d.tempId, true)}
                                style={[
                                  styles.resolveBtn,
                                  {
                                    backgroundColor: d.useSuggested ? theme.successSoft : theme.cardAlt,
                                    borderColor: d.useSuggested ? theme.success : theme.border,
                                  },
                                ]}
                              >
                                <Text
                                  style={{
                                    fontSize: 10.5,
                                    fontWeight: '800',
                                    color: d.useSuggested ? theme.success : theme.textMuted,
                                  }}
                                >
                                  ✨ Giờ AI ({d.suggestedDateVN} {d.suggestedTimeVN})
                                </Text>
                              </TouchableOpacity>
                            </View>
                          ) : null}

                          {/* Inline Quick Edit */}
                          {d.editing ? (
                            <View
                              style={[
                                styles.inlineEditBox,
                                { backgroundColor: theme.cardAlt, borderColor: theme.border },
                              ]}
                            >
                              <TextInput
                                value={d.editedTitle}
                                onChangeText={(v) => updateDraftField(d.tempId, { editedTitle: v })}
                                placeholder="Tiêu đề"
                                placeholderTextColor={theme.textSubtle}
                                style={[styles.miniInput, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                              />
                              <View style={{ flexDirection: 'row', gap: 5 }}>
                                <TextInput
                                  value={d.editedDate}
                                  onChangeText={(v) => updateDraftField(d.tempId, { editedDate: v })}
                                  placeholder="YYYY-MM-DD"
                                  placeholderTextColor={theme.textSubtle}
                                  style={[styles.miniInput, { flex: 1.4, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                                />
                                <TextInput
                                  value={d.editedStartHM}
                                  onChangeText={(v) => updateDraftField(d.tempId, { editedStartHM: v })}
                                  placeholder="HH:mm"
                                  placeholderTextColor={theme.textSubtle}
                                  style={[styles.miniInput, { flex: 0.8, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                                />
                                <TextInput
                                  value={d.editedEndHM}
                                  onChangeText={(v) => updateDraftField(d.tempId, { editedEndHM: v })}
                                  placeholder="HH:mm"
                                  placeholderTextColor={theme.textSubtle}
                                  style={[styles.miniInput, { flex: 0.8, backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                                />
                              </View>
                              <TextInput
                                value={d.editedLocation}
                                onChangeText={(v) => updateDraftField(d.tempId, { editedLocation: v })}
                                placeholder="Phòng học / Địa điểm"
                                placeholderTextColor={theme.textSubtle}
                                style={[styles.miniInput, { backgroundColor: theme.inputBg, borderColor: theme.border, color: theme.text }]}
                              />
                            </View>
                          ) : null}
                        </View>

                        <TouchableOpacity
                          onPress={() => updateDraftField(d.tempId, { editing: !d.editing })}
                          style={[styles.editMiniBtn, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
                        >
                          <Text style={{ fontSize: 12 }}>{d.editing ? '✓' : '✏️'}</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </ScrollView>

              {/* Sticky Footer Buttons */}
              <View style={[styles.footer, { borderTopColor: theme.border, backgroundColor: theme.card }]}>
                <TouchableOpacity
                  disabled={committing}
                  onPress={() => {
                    setStep('input');
                    setError('');
                  }}
                  style={[styles.secondaryBtn, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: theme.text }}>‹ Sửa đầu vào</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={committing || selectedCount === 0}
                  onPress={() => void handleCommit()}
                  style={[
                    styles.primaryBtn,
                    { flex: 1.6, backgroundColor: theme.primary },
                    (committing || selectedCount === 0) && { opacity: 0.6 },
                  ]}
                >
                  {committing ? (
                    <ActivityIndicator color="#fff" size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>🚀 Tạo {selectedCount} lịch vào SmartWeek</Text>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    height: '92%',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    gap: 8,
  },
  title: { fontSize: 15.5, fontWeight: '800' },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { padding: 14, gap: 12, paddingBottom: 26 },
  uploadBox: {
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderRadius: 14,
    paddingVertical: 16,
    paddingHorizontal: 12,
    alignItems: 'center',
  },
  removeFileChip: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  label: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.4 },
  modeRow: { flexDirection: 'row', gap: 6 },
  modeCard: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    padding: 8,
  },
  presetChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    minHeight: 105,
    fontSize: 12.5,
    textAlignVertical: 'top',
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 9,
    fontSize: 12.5,
  },
  errBox: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
  },
  primaryBtn: {
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: { color: '#fff', fontSize: 13.5, fontWeight: '800' },
  secondaryBtn: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  aiSummaryCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 11,
  },
  batchBar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  smallChip: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  previewCard: {
    borderRadius: 13,
    borderWidth: 1,
    padding: 10,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  tagPill: {
    borderRadius: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  resolveBtn: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    paddingVertical: 5,
    paddingHorizontal: 7,
    alignItems: 'center',
  },
  inlineEditBox: {
    marginTop: 8,
    padding: 8,
    borderRadius: 10,
    borderWidth: 1,
    gap: 6,
  },
  miniInput: {
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 5,
    fontSize: 12,
  },
  editMiniBtn: {
    width: 28,
    height: 28,
    borderRadius: 8,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footer: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    borderTopWidth: 1,
  },
});
