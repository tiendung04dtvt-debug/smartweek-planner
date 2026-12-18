import { Platform } from 'react-native';
import type { DdutNotificationItem } from './api';

const CATEGORY_COPY: Record<string, { titlePrefix: string; subject: string }> = {
  study: { titlePrefix: 'Nhắc nhở lịch học', subject: 'Tiết học' },
  work: { titlePrefix: 'Nhắc nhở công việc', subject: 'Công việc' },
  urgent: { titlePrefix: 'Nhắc nhở khẩn cấp', subject: 'Sự kiện khẩn cấp' },
  personal: { titlePrefix: 'Nhắc nhở lịch cá nhân', subject: 'Sự kiện' },
};

let sharedWebAudioCtx: AudioContext | null = null;

function getWebAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx = (window as any).AudioContext || (window as any).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedWebAudioCtx || sharedWebAudioCtx.state === 'closed') {
    sharedWebAudioCtx = new AudioCtx();
  }
  return sharedWebAudioCtx;
}

export function formatDdutCopy(
  event: { title: string; start: string | Date; category?: string; location?: string | null },
  minutesBefore = 15
): { title: string; body: string; timeLabel: string; startLabel: string } {
  const start = event.start instanceof Date ? event.start : new Date(event.start);
  const remindDate = new Date(start.getTime() - minutesBefore * 60_000);
  const cat = CATEGORY_COPY[(event.category || 'study').toLowerCase()] || CATEGORY_COPY.study;

  const pad = (n: number) => String(n).padStart(2, '0');
  const startLabel = `${pad(start.getHours())}:${pad(start.getMinutes())}`;
  const timeLabel = `${pad(remindDate.getHours())}:${pad(remindDate.getMinutes())}`;

  const loc = event.location?.trim();
  const locPhrase = loc
    ? /^phòng\b/i.test(loc)
      ? ` tại ${loc}`
      : /^(tại|ở|online|zoom|meet|http)/i.test(loc)
        ? ` (${loc})`
        : ` tại phòng ${loc}`
    : '';

  return {
    title: `${cat.titlePrefix}: ${event.title}`,
    body: `${cat.subject} sẽ bắt đầu lúc ${startLabel}${locPhrase}`,
    timeLabel,
    startLabel,
  };
}

export async function requestNotificationPermission(): Promise<boolean> {
  try {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') return true;
      const perm = await Notification.requestPermission();
      return perm === 'granted';
    }
    return false;
  } catch {
    return false;
  }
}

export async function triggerWebOrSoundAlert(item: DdutNotificationItem) {
  if (typeof window === 'undefined') return;
  try {
    const ctx = getWebAudioContext();
    if (ctx) {
      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(987.77, now);
      osc.frequency.setValueAtTime(1318.51, now + 0.11);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.08, now + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.36);
    }
  } catch {}

  if ('Notification' in window && Notification.permission === 'granted') {
    try {
      new Notification(item.title, { body: item.body, tag: item.id });
    } catch {}
  }
}
