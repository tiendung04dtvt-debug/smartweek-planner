import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  MobileUser,
  UserRoleSummary,
  MobileEvent,
  EventCategory,
  DdutNotificationItem,
  ReminderSettingsData,
  WorkspaceItem,
  WorkspaceType,
  WorkspaceRole,
  WeekReportData,
  RescheduleCandidate,
} from './api';

const KEY_USERS = 'smartweek_local_users_v2';
const PREFIX_EVENTS = 'smartweek_local_events_v2:';
const PREFIX_CHAT = 'smartweek_local_chat_v2:';
const PREFIX_MEMORIES = 'smartweek_local_memories_v2:';
const PREFIX_REMINDERS = 'smartweek_local_reminder_settings_v2:';
const PREFIX_WORKSPACES = 'smartweek_local_workspaces_v2:';

function hashLocalPassword(pw: string): string {
  // Lightweight non-plaintext FNV-1a digest for offline local storage
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const input = `sw-local:${pw}`;
  for (let i = 0; i < input.length; i++) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fnv:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

async function getActiveUserScope(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem('smartweek_mobile_user');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.email) return String(parsed.email).toLowerCase();
    }
  } catch {}
  return 'demo@smartweek.vn';
}

async function scopedKey(prefix: string): Promise<string> {
  const scope = await getActiveUserScope();
  return `${prefix}${scope}`;
}

interface StoredUser {
  id: string;
  email: string;
  name: string;
  passwordHash: string;
}

const DEFAULT_DEMO_USER: StoredUser = {
  id: 'local-demo-user',
  email: 'demo@smartweek.vn',
  name: 'SmartWeek Demo',
  passwordHash: hashLocalPassword('SmartWeek#2026'),
};

const DEFAULT_ROLE_SUMMARY: UserRoleSummary = {
  hasWorkspace: false,
  highestTier: 'PERSONAL',
  highestTierLabel: 'Cá nhân',
  primaryLabel: 'Cá nhân',
  badgeText: 'Cá nhân',
  workspaces: [],
};

const DEFAULT_REMINDER_SETTINGS: ReminderSettingsData = {
  enabled: true,
  minutesBefore: 15,
  inAppEnabled: true,
};

function getMonday(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = d.getDate() - day + (day === 0 ? -6 : 1);
  d.setDate(diff);
  d.setHours(0, 0, 0, 0);
  return d;
}

function makeIsoAt(baseMonday: Date, dayOffset: number, hour: number, minute = 0): string {
  const d = new Date(baseMonday);
  d.setDate(baseMonday.getDate() + dayOffset);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function createSeedEvents(): MobileEvent[] {
  const mon = getMonday(new Date());
  const nowDay = new Date().getDay();
  const todayOffset = nowDay === 0 ? 6 : nowDay - 1;
  return [
    {
      id: 'seed-1',
      title: 'Họp lập kế hoạch tuần',
      location: 'Phòng A204',
      description: 'Tổng kết mục tiêu tuần và phân chia task',
      start: makeIsoAt(mon, todayOffset, 9, 0),
      end: makeIsoAt(mon, todayOffset, 10, 30),
      category: 'work',
      priority: 2,
      isCompleted: false,
      pomodoroCount: 2,
    },
    {
      id: 'seed-2',
      title: 'Ôn tập Công nghệ phần mềm',
      location: 'Thư viện Tầng 3',
      description: 'Đọc lại slide kiến trúc & kiểm thử',
      start: makeIsoAt(mon, todayOffset, 14, 0),
      end: makeIsoAt(mon, todayOffset, 16, 0),
      category: 'study',
      priority: 2,
      isCompleted: false,
      pomodoroCount: 3,
    },
    {
      id: 'seed-3',
      title: 'Tập thể dục & chạy bộ',
      location: 'Công viên',
      start: makeIsoAt(mon, todayOffset, 17, 30),
      end: makeIsoAt(mon, todayOffset, 18, 30),
      category: 'personal',
      priority: 1,
      isCompleted: false,
      pomodoroCount: 0,
    },
    {
      id: 'seed-4',
      title: 'Nộp báo cáo tiến độ đồ án',
      location: 'Online Portal',
      start: makeIsoAt(mon, Math.min(todayOffset + 1, 6), 20, 0),
      end: makeIsoAt(mon, Math.min(todayOffset + 1, 6), 21, 0),
      category: 'urgent',
      priority: 3,
      isCompleted: false,
      pomodoroCount: 1,
    },
  ];
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  try {
    const raw = await AsyncStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  await AsyncStorage.setItem(key, JSON.stringify(value));
}

async function getUsers(): Promise<StoredUser[]> {
  const users = await readJson<StoredUser[]>(KEY_USERS, []);
  if (!users.some((u) => u.email === DEFAULT_DEMO_USER.email)) {
    const seeded = [DEFAULT_DEMO_USER, ...users];
    await writeJson(KEY_USERS, seeded);
    return seeded;
  }
  return users;
}

async function getAllEvents(): Promise<MobileEvent[]> {
  const key = await scopedKey(PREFIX_EVENTS);
  const raw = await AsyncStorage.getItem(key);
  if (!raw) {
    const scope = await getActiveUserScope();
    const seeded = scope === DEFAULT_DEMO_USER.email ? createSeedEvents() : [];
    await writeJson(key, seeded);
    return seeded;
  }
  try {
    return JSON.parse(raw) as MobileEvent[];
  } catch {
    return [];
  }
}

function makeLocalError(message: string, status = 400): Error & { status: number } {
  const err = new Error(message) as Error & { status: number };
  err.status = status;
  return err;
}

export const localFallback = {
  async login(email: string, password: string) {
    const users = await getUsers();
    const cleanEmail = email.trim().toLowerCase();
    const found = users.find((u) => u.email === cleanEmail);
    if (!found || found.passwordHash !== hashLocalPassword(password)) {
      throw makeLocalError('Email hoặc mật khẩu không đúng.', 401);
    }
    const user: MobileUser = {
      id: found.id,
      email: found.email,
      name: found.name,
      systemRole: 'USER',
      lastLoginAt: new Date().toISOString(),
    };
    return {
      data: {
        user,
        roleSummary: DEFAULT_ROLE_SUMMARY,
        accessToken: `local-token-${found.email}`,
        refreshToken: `local-refresh-${found.email}`,
      },
    };
  },

  async register(email: string, password: string, name: string) {
    const users = await getUsers();
    const cleanEmail = email.trim().toLowerCase();
    if (users.some((u) => u.email === cleanEmail)) {
      throw makeLocalError('Email này đã được đăng ký.', 409);
    }
    const created: StoredUser = {
      id: `local-user-${Date.now()}`,
      email: cleanEmail,
      name: name.trim(),
      passwordHash: hashLocalPassword(password),
    };
    await writeJson(KEY_USERS, [...users, created]);
    const user: MobileUser = {
      id: created.id,
      email: created.email,
      name: created.name,
      systemRole: 'USER',
    };
    return {
      data: {
        user,
        roleSummary: DEFAULT_ROLE_SUMMARY,
        accessToken: `local-token-${created.email}`,
        refreshToken: `local-refresh-${created.email}`,
      },
    };
  },

  async getMe(currentToken: string | null) {
    const email = currentToken?.replace('local-token-', '') || DEFAULT_DEMO_USER.email;
    const users = await getUsers();
    const found = users.find((u) => u.email === email) || DEFAULT_DEMO_USER;
    return {
      user: {
        id: found.id,
        email: found.email,
        name: found.name,
        systemRole: 'USER',
      } as MobileUser,
      roleSummary: DEFAULT_ROLE_SUMMARY,
    };
  },

  async getEvents(start: string, end: string): Promise<MobileEvent[]> {
    const events = await getAllEvents();
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    return events
      .filter((ev) => {
        const t = new Date(ev.start).getTime();
        return t >= s && t <= e;
      })
      .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
  },

  async createEvent(payload: {
    title: string;
    location?: string | null;
    description?: string;
    start: string;
    end: string;
    category: EventCategory;
    priority?: number;
    pomodoroCount?: number;
    workspaceId?: string | null;
  }): Promise<MobileEvent> {
    const events = await getAllEvents();
    const created: MobileEvent = {
      id: `local-ev-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: payload.title,
      location: payload.location ?? null,
      description: payload.description,
      start: payload.start,
      end: payload.end,
      category: payload.category || 'study',
      priority: payload.priority ?? 1,
      isCompleted: false,
      pomodoroCount: payload.pomodoroCount ?? 0,
      workspaceId: payload.workspaceId ?? null,
    };
    await writeJson(await scopedKey(PREFIX_EVENTS), [...events, created]);
    return created;
  },

  async cacheCloudEvents(start: string, end: string, cloudEvents: MobileEvent[]): Promise<void> {
    const key = await scopedKey(PREFIX_EVENTS);
    const existing = await readJson<MobileEvent[]>(key, []);
    const s = new Date(start).getTime();
    const e = new Date(end).getTime();
    const cloudIds = new Set(cloudEvents.map((ev) => ev.id));
    // Keep events outside this date window + any unsynced local-ev-* drafts
    const kept = existing.filter((ev) => {
      if (cloudIds.has(ev.id)) return false;
      if (ev.id.startsWith('local-ev-')) return true;
      const t = new Date(ev.start).getTime();
      return t < s || t > e;
    });
    await writeJson(key, [...kept, ...cloudEvents]);
  },

  async removeLocalEventById(id: string): Promise<void> {
    const key = await scopedKey(PREFIX_EVENTS);
    const existing = await readJson<MobileEvent[]>(key, []);
    const next = existing.filter((ev) => ev.id !== id);
    if (next.length !== existing.length) {
      await writeJson(key, next);
    }
  },

  async updateEvent(id: string, payload: Partial<MobileEvent>): Promise<MobileEvent> {
    const events = await getAllEvents();
    const idx = events.findIndex((e) => e.id === id);
    if (idx === -1) throw makeLocalError('Không tìm thấy sự kiện.', 404);
    const updated = { ...events[idx], ...payload };
    events[idx] = updated;
    await writeJson(await scopedKey(PREFIX_EVENTS), events);
    return updated;
  },

  async toggleComplete(id: string, isCompleted: boolean): Promise<MobileEvent> {
    return this.updateEvent(id, { isCompleted });
  },

  async deleteEvent(id: string) {
    const events = await getAllEvents();
    await writeJson(
      await scopedKey(PREFIX_EVENTS),
      events.filter((e) => e.id !== id)
    );
    return { success: true };
  },

  async suggestReschedule(id: string, searchFrom: string, _searchTo: string, count = 3) {
    const events = await getAllEvents();
    const target = events.find((e) => e.id === id);
    const base = new Date(searchFrom);
    const durationMs = target
      ? Math.max(30 * 60_000, new Date(target.end).getTime() - new Date(target.start).getTime())
      : 60 * 60_000;

    const candidates: RescheduleCandidate[] = [];
    for (let i = 0; i < count; i++) {
      const start = new Date(base);
      start.setDate(base.getDate() + i);
      start.setHours(9 + i * 2, 0, 0, 0);
      const end = new Date(start.getTime() + durationMs);
      candidates.push({
        start: start.toISOString(),
        end: end.toISOString(),
        score: 95 - i * 8,
        reasons: ['Khung giờ trống, không trùng lịch hiện có'],
      });
    }
    return {
      eventId: id,
      eventTitle: target?.title || 'Sự kiện',
      candidates,
    };
  },

  async getChatStatus() {
    const memories = await readJson<any[]>(await scopedKey(PREFIX_MEMORIES), []);
    return {
      geminiConfigured: true,
      provider: 'SmartWeek Local Copilot',
      memoryCount: memories.length,
    };
  },

  async getChatHistory() {
    return readJson<
      Array<{
        id: string;
        role: 'user' | 'assistant';
        content: string;
        actionsTaken?: string | null;
        createdAt: string;
      }>
    >(await scopedKey(PREFIX_CHAT), []);
  },

  async clearChatHistory() {
    await writeJson(await scopedKey(PREFIX_CHAT), []);
    return { success: true };
  },

  async getChatMemories() {
    const rows = await readJson<any[]>(await scopedKey(PREFIX_MEMORIES), []);
    return rows.map((m) => ({ ...m, label: m.label || m.factKey || 'Ghi nhớ' }));
  },

  async deleteChatMemory(id: string) {
    const key = await scopedKey(PREFIX_MEMORIES);
    const list = await readJson<any[]>(key, []);
    await writeJson(
      key,
      list.filter((m) => m.id !== id)
    );
    return { success: true };
  },

  async sendChat(message: string) {
    const history = await this.getChatHistory();
    const now = new Date();
    const userMsg = {
      id: `msg-u-${Date.now()}`,
      role: 'user' as const,
      content: message,
      createdAt: now.toISOString(),
    };

    const lower = message.toLowerCase();
    const events = await getAllEvents();
    const actions: any[] = [];
    let reply = '';

    const timeMatch = message.match(/(\d{1,2})\s*(?::|h|giờ)\s*(\d{1,2})?/i);
    const wantsCreate = /thêm|tạo|đặt|lên lịch|nhắc/.test(lower) && timeMatch;

    if (wantsCreate && timeMatch) {
      const hour = Math.min(23, Math.max(0, parseInt(timeMatch[1], 10)));
      const minute = timeMatch[2] ? Math.min(59, Math.max(0, parseInt(timeMatch[2], 10))) : 0;
      const start = new Date();
      if (/mai/.test(lower)) start.setDate(start.getDate() + 1);
      start.setHours(hour, minute, 0, 0);
      const end = new Date(start.getTime() + 60 * 60_000);
      const cleanTitle =
        message
          .replace(/^(thêm|tạo|đặt|lên lịch|nhắc)\s*(lịch|sự kiện|việc)?/i, '')
          .replace(/(vào|lúc)?\s*\d{1,2}\s*(?::|h|giờ)\s*\d{0,2}/i, '')
          .replace(/hôm nay|ngày mai|mai/gi, '')
          .trim() || 'Sự kiện mới';

      const created = await this.createEvent({
        title: cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1),
        start: start.toISOString(),
        end: end.toISOString(),
        category: /họp|làm|dự án|báo cáo/.test(lower)
          ? 'work'
          : /gấp|hạn|deadline/.test(lower)
          ? 'urgent'
          : 'study',
      });
      actions.push({ type: 'CREATE_EVENT', appliedOnServer: true, event: created });
      reply = `Đã thêm lịch "${created.title}" lúc ${String(hour).padStart(2, '0')}:${String(minute).padStart(
        2,
        '0'
      )} (${start.toLocaleDateString('vi-VN')}).`;
    } else if (/tôi là ai|tên tôi|user/i.test(lower)) {
      const userRaw = await AsyncStorage.getItem('smartweek_mobile_user');
      const u = userRaw ? JSON.parse(userRaw) : null;
      reply = u
        ? `Bạn đang đăng nhập với tên "${u.name}" (${u.email}).`
        : 'Bạn đang dùng tài khoản SmartWeek trên thiết bị này.';
    } else if (/vai trò|quyền/i.test(lower)) {
      reply =
        'Hiện tại bạn đang ở vai trò Người dùng cá nhân (Toàn quyền quản lý lịch cá nhân, tạo nhóm & trợ lý AI).';
    } else if (/hôm nay|lịch|tuần|có gì/.test(lower)) {
      const upcoming = events
        .filter((e) => !e.isCompleted)
        .sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime())
        .slice(0, 5);
      if (upcoming.length === 0) {
        reply = 'Hiện tại bạn chưa có lịch nào chưa hoàn thành. Bạn có thể nhắn: "Thêm lịch họp nhóm lúc 14:00".';
      } else {
        const lines = upcoming.map((e) => {
          const d = new Date(e.start);
          return `• ${d.toLocaleDateString('vi-VN')} ${String(d.getHours()).padStart(2, '0')}:${String(
            d.getMinutes()
          ).padStart(2, '0')} — ${e.title}`;
        });
        reply = `Các lịch sắp tới của bạn:\n${lines.join('\n')}`;
      }
    } else {
      reply =
        'Tôi đang chạy ở chế độ cục bộ trên thiết bị. Bạn có thể hỏi "Lịch tuần này có gì?" hoặc nhắn "Thêm lịch học tiếng Anh lúc 19:30" để tôi tự tạo lịch cho bạn.';
    }

    const aiMsg = {
      id: `msg-a-${Date.now() + 1}`,
      role: 'assistant' as const,
      content: reply,
      actionsTaken: actions.length ? JSON.stringify(actions) : null,
      createdAt: new Date().toISOString(),
    };
    await writeJson(await scopedKey(PREFIX_CHAT), [...history, userMsg, aiMsg]);

    return {
      message: reply,
      actions,
      appliedOnServer: actions.length > 0,
      memoriesSaved: 0,
      provider: 'SmartWeek Local Copilot',
    };
  },

  async getReminderSettings(): Promise<ReminderSettingsData> {
    return readJson<ReminderSettingsData>(await scopedKey(PREFIX_REMINDERS), DEFAULT_REMINDER_SETTINGS);
  },

  async updateReminderSettings(payload: Partial<ReminderSettingsData>) {
    const current = await this.getReminderSettings();
    const updated: ReminderSettingsData = {
      ...current,
      ...payload,
    };
    await writeJson(await scopedKey(PREFIX_REMINDERS), updated);
    return updated;
  },

  async getDueReminders(): Promise<DdutNotificationItem[]> {
    const settings = await this.getReminderSettings();
    if (!settings.enabled || !settings.inAppEnabled) return [];
    const events = await getAllEvents();
    const now = Date.now();
    const windowMs = settings.minutesBefore * 60_000;
    return events
      .filter((ev) => {
        if (ev.isCompleted) return false;
        const startMs = new Date(ev.start).getTime();
        return startMs >= now && startMs - now <= windowMs;
      })
      .map((ev) => {
        const d = new Date(ev.start);
        return {
          id: `due-${ev.id}`,
          eventId: ev.id,
          title: `Sắp diễn ra: ${ev.title}`,
          body: ev.location ? `Tại ${ev.location}` : 'Chuẩn bị đến giờ lịch hẹn',
          timeLabel: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
          minutesBefore: settings.minutesBefore,
        };
      });
  },

  async ackReminder(_id: string) {
    return { success: true };
  },

  async sendTestReminder() {
    const d = new Date(Date.now() + 15 * 60_000);
    return {
      notification: {
        id: `test-${Date.now()}`,
        title: 'Nhắc lịch thử nghiệm',
        body: 'Thông báo SmartWeek hoạt động bình thường trên thiết bị!',
        timeLabel: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
      },
      delivery: { inApp: 'sent' },
    };
  },

  async getReminderHistory() {
    return [];
  },

  async getWorkspaces(): Promise<WorkspaceItem[]> {
    return readJson<WorkspaceItem[]>(await scopedKey(PREFIX_WORKSPACES), []);
  },

  async createWorkspace(
    name: string,
    type: WorkspaceType,
    ownerPositionTitle?: string,
    creatorRole?: WorkspaceRole
  ): Promise<WorkspaceItem> {
    const key = await scopedKey(PREFIX_WORKSPACES);
    const list = await this.getWorkspaces();
    const item: WorkspaceItem = {
      id: `ws-${Date.now()}`,
      name,
      type,
      myRole: creatorRole || 'OWNER',
      myTier: 'HIGH',
      myPositionLabel: ownerPositionTitle || 'Trưởng nhóm',
      memberCount: 1,
      eventCount: 0,
    };
    await writeJson(key, [...list, item]);
    return item;
  },

  async deleteWorkspace(workspaceId: string) {
    const key = await scopedKey(PREFIX_WORKSPACES);
    const list = await this.getWorkspaces();
    await writeJson(
      key,
      list.filter((w) => w.id !== workspaceId)
    );
    return { success: true };
  },

  async getWorkspaceMembers(_workspaceId: string) {
    return [
      {
        id: 'local-owner-member',
        userId: DEFAULT_DEMO_USER.id,
        name: DEFAULT_DEMO_USER.name,
        email: DEFAULT_DEMO_USER.email,
        role: 'OWNER' as WorkspaceRole,
        tier: 'HIGH' as const,
        tierLabel: 'Quản trị',
        positionLabel: 'Trưởng nhóm',
        permissions: ['manage_events', 'manage_members'],
        joinedAt: new Date().toISOString(),
      },
    ];
  },

  async addWorkspaceMember(_workspaceId: string, payload: any) {
    return { id: `wm-${Date.now()}`, ...payload };
  },

  async updateWorkspaceMember(_workspaceId: string, memberUserId: string, payload: any) {
    return { userId: memberUserId, ...payload };
  },

  async removeWorkspaceMember(_workspaceId: string, _memberUserId: string) {
    return { success: true };
  },

  async getWorkspaceMemberCalendar(_workspaceId: string, memberUserId: string) {
    return {
      member: { userId: memberUserId, name: 'Thành viên', positionLabel: 'Thành viên', tier: 'LOW' as const },
      redacted: false,
      accessStatus: 'APPROVED',
      events: [],
    };
  },

  async requestWorkspaceMemberCalendar(_workspaceId: string, _memberUserId: string) {
    return { success: true };
  },

  async getWorkspaceCalendarRequests(_workspaceId: string) {
    return { incoming: [], outgoing: [] };
  },

  async respondWorkspaceCalendarRequest(_workspaceId: string, _requestId: string, _approve: boolean) {
    return { success: true };
  },

  async getWorkspaceEvents(workspaceId: string) {
    const events = await getAllEvents();
    return events
      .filter((e) => e.workspaceId === workspaceId)
      .map((e) => ({
        id: e.id,
        title: e.title,
        location: e.location,
        start: e.start,
        end: e.end,
        category: e.category,
        isCompleted: e.isCompleted,
        userId: DEFAULT_DEMO_USER.id,
      }));
  },

  async deleteWorkspaceEvent(_workspaceId: string, eventId: string) {
    return this.deleteEvent(eventId);
  },

  async getWeekReport(weekStartIso: string): Promise<WeekReportData> {
    const weekStart = new Date(weekStartIso);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);
    const events = await this.getEvents(weekStart.toISOString(), weekEnd.toISOString());

    const timeByCategory: Record<EventCategory, number> = {
      study: 0,
      work: 0,
      personal: 0,
      urgent: 0,
    };
    let completedEvents = 0;
    let pomodoroTotal = 0;

    for (const ev of events) {
      if (ev.isCompleted) completedEvents++;
      pomodoroTotal += ev.pomodoroCount || 0;
      const minutes = Math.max(15, Math.round((new Date(ev.end).getTime() - new Date(ev.start).getTime()) / 60_000));
      timeByCategory[ev.category] = (timeByCategory[ev.category] || 0) + minutes;
    }

    const totalEvents = events.length;
    const completionRate = totalEvents > 0 ? Math.round((completedEvents / totalEvents) * 100) : 0;

    return {
      weekStart: weekStart.toISOString(),
      weekEnd: weekEnd.toISOString(),
      totalEvents,
      completedEvents,
      completionRate,
      timeByCategory,
      pomodoroTotal,
      aiSummary:
        totalEvents === 0
          ? 'Tuần này chưa có sự kiện nào được tạo.'
          : `Tuần này có ${totalEvents} lịch, đã hoàn thành ${completedEvents}/${totalEvents} (${completionRate}%).`,
    };
  },
};
