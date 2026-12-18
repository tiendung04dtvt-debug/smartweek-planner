import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { mobileApi, type DdutNotificationItem, type MobileEvent, type ReminderSettingsData } from '../api';
import { formatDdutCopy } from '../notifications';

interface Params {
  enabled: boolean;
  events: MobileEvent[];
  settings: ReminderSettingsData;
  shownBannerIdsRef: React.MutableRefObject<Set<string>>;
  onPushBanner: (item: DdutNotificationItem) => void;
}

/**
 * Monitors loaded events every 30s (pauses while browser tab is hidden)
 * so reminders fire locally without burning serverless polling invocations.
 */
export function useReminderMonitor({
  enabled,
  events,
  settings,
  shownBannerIdsRef,
  onPushBanner,
}: Params) {
  const eventsRef = useRef(events);
  eventsRef.current = events;
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  useEffect(() => {
    if (!enabled) return;
    const checkDue = () => {
      if (Platform.OS === 'web' && typeof document !== 'undefined' && document.hidden) return;
      const cur = settingsRef.current;
      if (!cur.enabled || !cur.inAppEnabled) return;
      const now = Date.now();
      const windowMs = cur.minutesBefore * 60_000;
      for (const ev of eventsRef.current) {
        if (ev.isCompleted) continue;
        const startMs = new Date(ev.start).getTime();
        if (startMs >= now && startMs - now <= windowMs) {
          const bannerId = `due-${ev.id}`;
          if (shownBannerIdsRef.current.has(bannerId)) continue;
          shownBannerIdsRef.current.add(bannerId);
          const copy = formatDdutCopy(ev, cur.minutesBefore);
          onPushBanner({
            id: bannerId,
            eventId: ev.id,
            title: copy.title,
            body: copy.body,
            timeLabel: copy.timeLabel,
            minutesBefore: cur.minutesBefore,
          });
          mobileApi.ackReminder(ev.id).catch(() => {});
        }
      }
    };
    checkDue();
    const id = setInterval(checkDue, 30_000);
    return () => clearInterval(id);
  }, [enabled, shownBannerIdsRef, onPushBanner]);
}
