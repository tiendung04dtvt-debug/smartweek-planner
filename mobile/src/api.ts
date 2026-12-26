import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { localFallback } from './localFallback';
import {
  enqueueOfflineComplete,
  enqueueOfflineCreate,
  enqueueOfflineDelete,
  enqueueOfflineUpdate,
  getPendingSyncCount,
  readOfflineQueue,
  refreshPendingSyncCount,
  subscribePendingSyncCount,
  writeOfflineQueue,
} from './offlineSync';

export { getPendingSyncCount, refreshPendingSyncCount, subscribePendingSyncCount };

const STORAGE_TOKEN = 'smartweek_mobile_token';
const STORAGE_REFRESH = 'smartweek_mobile_refresh';
const STORAGE_USER = 'smartweek_mobile_user';
const STORAGE_API_URL = 'smartweek_mobile_api_url';
const STORAGE_THEME = 'smartweek_mobile_theme';

function detectDefaultApiUrl(): string {
  if (Platform.OS === 'web' && typeof window !== 'undefined' && window.location?.hostname) {
    const host = window.location.hostname;
    if (host === 'localhost' || host === '127.0.0.1') {
      return `http://${host}:3000/api`;
    }
    return `${window.location.origin}/api`;
  }
  return 'https://smartweek-vn.vercel.app/api';
}

export const DEFAULT_API_URL = detectDefaultApiUrl();

let cachedApiUrl = DEFAULT_API_URL;
let cachedToken: string | null = null;
let cachedRefresh: string | null = null;
let refreshInFlight: Promise<string | null> | null = null;

export type ConnectionMode = 'cloud' | 'offline';
let currentConnectionMode: ConnectionMode = 'cloud';
const modeListeners = new Set<(mode: ConnectionMode) => void>();

function setConnectionMode(mode: ConnectionMode) {
  if (currentConnectionMode === mode) return;
  currentConnectionMode = mode;
  modeListeners.forEach((fn) => fn(mode));
}

export function getConnectionMode(): ConnectionMode {
  return currentConnectionMode;
}

export function subscribeConnectionMode(listener: (mode: ConnectionMode) => void): () => void {
  modeListeners.add(listener);
  listener(currentConnectionMode);
  return () => {
    modeListeners.delete(listener);
  };
}

function decodeBase64(input: string): string {
  if (typeof globalThis.atob === 'function') {
    return globalThis.atob(input);
  }
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let output = '';
  let i = 0;
  while (i < input.length) {
    const enc1 = chars.indexOf(input.charAt(i++));
    const enc2 = chars.indexOf(input.charAt(i++));
    const enc3 = chars.indexOf(input.charAt(i++));
    const enc4 = chars.indexOf(input.charAt(i++));
    const chr1 = (enc1 << 2) | (enc2 >> 4);
    const chr2 = ((enc2 & 15) << 4) | (enc3 >> 2);
    const chr3 = ((enc3 & 3) << 6) | enc4;
    output += String.fromCharCode(chr1);
    if (enc3 !== 64) output += String.fromCharCode(chr2);
    if (enc4 !== 64) output += String.fromCharCode(chr3);
  }
  return output;
}

function isJwtExpiringSoon(token: string | null, bufferSeconds = 45): boolean {
  if (!token) return true;
  if (token.startsWith('local-token-')) return false;
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return true;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const payload = JSON.parse(decodeBase64(padded)) as { exp?: number };
    if (!payload.exp) return false;
    return payload.exp * 1000 <= Date.now() + bufferSeconds * 1000;
  } catch {
    return true;
  }
}

export interface MobileUser {
  id: string;
  email: string;
  name: string;
  systemRole?: string;
  lastLoginAt?: string | null;
}

export type RoleTier = 'HIGH' | 'MEDIUM' | 'LOW';
export type WorkspaceType = 'FAMILY' | 'COMPANY' | 'GROUP';
export type WorkspaceRole = 'OWNER' | 'ADMIN' | 'MANAGER' | 'MEMBER';

export interface WorkspaceTierPreset {
  tier: RoleTier;
  tierLabel: string;
  role: WorkspaceRole;
  ownerLabel: string;
  defaultLabel: string;
}

export interface WorkspaceRoleDetail {
  workspaceId: string;
  workspaceName: string;
  workspaceType: WorkspaceType;
  workspaceTypeLabel: string;
  role: WorkspaceRole;
  tier: RoleTier;
  tierLabel: string;
  positionLabel: string;
  permissions: string[];
}

export interface UserRoleSummary {
  hasWorkspace: boolean;
  highestTier: RoleTier | 'PERSONAL';
  highestTierLabel: string;
  primaryLabel: string;
  badgeText: string;
  workspaces: WorkspaceRoleDetail[];
}

export interface WorkspaceMemberDetail {
  userId: string;
  name: string;
  email: string;
  lastLoginAt?: string | null;
  role: WorkspaceRole;
  tier: RoleTier;
  tierLabel: string;
  positionLabel: string;
  permissions: string[];
  joinedAt: string;
}

export interface UserMemoryItem {
  id: string;
  category: string;
  factKey: string;
  factValue: string;
  label: string;
  sourceText?: string | null;
  updatedAt: string;
}

export type EventCategory = 'study' | 'work' | 'personal' | 'urgent';

export interface MobileEvent {
  id: string;
  title: string;
  description?: string | null;
  location?: string | null;
  start: string;
  end: string;
  category: EventCategory;
  priority: number;
  isCompleted: boolean;
  pomodoroCount: number;
  workspaceId?: string | null;
}

export interface RescheduleCandidate {
  start: string;
  end: string;
  score: number;
  reasons: string[];
}

export type ImportMode = 'smart_resolve' | 'auto_plan' | 'keep_original';

export interface AnalyzedImportEvent {
  tempId: string;
  title: string;
  start: string;
  end: string;
  dateVN: string;
  timeVN: string;
  category: EventCategory;
  location: string | null;
  description: string | null;
  priority: number;
  pomodoroCount: number;
  isAutoAdded: boolean;
  aiReason: string | null;
  sourceDateText?: string | null;
  sourceTimeText?: string | null;
  isPast?: boolean;
  daysAgo?: number;
  isDuplicate: boolean;
  conflicts: Array<{ title: string; timeVN: string; source: 'existing' | 'batch' }>;
  suggestedStart: string | null;
  suggestedEnd: string | null;
  suggestedDateVN: string | null;
  suggestedTimeVN: string | null;
  suggestionReason: string | null;
  useSuggestionByDefault: boolean;
}

export interface NeedsClarificationItem {
  tempId: string;
  title: string;
  location: string | null;
  category: EventCategory;
  rawDateText: string | null;
  rawTimeText: string | null;
  missingFields: Array<'date' | 'time'>;
  reason: string;
}

export interface SmartImportAnalysis {
  summary: string;
  insights: string[];
  ocrPreview?: string | null;
  overloadedDays: Array<{ dateVN: string; totalHours: number; eventCount: number; advice: string }>;
  sourceType: 'image' | 'pdf' | 'xlsx' | 'ics' | 'csv' | 'text';
  mode: ImportMode;
  provider: string;
  model: string;
  stats: {
    total: number;
    conflicts: number;
    duplicates: number;
    autoAdded: number;
    past?: number;
    missingTime?: number;
  };
  items: AnalyzedImportEvent[];
  needsClarification?: NeedsClarificationItem[];
}

export interface DdutNotificationItem {
  id: string;
  eventId?: string;
  title: string;
  body: string;
  timeLabel: string;
  startLabel?: string;
  minutesBefore?: number;
}

export interface ReminderSettingsData {
  enabled: boolean;
  minutesBefore: number;
  inAppEnabled: boolean;
}

/**
 * SmartWeek email helper:
 * - Typing "abcdef@" auto-expands to "abcdef@smartweek.vn"
 * - Submitting "abcdef" (no @) auto-normalizes to "abcdef@smartweek.vn"
 */
export function handleSmartEmailChange(next: string, prev: string): string {
  if (next.endsWith('@') && next.length > prev.length && !prev.includes('@') && next.length > 1) {
    return `${next}smartweek.vn`;
  }
  return next;
}

export function normalizeSmartEmail(raw: string): string {
  const clean = raw.trim().toLowerCase();
  if (!clean) return '';
  if (clean.endsWith('@')) return `${clean}smartweek.vn`;
  if (!clean.includes('@')) return `${clean}@smartweek.vn`;
  return clean;
}

export interface WorkspaceItem {
  id: string;
  name: string;
  type: WorkspaceType;
  typeLabel?: string;
  memberCount?: number;
  eventCount?: number;
  myRole: WorkspaceRole;
  myTier?: RoleTier;
  myTierLabel?: string;
  myPositionLabel?: string;
  myPermissions?: string[];
  tierPresets?: WorkspaceTierPreset[];
}

export interface WorkspaceEventItem {
  id: string;
  title: string;
  location?: string | null;
  start: string;
  end: string;
  category: EventCategory;
  isCompleted: boolean;
  userId: string;
}

export interface WeekReportData {
  weekStart: string;
  weekEnd: string;
  totalEvents: number;
  completedEvents: number;
  completionRate: number;
  timeByCategory: Record<EventCategory, number>;
  pomodoroTotal: number;
  aiSummary: string;
}

export async function loadSavedTheme(): Promise<'light' | 'dark'> {
  const v = await AsyncStorage.getItem(STORAGE_THEME);
  return v === 'dark' ? 'dark' : 'light';
}

export async function saveTheme(mode: 'light' | 'dark') {
  await AsyncStorage.setItem(STORAGE_THEME, mode);
}

export async function hydrateSession(): Promise<{
  token: string | null;
  user: MobileUser | null;
  apiUrl: string;
  theme: 'light' | 'dark';
}> {
  const [token, refresh, userRaw, savedUrl, savedTheme] = await Promise.all([
    AsyncStorage.getItem(STORAGE_TOKEN),
    AsyncStorage.getItem(STORAGE_REFRESH),
    AsyncStorage.getItem(STORAGE_USER),
    AsyncStorage.getItem(STORAGE_API_URL),
    AsyncStorage.getItem(STORAGE_THEME),
  ]);
  cachedToken = token;
  cachedRefresh = refresh;

  const isStaleRemoteWebUrl =
    Platform.OS === 'web' &&
    typeof window !== 'undefined' &&
    window.location?.hostname !== 'localhost' &&
    window.location?.hostname !== '127.0.0.1' &&
    Boolean(savedUrl) &&
    savedUrl !== DEFAULT_API_URL;

  const isStaleLocalhost =
    Platform.OS !== 'web' &&
    savedUrl &&
    /\/\/(localhost|127\.0\.0\.1)\b/i.test(savedUrl) &&
    !/\/\/(localhost|127\.0\.0\.1)\b/i.test(DEFAULT_API_URL);

  if (isStaleRemoteWebUrl) {
    await AsyncStorage.removeItem(STORAGE_API_URL).catch(() => {});
  }

  cachedApiUrl = savedUrl && !isStaleLocalhost && !isStaleRemoteWebUrl ? savedUrl : DEFAULT_API_URL;
  setConnectionMode(cachedToken?.startsWith('local-token-') ? 'offline' : 'cloud');

  let user: MobileUser | null = null;
  if (userRaw) {
    try {
      user = JSON.parse(userRaw);
    } catch {
      user = null;
    }
  }

  // Proactively refresh expired access token ONCE before UI mounts so zero startup 401s occur
  if (user && isJwtExpiringSoon(cachedToken)) {
    const refreshed = await tryRefreshToken();
    if (!refreshed) {
      await clearSession();
      user = null;
    }
  }

  return {
    token: cachedToken,
    user,
    apiUrl: cachedApiUrl,
    theme: savedTheme === 'dark' ? 'dark' : 'light',
  };
}

export async function saveSession(user: MobileUser, token: string, refreshToken?: string | null) {
  cachedToken = token;
  cachedRefresh = refreshToken || null;
  await Promise.all([
    AsyncStorage.setItem(STORAGE_TOKEN, token),
    refreshToken ? AsyncStorage.setItem(STORAGE_REFRESH, refreshToken) : AsyncStorage.removeItem(STORAGE_REFRESH),
    AsyncStorage.setItem(STORAGE_USER, JSON.stringify(user)),
  ]);
}

export async function clearSession() {
  cachedToken = null;
  cachedRefresh = null;
  await Promise.all([
    AsyncStorage.removeItem(STORAGE_TOKEN),
    AsyncStorage.removeItem(STORAGE_REFRESH),
    AsyncStorage.removeItem(STORAGE_USER),
  ]);
}

async function tryRefreshToken(): Promise<string | null> {
  if (!cachedRefresh) return null;
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${cachedApiUrl}/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: cachedRefresh }),
      });
      if (!res.ok) return null;
      const json = await res.json();
      const newAccess = json?.data?.accessToken as string | undefined;
      const newRefresh = json?.data?.refreshToken as string | undefined;
      if (newAccess) {
        cachedToken = newAccess;
        await AsyncStorage.setItem(STORAGE_TOKEN, newAccess);
        if (newRefresh) {
          cachedRefresh = newRefresh;
          await AsyncStorage.setItem(STORAGE_REFRESH, newRefresh);
        }
        return newAccess;
      }
      return null;
    } catch {
      return null;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

async function request<T>(path: string, init: RequestInit = {}, retryCount = 0): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const headers: Record<string, string> = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...((init.headers as Record<string, string>) || {}),
  };
  if (cachedToken) headers.Authorization = `Bearer ${cachedToken}`;

  let res: Response;
  try {
    res = await fetch(`${cachedApiUrl}${path}`, { ...init, headers });
  } catch (netErr) {
    // 2-step retry for iPhone 5G cellular handovers & wake-from-background socket drops
    if (retryCount < 2) {
      await new Promise((r) => setTimeout(r, retryCount === 0 ? 550 : 1200));
      return request<T>(path, init, retryCount + 1);
    }
    throw netErr;
  }

  if (res.status === 401 && retryCount === 0 && !path.startsWith('/auth/')) {
    const fresh = await tryRefreshToken();
    if (fresh) return request<T>(path, init, 2);
  }

  const text = await res.text();
  let json: any = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { message: text };
  }
  if (!res.ok) {
    const err = new Error(json?.error || json?.message || `HTTP ${res.status}`) as Error & {
      code?: string;
      status?: number;
    };
    err.code = typeof json?.error === 'string' ? json.error : undefined;
    err.status = res.status;
    throw err;
  }
  return json as T;
}

function shouldUseLocalOnly(): boolean {
  if (cachedToken?.startsWith('local-token-')) return true;
  return false;
}

export function isLocalOnlySession(): boolean {
  return shouldUseLocalOnly();
}

export async function probeCloudHealth(): Promise<boolean> {
  try {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;
    const res = await fetch(`${cachedApiUrl}/health?_t=${Date.now()}`, {
      method: 'GET',
      cache: 'no-store',
      ...(controller ? { signal: controller.signal } : {}),
    });
    if (timer) clearTimeout(timer);
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    const ok = Boolean(data?.status === 'ok' && data?.dbConnected);
    if (ok && !shouldUseLocalOnly()) {
      setConnectionMode('cloud');
    }
    return ok;
  } catch {
    return false;
  }
}

async function withFallback<T>(remote: () => Promise<T>, local: () => Promise<T>): Promise<T> {
  if (shouldUseLocalOnly()) {
    setConnectionMode('offline');
    return local();
  }
  try {
    const result = await remote();
    setConnectionMode('cloud');
    return result;
  } catch (err: any) {
    if (!err?.status || err.status === 503) {
      setConnectionMode('offline');
      return local();
    }
    throw err;
  }
}

let syncQueueInFlight: Promise<{ synced: number; remaining: number }> | null = null;

/**
 * Replays queued offline event mutations (create/update/complete/delete) to Neon PostgreSQL
 * once connectivity and a real JWT session are available.
 */
export async function flushOfflineEventQueue(): Promise<{ synced: number; remaining: number }> {
  if (syncQueueInFlight) return syncQueueInFlight;

  syncQueueInFlight = (async () => {
    if (!cachedToken || shouldUseLocalOnly()) {
      const remaining = await refreshPendingSyncCount();
      return { synced: 0, remaining };
    }
    const ops = await readOfflineQueue();
    if (ops.length === 0) {
      await refreshPendingSyncCount();
      return { synced: 0, remaining: 0 };
    }

    const remaining = [...ops];
    const localIdMap = new Map<string, string>();
    let synced = 0;

    while (remaining.length > 0) {
      const op = remaining[0];
      try {
        if (op.type === 'create') {
          const res = await request<{ data: MobileEvent }>('/events', {
            method: 'POST',
            body: JSON.stringify(op.payload),
          });
          localIdMap.set(op.localId, res.data.id);
          await localFallback.removeLocalEventById(op.localId).catch(() => {});
          remaining.shift();
          await writeOfflineQueue(remaining);
          synced++;
        } else if (op.type === 'update') {
          const targetId = localIdMap.get(op.eventId) || op.eventId;
          if (!targetId.startsWith('local-ev-')) {
            await request<{ data: MobileEvent }>(`/events/${targetId}`, {
              method: 'PATCH',
              body: JSON.stringify(op.payload),
            });
            synced++;
          }
          remaining.shift();
          await writeOfflineQueue(remaining);
        } else if (op.type === 'complete') {
          const targetId = localIdMap.get(op.eventId) || op.eventId;
          if (!targetId.startsWith('local-ev-')) {
            await request<{ data: MobileEvent }>(`/events/${targetId}/complete`, {
              method: 'PATCH',
              body: JSON.stringify({ isCompleted: op.isCompleted }),
            });
            synced++;
          }
          remaining.shift();
          await writeOfflineQueue(remaining);
        } else if (op.type === 'delete') {
          const targetId = localIdMap.get(op.eventId) || op.eventId;
          if (!targetId.startsWith('local-ev-')) {
            await request(`/events/${targetId}`, { method: 'DELETE' });
            synced++;
          }
          remaining.shift();
          await writeOfflineQueue(remaining);
        }
      } catch (err: any) {
        const status = err?.status;
        if (!status || status === 503 || status === 401 || status >= 500) {
          if (!status || status === 503) setConnectionMode('offline');
          break;
        }
        // Permanently invalid (400) or already removed on server (404) -> drop so queue never deadlocks
        remaining.shift();
        await writeOfflineQueue(remaining);
      }
    }

    if (synced > 0) setConnectionMode('cloud');
    return { synced, remaining: remaining.length };
  })().finally(() => {
    syncQueueInFlight = null;
  });

  return syncQueueInFlight;
}

export const mobileApi = {
  // ─── Auth ──────────────────────────────────────────────────────
  login: (email: string, password: string) =>
    withFallback(
      () =>
        request<{
          data: { user: MobileUser; roleSummary?: UserRoleSummary; accessToken: string; refreshToken: string };
        }>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        }),
      () => localFallback.login(email, password)
    ),

  register: (email: string, password: string, name: string) =>
    withFallback(
      () =>
        request<{
          data: { user: MobileUser; roleSummary?: UserRoleSummary; accessToken: string; refreshToken: string };
        }>('/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, name }),
        }),
      () => localFallback.register(email, password, name)
    ),

  getMe: () =>
    withFallback(
      async () => {
        const res = await request<{ data: { user: MobileUser; roleSummary: UserRoleSummary } }>('/auth/me');
        return res.data;
      },
      () => localFallback.getMe(cachedToken)
    ),

  // ─── Events + Smart Reschedule ─────────────────────────────────
  getEvents: (start: string, end: string) =>
    withFallback(
      async () => {
        await flushOfflineEventQueue().catch(() => {});
        const qs = `?start=${encodeURIComponent(start)}&end=${encodeURIComponent(end)}`;
        const res = await request<{ data: MobileEvent[] }>(`/events${qs}`);
        void localFallback.cacheCloudEvents(start, end, res.data).catch(() => {});
        return res.data;
      },
      () => localFallback.getEvents(start, end)
    ),

  createEvent: (payload: {
    title: string;
    location?: string | null;
    description?: string;
    start: string;
    end: string;
    category: EventCategory;
    priority?: number;
    pomodoroCount?: number;
    workspaceId?: string | null;
  }) =>
    withFallback(
      async () => {
        const res = await request<{ data: MobileEvent }>('/events', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      async () => {
        const created = await localFallback.createEvent(payload);
        await enqueueOfflineCreate(created.id, payload);
        return created;
      }
    ),

  updateEvent: (id: string, payload: Partial<MobileEvent>) => {
    if (id.startsWith('local-ev-')) {
      return (async () => {
        const updated = await localFallback.updateEvent(id, payload);
        await enqueueOfflineUpdate(id, payload);
        if (!shouldUseLocalOnly()) void flushOfflineEventQueue().catch(() => {});
        return updated;
      })();
    }
    return withFallback(
      async () => {
        const res = await request<{ data: MobileEvent }>(`/events/${id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      async () => {
        const updated = await localFallback.updateEvent(id, payload);
        await enqueueOfflineUpdate(id, payload);
        return updated;
      }
    );
  },

  toggleComplete: (id: string, isCompleted: boolean) => {
    if (id.startsWith('local-ev-')) {
      return (async () => {
        const updated = await localFallback.toggleComplete(id, isCompleted);
        await enqueueOfflineComplete(id, isCompleted);
        if (!shouldUseLocalOnly()) void flushOfflineEventQueue().catch(() => {});
        return updated;
      })();
    }
    return withFallback(
      async () => {
        const res = await request<{ data: MobileEvent }>(`/events/${id}/complete`, {
          method: 'PATCH',
          body: JSON.stringify({ isCompleted }),
        });
        return res.data;
      },
      async () => {
        const updated = await localFallback.toggleComplete(id, isCompleted);
        await enqueueOfflineComplete(id, isCompleted);
        return updated;
      }
    );
  },

  deleteEvent: (id: string) => {
    if (id.startsWith('local-ev-')) {
      return (async () => {
        const res = await localFallback.deleteEvent(id);
        await enqueueOfflineDelete(id);
        return res;
      })();
    }
    return withFallback(
      () => request(`/events/${id}`, { method: 'DELETE' }),
      async () => {
        const res = await localFallback.deleteEvent(id);
        await enqueueOfflineDelete(id);
        return res;
      }
    );
  },

  suggestReschedule: (id: string, searchFrom: string, searchTo: string, count = 3) =>
    withFallback(
      async () => {
        const res = await request<{
          data: { eventId: string; eventTitle: string; candidates: RescheduleCandidate[] };
        }>(`/events/${id}/suggest-reschedule`, {
          method: 'POST',
          body: JSON.stringify({ searchFrom, searchTo, count }),
        });
        return res.data;
      },
      () => localFallback.suggestReschedule(id, searchFrom, searchTo, count)
    ),

  // ─── Chat AI + Long-Term Memory ────────────────────────────────
  getChatStatus: () =>
    withFallback(
      async () => {
        const res = await request<{
          data: { geminiConfigured: boolean; provider: string; memoryCount?: number };
        }>('/chat/status');
        return res.data;
      },
      () => localFallback.getChatStatus()
    ),

  sendChat: (message: string) =>
    withFallback(
      async () => {
        const res = await request<{
          data: {
            message: string;
            actions?: any[];
            appliedOnServer?: boolean;
            memoriesSaved?: number;
            provider?: string;
            model?: string;
          };
        }>('/chat/message', {
          method: 'POST',
          body: JSON.stringify({ message }),
        });
        return res.data;
      },
      () => localFallback.sendChat(message)
    ),

  transcribeVoice: async (blob: Blob, mimeType: string) => {
    if (shouldUseLocalOnly()) {
      throw new Error('Nhận diện giọng nói AI cần kết nối mạng (Cloud).');
    }
    const baseMime = (mimeType || blob.type || 'audio/webm').split(';')[0].trim().toLowerCase();
    const ext = baseMime.includes('mp4') || baseMime.includes('m4a') || baseMime.includes('aac')
      ? 'm4a'
      : baseMime.includes('ogg')
        ? 'ogg'
        : baseMime.includes('wav')
          ? 'wav'
          : 'webm';
    const form = new FormData();
    form.append('file', blob, `voice.${ext}`);
    form.append('mimeType', baseMime);
    const res = await request<{ data: { text: string; provider?: string; model?: string } }>(
      '/chat/transcribe',
      {
        method: 'POST',
        body: form,
      }
    );
    setConnectionMode('cloud');
    return res.data;
  },

  getChatHistory: () =>
    withFallback(
      async () => {
        const res = await request<{
          data: Array<{
            id: string;
            role: 'user' | 'assistant';
            content: string;
            actionsTaken?: string | null;
            createdAt: string;
          }>;
        }>('/chat/history');
        return res.data;
      },
      () => localFallback.getChatHistory()
    ),

  clearChatHistory: () =>
    withFallback(
      () => request('/chat/history', { method: 'DELETE' }),
      () => localFallback.clearChatHistory()
    ),

  getChatMemories: () =>
    withFallback(
      async () => {
        const res = await request<{ data: UserMemoryItem[] }>('/chat/memories');
        return res.data;
      },
      () => localFallback.getChatMemories()
    ),

  deleteChatMemory: (id: string) =>
    withFallback(
      () => request(`/chat/memories/${id}`, { method: 'DELETE' }),
      () => localFallback.deleteChatMemory(id)
    ),

  // ─── Reminders (App / Telegram / Zalo) ─────────────────────────
  getReminderSettings: () =>
    withFallback(
      async () => {
        const res = await request<{ data: ReminderSettingsData }>('/reminders/settings');
        return res.data;
      },
      () => localFallback.getReminderSettings()
    ),

  updateReminderSettings: (payload: {
    enabled: boolean;
    minutesBefore: number;
    inAppEnabled: boolean;
  }) =>
    withFallback(
      async () => {
        const res = await request<{ data: any }>('/reminders/settings', {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      () => localFallback.updateReminderSettings(payload)
    ),

  getDueReminders: () =>
    withFallback(
      async () => {
        const res = await request<{ data: DdutNotificationItem[] }>('/reminders/due');
        return res.data;
      },
      () => localFallback.getDueReminders()
    ),

  ackReminder: (id: string) =>
    withFallback(
      () => request(`/reminders/${id}/ack`, { method: 'POST' }),
      () => localFallback.ackReminder(id)
    ),

  sendTestReminder: () =>
    withFallback(
      async () => {
        const res = await request<{
          data: { notification: DdutNotificationItem; delivery: Record<string, string> };
        }>('/reminders/test', { method: 'POST' });
        return res.data;
      },
      () => localFallback.sendTestReminder()
    ),

  getReminderHistory: () =>
    withFallback(
      async () => {
        const res = await request<{
          data: Array<{
            id: string;
            channel: string;
            status: string;
            remindAt: string;
            event?: { title: string; start: string; location?: string | null };
          }>;
        }>('/reminders');
        return res.data;
      },
      () => localFallback.getReminderHistory()
    ),

  // ─── Workspaces (3-Tier RBAC) ──────────────────────────────────
  getWorkspaces: () =>
    withFallback(
      async () => {
        const res = await request<{ data: WorkspaceItem[] }>('/workspaces');
        return res.data;
      },
      () => localFallback.getWorkspaces()
    ),

  createWorkspace: (
    name: string,
    type: WorkspaceType,
    ownerPositionTitle?: string,
    creatorRole?: WorkspaceRole
  ) =>
    withFallback(
      async () => {
        const res = await request<{ data: WorkspaceItem }>('/workspaces', {
          method: 'POST',
          body: JSON.stringify({
            name,
            type,
            ...(creatorRole ? { creatorRole } : {}),
            ...(ownerPositionTitle ? { ownerPositionTitle } : {}),
          }),
        });
        return res.data;
      },
      () => localFallback.createWorkspace(name, type, ownerPositionTitle, creatorRole)
    ),

  deleteWorkspaceEvent: (workspaceId: string, eventId: string) =>
    withFallback(
      () => request(`/workspaces/${workspaceId}/events/${eventId}`, { method: 'DELETE' }),
      () => localFallback.deleteWorkspaceEvent(workspaceId, eventId)
    ),

  getWorkspaceMembers: (workspaceId: string) =>
    withFallback(
      async () => {
        const res = await request<{ data: WorkspaceMemberDetail[] }>(`/workspaces/${workspaceId}/members`);
        return res.data;
      },
      () => localFallback.getWorkspaceMembers(workspaceId)
    ),

  addWorkspaceMember: (
    workspaceId: string,
    payload: { email: string; role?: Exclude<WorkspaceRole, 'OWNER'>; tier?: RoleTier; positionTitle?: string }
  ) =>
    withFallback(
      async () => {
        const res = await request<{ data: any }>(`/workspaces/${workspaceId}/members`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      () => localFallback.addWorkspaceMember(workspaceId, payload)
    ),

  updateWorkspaceMember: (
    workspaceId: string,
    memberUserId: string,
    payload: { role?: Exclude<WorkspaceRole, 'OWNER'>; tier?: RoleTier; positionTitle?: string | null }
  ) =>
    withFallback(
      async () => {
        const res = await request<{ data: any }>(`/workspaces/${workspaceId}/members/${memberUserId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        return res.data;
      },
      () => localFallback.updateWorkspaceMember(workspaceId, memberUserId, payload)
    ),

  removeWorkspaceMember: (workspaceId: string, memberUserId: string) =>
    withFallback(
      () => request(`/workspaces/${workspaceId}/members/${memberUserId}`, { method: 'DELETE' }),
      () => localFallback.removeWorkspaceMember(workspaceId, memberUserId)
    ),

  getWorkspaceMemberCalendar: (workspaceId: string, memberUserId: string) =>
    withFallback(
      async () => {
        const res = await request<{
          data: {
            member: { userId: string; name: string; positionLabel: string; tier: RoleTier };
            redacted: boolean;
            accessStatus?: string;
            events: MobileEvent[];
          };
        }>(`/workspaces/${workspaceId}/members/${memberUserId}/calendar`);
        return res.data;
      },
      () => localFallback.getWorkspaceMemberCalendar(workspaceId, memberUserId)
    ),

  requestWorkspaceMemberCalendar: (workspaceId: string, memberUserId: string) =>
    withFallback(
      () =>
        request(`/workspaces/${workspaceId}/members/${memberUserId}/request-calendar`, {
          method: 'POST',
        }),
      () => localFallback.requestWorkspaceMemberCalendar(workspaceId, memberUserId)
    ),

  getWorkspaceCalendarRequests: (workspaceId: string) =>
    withFallback(
      async () => {
        const res = await request<{
          data: {
            incoming: Array<{
              id: string;
              requesterId: string;
              requesterName: string;
              requesterEmail: string;
              requesterPosition: string;
              status: string;
            }>;
            outgoing: Array<{ id: string; targetId: string; status: string }>;
          };
        }>(`/workspaces/${workspaceId}/calendar-requests`);
        return res.data;
      },
      () => localFallback.getWorkspaceCalendarRequests(workspaceId)
    ),

  respondWorkspaceCalendarRequest: (workspaceId: string, requestId: string, approve: boolean) =>
    withFallback(
      () =>
        request(`/workspaces/${workspaceId}/calendar-requests/${requestId}/respond`, {
          method: 'POST',
          body: JSON.stringify({ approve }),
        }),
      () => localFallback.respondWorkspaceCalendarRequest(workspaceId, requestId, approve)
    ),

  getWorkspaceEvents: (workspaceId: string) =>
    withFallback(
      async () => {
        const res = await request<{ data: WorkspaceEventItem[] }>(`/workspaces/${workspaceId}/events`);
        return res.data;
      },
      () => localFallback.getWorkspaceEvents(workspaceId)
    ),

  deleteWorkspace: (workspaceId: string) =>
    withFallback(
      () => request(`/workspaces/${workspaceId}`, { method: 'DELETE' }),
      () => localFallback.deleteWorkspace(workspaceId)
    ),

  // ─── Smart AI Schedule Import & Bulk Commit ────────────────────
  analyzeImportSchedule: async (params: {
    file?: { blob: Blob; name: string } | null;
    rawText?: string;
    userInstruction?: string;
    mode: ImportMode;
    targetWeekStart?: string;
  }): Promise<SmartImportAnalysis> => {
    if (shouldUseLocalOnly()) {
      throw new Error('Tính năng AI Nhập & Tối ưu lịch thông minh cần kết nối mạng (Cloud).');
    }
    let body: FormData | string;
    if (params.file) {
      const form = new FormData();
      form.append('file', params.file.blob, params.file.name);
      if (params.rawText) form.append('rawText', params.rawText);
      if (params.userInstruction) form.append('userInstruction', params.userInstruction);
      form.append('mode', params.mode);
      if (params.targetWeekStart) form.append('targetWeekStart', params.targetWeekStart);
      body = form;
    } else {
      body = JSON.stringify({
        rawText: params.rawText || '',
        userInstruction: params.userInstruction || '',
        mode: params.mode,
        targetWeekStart: params.targetWeekStart || '',
      });
    }
    const res = await request<{ data: SmartImportAnalysis }>('/import/analyze', {
      method: 'POST',
      body,
    });
    setConnectionMode('cloud');
    return res.data;
  },

  commitImportedEvents: (
    events: Array<{
      title: string;
      location?: string | null;
      description?: string | null;
      start: string;
      end: string;
      category: EventCategory;
      priority?: number;
      pomodoroCount?: number;
      workspaceId?: string | null;
    }>,
    skipDuplicates = true
  ) =>
    withFallback(
      async () => {
        const res = await request<{
          data: { createdCount: number; skippedDuplicates: number; events: MobileEvent[] };
        }>('/import/commit', {
          method: 'POST',
          body: JSON.stringify({ events, skipDuplicates }),
        });
        return res.data;
      },
      async () => {
        const createdList: MobileEvent[] = [];
        for (const ev of events) {
          const payload = {
            title: ev.title,
            location: ev.location ?? null,
            description: ev.description || undefined,
            start: ev.start,
            end: ev.end,
            category: ev.category,
            priority: ev.priority,
            pomodoroCount: ev.pomodoroCount,
            workspaceId: ev.workspaceId ?? null,
          };
          const created = await localFallback.createEvent(payload);
          await enqueueOfflineCreate(created.id, payload);
          createdList.push(created);
        }
        return { createdCount: createdList.length, skippedDuplicates: 0, events: createdList };
      }
    ),

  // ─── Weekly Reports ────────────────────────────────────────────
  getWeekReport: (weekStartIso: string) =>
    withFallback(
      async () => {
        const res = await request<{ data: WeekReportData }>(
          `/reports/week?weekStart=${encodeURIComponent(weekStartIso)}`
        );
        return res.data;
      },
      () => localFallback.getWeekReport(weekStartIso)
    ),
};
