import AsyncStorage from '@react-native-async-storage/async-storage';
import type { EventCategory, MobileEvent } from './api';

const PREFIX_SYNC_QUEUE = 'smartweek_sync_queue_v1:';

export interface CreateEventPayload {
  title: string;
  location?: string | null;
  description?: string;
  start: string;
  end: string;
  category: EventCategory;
  priority?: number;
  pomodoroCount?: number;
  workspaceId?: string | null;
}

export type OfflineQueueOp =
  | {
      opId: string;
      type: 'create';
      localId: string;
      payload: CreateEventPayload;
      createdAt: number;
    }
  | {
      opId: string;
      type: 'update';
      eventId: string;
      payload: Partial<MobileEvent>;
      createdAt: number;
    }
  | {
      opId: string;
      type: 'complete';
      eventId: string;
      isCompleted: boolean;
      createdAt: number;
    }
  | {
      opId: string;
      type: 'delete';
      eventId: string;
      createdAt: number;
    };

let currentPendingCount = 0;
const pendingListeners = new Set<(count: number) => void>();

function emitPendingCount(count: number) {
  currentPendingCount = count;
  pendingListeners.forEach((fn) => fn(count));
}

export function getPendingSyncCount(): number {
  return currentPendingCount;
}

export function subscribePendingSyncCount(listener: (count: number) => void): () => void {
  pendingListeners.add(listener);
  listener(currentPendingCount);
  return () => {
    pendingListeners.delete(listener);
  };
}

async function getQueueKey(): Promise<string> {
  try {
    const raw = await AsyncStorage.getItem('smartweek_mobile_user');
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed?.email) return `${PREFIX_SYNC_QUEUE}${String(parsed.email).toLowerCase()}`;
    }
  } catch {}
  return `${PREFIX_SYNC_QUEUE}demo@smartweek.vn`;
}

export async function readOfflineQueue(): Promise<OfflineQueueOp[]> {
  try {
    const raw = await AsyncStorage.getItem(await getQueueKey());
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineQueueOp[]) : [];
  } catch {
    return [];
  }
}

export async function writeOfflineQueue(ops: OfflineQueueOp[]): Promise<void> {
  const key = await getQueueKey();
  if (ops.length === 0) {
    await AsyncStorage.removeItem(key);
  } else {
    await AsyncStorage.setItem(key, JSON.stringify(ops));
  }
  emitPendingCount(ops.length);
}

export async function refreshPendingSyncCount(): Promise<number> {
  const ops = await readOfflineQueue();
  emitPendingCount(ops.length);
  return ops.length;
}

export async function enqueueOfflineCreate(localId: string, payload: CreateEventPayload): Promise<void> {
  const ops = await readOfflineQueue();
  ops.push({
    opId: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'create',
    localId,
    payload,
    createdAt: Date.now(),
  });
  await writeOfflineQueue(ops);
}

export async function enqueueOfflineUpdate(eventId: string, payload: Partial<MobileEvent>): Promise<void> {
  const ops = await readOfflineQueue();
  const createIdx = ops.findIndex((o) => o.type === 'create' && o.localId === eventId);
  if (createIdx !== -1) {
    const existing = ops[createIdx];
    if (existing.type === 'create') {
      ops[createIdx] = {
        ...existing,
        payload: {
          ...existing.payload,
          title: payload.title ?? existing.payload.title,
          location: payload.location !== undefined ? payload.location : existing.payload.location,
          description:
            payload.description !== undefined
              ? payload.description || undefined
              : existing.payload.description,
          start: payload.start ?? existing.payload.start,
          end: payload.end ?? existing.payload.end,
          category: payload.category ?? existing.payload.category,
          priority: payload.priority ?? existing.payload.priority,
          pomodoroCount: payload.pomodoroCount ?? existing.payload.pomodoroCount,
          workspaceId:
            payload.workspaceId !== undefined ? payload.workspaceId : existing.payload.workspaceId,
        },
      };
      await writeOfflineQueue(ops);
      return;
    }
  }

  const updateIdx = ops.findIndex((o) => o.type === 'update' && o.eventId === eventId);
  if (updateIdx !== -1) {
    const existing = ops[updateIdx];
    if (existing.type === 'update') {
      ops[updateIdx] = {
        ...existing,
        payload: { ...existing.payload, ...payload },
      };
      await writeOfflineQueue(ops);
      return;
    }
  }

  ops.push({
    opId: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'update',
    eventId,
    payload,
    createdAt: Date.now(),
  });
  await writeOfflineQueue(ops);
}

export async function enqueueOfflineComplete(eventId: string, isCompleted: boolean): Promise<void> {
  const ops = await readOfflineQueue();
  const compIdx = ops.findIndex((o) => o.type === 'complete' && o.eventId === eventId);
  if (compIdx !== -1) {
    const existing = ops[compIdx];
    if (existing.type === 'complete') {
      ops[compIdx] = { ...existing, isCompleted };
      await writeOfflineQueue(ops);
      return;
    }
  }
  ops.push({
    opId: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    type: 'complete',
    eventId,
    isCompleted,
    createdAt: Date.now(),
  });
  await writeOfflineQueue(ops);
}

export async function enqueueOfflineDelete(eventId: string): Promise<void> {
  const ops = await readOfflineQueue();
  const hadLocalCreate = ops.some((o) => o.type === 'create' && o.localId === eventId);
  const filtered = ops.filter((o) => {
    if (o.type === 'create' && o.localId === eventId) return false;
    if (o.type !== 'create' && o.eventId === eventId) return false;
    return true;
  });
  if (!hadLocalCreate) {
    filtered.push({
      opId: `op-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: 'delete',
      eventId,
      createdAt: Date.now(),
    });
  }
  await writeOfflineQueue(filtered);
}
