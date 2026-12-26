import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  Keyboard,
  Alert,
  Platform,
} from 'react-native';
import { mobileApi, type UserMemoryItem } from '../api';
import type { AppTheme } from '../theme';
import {
  isSpeechSynthesisSupported,
  isVoiceRecordingSupported,
  primeSpeechSynthesis,
  speakVietnamese,
  startVoiceRecording,
  stopSpeaking,
  type VoiceRecorderSession,
} from '../voice';

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  actionsCount?: number;
  memoriesSaved?: number;
}

interface Props {
  theme: AppTheme;
  minutesBefore: number;
  messages: ChatItem[];
  keyboardVisible: boolean;
  onAppendMessages: (items: ChatItem[]) => void;
  onClearHistory: () => void;
  onEventsMutated: () => Promise<void>;
  onOpenSmartImport?: () => void;
}

const QUICK_PROMPTS = [
  { label: 'Lịch hôm nay?', text: 'Hôm nay tôi có lịch gì?' },
  { label: 'Giờ trống tuần này', text: 'Tuần này tôi rảnh vào những khung giờ nào?' },
  { label: 'Tối ưu lịch tuần', text: 'Hãy xem lịch tuần này và gợi ý cách sắp xếp hợp lý hơn.' },
  { label: 'Vai trò của tôi', text: 'Vai trò và nhóm hiện tại của tôi là gì?' },
];

const MAX_RECORD_SECONDS = 60;

function formatTimer(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function renderFormattedText(content: string, isUser: boolean, theme: AppTheme) {
  const parts = content.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <Text key={idx} style={{ fontWeight: '700', color: isUser ? '#FFFFFF' : theme.text }}>
          {part.slice(2, -2)}
        </Text>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <Text key={idx} style={{ fontStyle: 'italic', color: isUser ? '#FFFFFF' : theme.text }}>
          {part.slice(1, -1)}
        </Text>
      );
    }
    return part;
  });
}

function askConfirm(title: string, message: string): Promise<boolean> {
  if (Platform.OS === 'web') {
    return Promise.resolve(window.confirm(`${title}\n${message}`));
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: 'Hủy', style: 'cancel', onPress: () => resolve(false) },
      { text: 'Xác nhận', onPress: () => resolve(true) },
    ]);
  });
}

export function ChatTab({
  theme,
  minutesBefore,
  messages,
  keyboardVisible,
  onAppendMessages,
  onClearHistory,
  onEventsMutated,
  onOpenSmartImport,
}: Props) {
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [geminiOnline, setGeminiOnline] = useState<boolean | null>(null);
  const [memories, setMemories] = useState<UserMemoryItem[]>([]);
  const [showMemories, setShowMemories] = useState(false);

  // Voice Input & Output state
  const [recording, setRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState('');
  const [voiceReplyEnabled, setVoiceReplyEnabled] = useState(true);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);

  const voiceSupported = isVoiceRecordingSupported();
  const ttsSupported = isSpeechSynthesisSupported();

  const recorderRef = useRef<VoiceRecorderSession | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopVoiceRef = useRef<() => Promise<void>>(async () => {});
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);

  const loadMemories = useCallback(async () => {
    try {
      const rows = await mobileApi.getChatMemories();
      setMemories(Array.isArray(rows) ? rows : []);
    } catch {}
  }, []);

  useEffect(() => {
    mobileApi
      .getChatStatus()
      .then((s) => setGeminiOnline(s.geminiConfigured))
      .catch(() => setGeminiOnline(null));
    void loadMemories();
  }, [loadMemories]);

  useEffect(() => {
    const t = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 90);
    return () => clearTimeout(t);
  }, [keyboardVisible, messages.length, busy, transcribing]);

  // Cleanup active mic stream, timer, and TTS on unmount
  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      recorderRef.current?.cancel();
      recorderRef.current = null;
      stopSpeaking();
    };
  }, []);

  const clearRecordTimer = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  };

  const handleToggleSpeakMessage = (msgId: string, text: string) => {
    if (!ttsSupported) return;
    if (speakingMsgId === msgId) {
      stopSpeaking();
      setSpeakingMsgId(null);
      return;
    }
    primeSpeechSynthesis();
    const started = speakVietnamese(text, {
      onStart: () => setSpeakingMsgId(msgId),
      onEnd: () => setSpeakingMsgId((cur) => (cur === msgId ? null : cur)),
      onError: () => setSpeakingMsgId((cur) => (cur === msgId ? null : cur)),
    });
    if (started) setSpeakingMsgId(msgId);
  };

  const handleClearChat = async () => {
    const ok = await askConfirm(
      'Tạo cuộc hội thoại mới?',
      'Lịch sử tin nhắn sẽ được làm mới. Bộ nhớ dài hạn (Tên, sở thích, vai trò) trong PostgreSQL vẫn được giữ nguyên!'
    );
    if (!ok) return;
    stopSpeaking();
    setSpeakingMsgId(null);
    try {
      await mobileApi.clearChatHistory();
      onClearHistory();
    } catch {}
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      await mobileApi.deleteChatMemory(id);
      setMemories((prev) => prev.filter((m) => m.id !== id));
    } catch {}
  };

  const sendMessage = async (overrideText?: string, opts?: { fromVoice?: boolean }) => {
    const text = (overrideText ?? input).trim();
    if (!text || busy) return;

    setVoiceNotice('');
    stopSpeaking();
    setSpeakingMsgId(null);

    const userMsg: ChatItem = { id: `u-${Date.now()}`, role: 'user', content: text };
    onAppendMessages([userMsg]);
    if (!overrideText) setInput('');
    setBusy(true);

    try {
      const reply = await mobileApi.sendChat(text);
      const actions = Array.isArray(reply.actions) ? reply.actions : [];
      const savedCount = reply.memoriesSaved || 0;
      let executed = 0;

      if (savedCount > 0) {
        void loadMemories();
      }

      if (actions.length > 0) {
        try {
          for (const act of actions) {
            if (act.type === 'CREATE_EVENT') {
              if (act.appliedOnServer || reply.appliedOnServer) {
                executed++;
              } else if (act.data) {
                await mobileApi.createEvent(act.data);
                executed++;
              }
            } else if (act.type === 'UPDATE_EVENT' && act.data?.id) {
              const ok = await askConfirm(
                'Xác nhận sửa lịch',
                'AI đề xuất cập nhật một sự kiện trong lịch của bạn. Bạn đồng ý chứ?'
              );
              if (ok) {
                await mobileApi.updateEvent(act.data.id, act.data);
                executed++;
              }
            } else if (act.type === 'DELETE_EVENT' && act.data?.id) {
              const ok = await askConfirm(
                'Xác nhận xóa lịch',
                'AI đề xuất xóa một sự kiện khỏi lịch của bạn. Bạn có chắc chắn?'
              );
              if (ok) {
                await mobileApi.deleteEvent(act.data.id);
                executed++;
              }
            }
          }
          if (executed > 0) {
            await onEventsMutated();
          }
        } catch {
          onAppendMessages([
            {
              id: `ai-${Date.now()}`,
              role: 'assistant',
              content: reply.message,
              memoriesSaved: savedCount,
            },
            {
              id: `err-${Date.now() + 1}`,
              role: 'assistant',
              content: '⚠️ Đã hiểu yêu cầu nhưng không thể lưu thay đổi vào lịch. Vui lòng kiểm tra lại.',
            },
          ]);
          return;
        }
      }

      const aiMsgId = `ai-${Date.now()}`;
      onAppendMessages([
        {
          id: aiMsgId,
          role: 'assistant',
          content: reply.message,
          actionsCount: executed,
          memoriesSaved: savedCount,
        },
      ]);

      if (opts?.fromVoice && voiceReplyEnabled && ttsSupported) {
        speakVietnamese(reply.message, {
          onStart: () => setSpeakingMsgId(aiMsgId),
          onEnd: () => setSpeakingMsgId((cur) => (cur === aiMsgId ? null : cur)),
          onError: () => setSpeakingMsgId((cur) => (cur === aiMsgId ? null : cur)),
        });
      }
    } catch (err: any) {
      onAppendMessages([
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: `⚠️ ${err?.message || 'Lỗi kết nối tới AI service'}`,
        },
      ]);
    } finally {
      setBusy(false);
    }
  };

  const handleStartVoice = async () => {
    if (busy || transcribing || recording) return;
    setVoiceNotice('');
    stopSpeaking();
    setSpeakingMsgId(null);
    primeSpeechSynthesis();
    Keyboard.dismiss();

    try {
      const session = await startVoiceRecording();
      recorderRef.current = session;
      setRecording(true);
      setRecordingSec(0);
      clearRecordTimer();
      timerRef.current = setInterval(() => {
        setRecordingSec((prev) => {
          const next = prev + 1;
          if (next >= MAX_RECORD_SECONDS) {
            void stopVoiceRef.current();
          }
          return next;
        });
      }, 1000);
    } catch (err: any) {
      setVoiceNotice(`⚠️ ${err?.message || 'Không thể bắt đầu ghi âm.'}`);
    }
  };

  const handleCancelVoice = () => {
    clearRecordTimer();
    recorderRef.current?.cancel();
    recorderRef.current = null;
    setRecording(false);
    setRecordingSec(0);
    setVoiceNotice('');
  };

  const handleStopAndSendVoice = async () => {
    const session = recorderRef.current;
    if (!session) return;
    recorderRef.current = null;
    clearRecordTimer();
    setRecording(false);
    setRecordingSec(0);
    setTranscribing(true);
    setVoiceNotice('');

    try {
      const result = await session.stop();
      let transcript = (result.transcript || '').trim();

      if (!transcript && result.blob) {
        if (result.blob.size < 150 || result.durationMs < 250) {
          setVoiceNotice('ℹ️ Đoạn ghi âm quá ngắn. Hãy bấm 🎤, nói rõ câu rồi bấm ⏹️ để gửi.');
          return;
        }
        const stt = await mobileApi.transcribeVoice(result.blob, result.mimeType || result.blob.type);
        transcript = (stt.text || '').trim();
      }

      if (!transcript) {
        setVoiceNotice('ℹ️ Chưa nghe rõ giọng nói, bạn hãy bấm 🎤 và thử nói lại nhé.');
        return;
      }

      setTranscribing(false);
      await sendMessage(transcript, { fromVoice: true });
    } catch (err: any) {
      setVoiceNotice(`⚠️ ${err?.message || 'Không thể nhận diện giọng nói. Vui lòng thử lại.'}`);
    } finally {
      setTranscribing(false);
    }
  };

  stopVoiceRef.current = handleStopAndSendVoice;

  return (
    <View style={{ flex: 1 }}>
      {/* Header Status + Voice Speaker + Memory & Reset Bar */}
      <View
        style={[
          styles.statusBar,
          { backgroundColor: theme.card, borderBottomColor: theme.border },
        ]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
          <View
            style={[
              styles.statusDot,
              { backgroundColor: geminiOnline ? theme.success : theme.warning },
            ]}
          />
          <Text style={{ fontSize: 12, fontWeight: '700', color: theme.text }} numberOfLines={1}>
            Trợ lý AI
          </Text>
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          {onOpenSmartImport ? (
            <TouchableOpacity
              onPress={onOpenSmartImport}
              style={[
                styles.voiceToggleChip,
                { backgroundColor: theme.primarySoft, borderColor: theme.primary },
              ]}
            >
              <Text style={{ fontSize: 10.5, fontWeight: '800', color: theme.primaryText }}>✨ Nhập lịch</Text>
            </TouchableOpacity>
          ) : null}
          {ttsSupported ? (
            <TouchableOpacity
              onPress={() => {
                primeSpeechSynthesis();
                setVoiceReplyEnabled((prev) => {
                  const next = !prev;
                  if (!next) {
                    stopSpeaking();
                    setSpeakingMsgId(null);
                  }
                  return next;
                });
              }}
              style={[
                styles.voiceToggleChip,
                {
                  backgroundColor: voiceReplyEnabled ? theme.primarySoft : theme.cardAlt,
                  borderColor: voiceReplyEnabled ? theme.primary : theme.border,
                },
              ]}
            >
              <Text
                style={{
                  fontSize: 10.5,
                  fontWeight: '700',
                  color: voiceReplyEnabled ? theme.primaryText : theme.textMuted,
                }}
              >
                {voiceReplyEnabled ? '🔊 Loa' : '🔇 Tắt'}
              </Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            onPress={() => setShowMemories((v) => !v)}
            style={[
              styles.memoryChip,
              {
                backgroundColor: showMemories ? theme.primary : theme.primarySoft,
                borderColor: theme.primary,
              },
            ]}
          >
            <Text
              style={{
                fontSize: 10.5,
                fontWeight: '700',
                color: showMemories ? '#fff' : theme.primaryText,
              }}
            >
              Ghi nhớ ({memories.length})
            </Text>
          </TouchableOpacity>
          {messages.length > 0 ? (
            <TouchableOpacity
              onPress={() => void handleClearChat()}
              style={[styles.clearChip, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
            >
              <Text style={{ fontSize: 10.5, fontWeight: '700', color: theme.textMuted }}>Chat mới</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      </View>

      {/* Collapsible Long-Term Memory Panel */}
      {showMemories ? (
        <View
          style={[
            styles.memoryDrawer,
            { backgroundColor: theme.primarySoft, borderBottomColor: theme.border },
          ]}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <Text style={{ fontSize: 11.5, fontWeight: '800', color: theme.primaryText }}>
              Thông tin đã ghi nhớ
            </Text>
          </View>
          {memories.length === 0 ? (
            <Text style={{ fontSize: 11.5, color: theme.textMuted }}>
              Chưa có ghi nhớ. Hãy nhắn hoặc nói: "Ghi nhớ: Tôi thích học buổi tối" hoặc chia sẻ mục tiêu cá nhân của bạn.
            </Text>
          ) : (
            <ScrollView style={{ maxHeight: 118 }} contentContainerStyle={{ gap: 5 }}>
              {memories.map((m) => (
                <View
                  key={m.id}
                  style={[styles.memoryRow, { backgroundColor: theme.card, borderColor: theme.border }]}
                >
                  <Text style={{ flex: 1, fontSize: 11.5, color: theme.text }} numberOfLines={2}>
                    <Text style={{ fontWeight: '800', color: theme.primaryText }}>
                      {m.label || m.factKey}:{' '}
                    </Text>
                    {m.factValue}
                  </Text>
                  <TouchableOpacity onPress={() => void handleDeleteMemory(m.id)} style={{ padding: 4 }}>
                    <Text style={{ fontSize: 11, fontWeight: '800', color: theme.danger }}>✕</Text>
                  </TouchableOpacity>
                </View>
              ))}
            </ScrollView>
          )}
        </View>
      ) : null}

      {/* Messages */}
      <ScrollView
        ref={scrollRef}
        style={{ flex: 1 }}
        contentContainerStyle={styles.chatList}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
      >
        {messages.length === 0 ? (
          <View style={[styles.emptyBox, { backgroundColor: theme.card, borderColor: theme.border }]}>
            <Text style={{ fontSize: 15, fontWeight: '800', color: theme.text }}>
              Trợ lý quản lý lịch (Hỗ trợ Giọng nói 🎤)
            </Text>
            <Text style={{ fontSize: 12, color: theme.textSubtle, textAlign: 'center', marginTop: 6, lineHeight: 18 }}>
              Nhắn hoặc bấm 🎤 nói tự nhiên để thêm lịch, kiểm tra trùng giờ hoặc hỏi lịch rảnh trong tuần (nhắc trước {minutesBefore}p).
            </Text>
            <View style={{ width: '100%', gap: 6, marginTop: 12 }}>
              {QUICK_PROMPTS.map((p) => (
                <TouchableOpacity
                  key={p.label}
                  onPress={() => void sendMessage(p.text)}
                  style={[styles.hintChip, { backgroundColor: theme.primarySoft, borderColor: theme.border }]}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: theme.primaryText }}>"{p.text}"</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        ) : (
          messages.map((m) => {
            const isUser = m.role === 'user';
            const isSpeaking = speakingMsgId === m.id;
            return (
              <View key={m.id} style={{ alignItems: isUser ? 'flex-end' : 'flex-start' }}>
                <View
                  style={[
                    styles.bubble,
                    isUser
                      ? { backgroundColor: theme.primary }
                      : { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border },
                  ]}
                >
                  <Text style={{ fontSize: 13.5, lineHeight: 20, color: isUser ? '#FFFFFF' : theme.text }}>
                    {renderFormattedText(m.content, isUser, theme)}
                  </Text>
                </View>

                <View style={styles.msgMetaRow}>
                  {m.actionsCount && m.actionsCount > 0 ? (
                    <Text style={{ fontSize: 10.5, fontWeight: '700', color: theme.success }}>
                      ✓ Đã cập nhật vào lịch
                    </Text>
                  ) : null}
                  {!isUser && ttsSupported ? (
                    <TouchableOpacity
                      onPress={() => handleToggleSpeakMessage(m.id, m.content)}
                      style={[
                        styles.speakChip,
                        {
                          backgroundColor: isSpeaking ? theme.primarySoft : theme.cardAlt,
                          borderColor: isSpeaking ? theme.primary : theme.border,
                        },
                      ]}
                    >
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '700',
                          color: isSpeaking ? theme.primaryText : theme.textMuted,
                        }}
                      >
                        {isSpeaking ? '⏹️ Dừng đọc' : '🔊 Nghe'}
                      </Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            );
          })
        )}

        {transcribing ? (
          <View style={[styles.bubble, { backgroundColor: theme.primarySoft, borderWidth: 1, borderColor: theme.primary }]}>
            <Text style={{ fontSize: 12, fontWeight: '600', color: theme.primaryText }}>
              🎤 Đang nhận diện giọng nói...
            </Text>
          </View>
        ) : null}

        {busy ? (
          <View style={[styles.bubble, { backgroundColor: theme.card, borderWidth: 1, borderColor: theme.border }]}>
            <Text style={{ fontSize: 12, color: theme.textSubtle }}>Đang xử lý...</Text>
          </View>
        ) : null}
      </ScrollView>

      {/* Voice Notice Banner */}
      {voiceNotice ? (
        <View
          style={[
            styles.voiceNoticeBar,
            { backgroundColor: theme.cardAlt, borderTopColor: theme.border },
          ]}
        >
          <Text style={{ flex: 1, fontSize: 11.5, color: theme.textMuted }}>{voiceNotice}</Text>
          <TouchableOpacity onPress={() => setVoiceNotice('')} style={{ paddingHorizontal: 6, paddingVertical: 2 }}>
            <Text style={{ fontSize: 12, fontWeight: '800', color: theme.textSubtle }}>✕</Text>
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Quick prompt row when messages already exist and keyboard closed */}
      {messages.length > 0 && !keyboardVisible && !recording ? (
        <View style={styles.suggestWrap}>
          {QUICK_PROMPTS.map((p) => (
            <TouchableOpacity
              key={p.label}
              onPress={() => void sendMessage(p.text)}
              style={[
                styles.miniSuggest,
                { backgroundColor: theme.card, borderColor: theme.border },
              ]}
            >
              <Text style={{ fontSize: 11, fontWeight: '600', color: theme.textMuted }} numberOfLines={1}>
                {p.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : null}

      {/* Input bar OR Active Recording Bar */}
      {recording ? (
        <View
          style={[
            styles.inputBar,
            { backgroundColor: theme.dangerSoft, borderTopColor: theme.danger },
          ]}
        >
          <TouchableOpacity
            onPress={handleCancelVoice}
            style={[styles.cancelVoiceBtn, { backgroundColor: theme.card, borderColor: theme.border }]}
            accessibilityLabel="Hủy ghi âm"
          >
            <Text style={{ fontSize: 14, fontWeight: '800', color: theme.textMuted }}>✕</Text>
          </TouchableOpacity>

          <View style={styles.recordingStatusBox}>
            <View style={[styles.recordDot, { backgroundColor: theme.danger }]} />
            <Text style={{ fontSize: 13, fontWeight: '800', color: theme.danger }} numberOfLines={1}>
              Đang nghe... {formatTimer(recordingSec)}
            </Text>
          </View>

          <TouchableOpacity
            onPress={() => void handleStopAndSendVoice()}
            style={[styles.stopVoiceBtn, { backgroundColor: theme.danger }]}
            accessibilityLabel="Dừng và gửi giọng nói"
          >
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>⏹️ Gửi</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View
          style={[
            styles.inputBar,
            { backgroundColor: theme.card, borderTopColor: theme.border },
          ]}
        >
          {voiceSupported ? (
            <TouchableOpacity
              style={[
                styles.micBtn,
                { backgroundColor: theme.primarySoft, borderColor: theme.primary },
                (busy || transcribing) && { opacity: 0.5 },
              ]}
              onPress={() => void handleStartVoice()}
              disabled={busy || transcribing}
              accessibilityLabel="Nói chuyện với AI bằng giọng nói"
            >
              <Text style={{ fontSize: 18 }}>🎤</Text>
            </TouchableOpacity>
          ) : null}

          <TextInput
            style={[
              styles.chatInput,
              { backgroundColor: theme.cardAlt, borderColor: theme.border, color: theme.text },
            ]}
            placeholder="Nhắn hoặc bấm 🎤 nói để đặt lịch..."
            placeholderTextColor={theme.textSubtle}
            value={input}
            onChangeText={setInput}
            multiline
            maxLength={1000}
            returnKeyType="send"
            blurOnSubmit={false}
            onFocus={() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120)}
            onSubmitEditing={() => void sendMessage()}
          />
          <TouchableOpacity
            style={[
              styles.sendBtn,
              { backgroundColor: theme.primary },
              (!input.trim() || busy || transcribing) && { opacity: 0.5 },
            ]}
            onPress={() => void sendMessage()}
            disabled={!input.trim() || busy || transcribing}
          >
            <Text style={{ color: '#fff', fontWeight: '700', fontSize: 13 }}>{busy ? '...' : 'Gửi'}</Text>
          </TouchableOpacity>
          {keyboardVisible ? (
            <TouchableOpacity
              style={[styles.hideKbBtn, { backgroundColor: theme.cardAlt, borderColor: theme.border }]}
              onPress={() => Keyboard.dismiss()}
            >
              <Text style={{ color: theme.textMuted, fontSize: 18, fontWeight: '700', marginTop: -4 }}>⌄</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  statusBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderBottomWidth: 1,
  },
  statusDot: { width: 8, height: 8, borderRadius: 999 },
  voiceToggleChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  memoryChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  clearChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  memoryDrawer: {
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderBottomWidth: 1,
  },
  memoryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  chatList: { padding: 12, gap: 10, paddingBottom: 16 },
  emptyBox: { borderRadius: 14, borderWidth: 1, padding: 18, alignItems: 'center', marginTop: 8 },
  hintChip: { borderWidth: 1, borderRadius: 10, padding: 10 },
  bubble: { maxWidth: '86%', padding: 12, borderRadius: 16 },
  msgMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    marginLeft: 4,
  },
  speakChip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  voiceNoticeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderTopWidth: 1,
  },
  suggestWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    paddingHorizontal: 10,
    paddingBottom: 6,
    gap: 6,
  },
  miniSuggest: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 10,
    paddingVertical: 9,
    borderTopWidth: 1,
    gap: 7,
  },
  micBtn: {
    borderWidth: 1,
    borderRadius: 999,
    width: 42,
    height: 42,
    justifyContent: 'center',
    alignItems: 'center',
  },
  cancelVoiceBtn: {
    borderWidth: 1,
    borderRadius: 999,
    width: 40,
    height: 42,
    justifyContent: 'center',
    alignItems: 'center',
  },
  recordingStatusBox: {
    flex: 1,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  recordDot: {
    width: 10,
    height: 10,
    borderRadius: 999,
  },
  stopVoiceBtn: {
    borderRadius: 12,
    paddingHorizontal: 15,
    height: 42,
    justifyContent: 'center',
    alignItems: 'center',
  },
  chatInput: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 13,
    paddingVertical: 9,
    fontSize: 15,
    minHeight: 42,
    maxHeight: 100,
  },
  sendBtn: {
    borderRadius: 12,
    paddingHorizontal: 15,
    height: 42,
    justifyContent: 'center',
    alignItems: 'center',
  },
  hideKbBtn: {
    borderWidth: 1,
    borderRadius: 12,
    width: 38,
    height: 42,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
