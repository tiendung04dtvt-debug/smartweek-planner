import { Platform, Share, Alert } from 'react-native';
import type { MobileEvent } from './api';

function formatIcsDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
}

function escapeText(str = ''): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n');
}

export function buildIcsContent(events: MobileEvent[]): string {
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SmartWeek//Smart Calendar Mobile//VI',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:SmartWeek Schedule',
    'X-WR-TIMEZONE:Asia/Ho_Chi_Minh',
  ];

  for (const e of events) {
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:${e.id}@smartweek.vn`);
    lines.push(`DTSTAMP:${formatIcsDate(new Date().toISOString())}`);
    lines.push(`DTSTART:${formatIcsDate(e.start)}`);
    lines.push(`DTEND:${formatIcsDate(e.end)}`);
    lines.push(`SUMMARY:${escapeText(e.title)}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push(`CATEGORIES:${(e.category || 'study').toUpperCase()}`);
    lines.push(`STATUS:${e.isCompleted ? 'COMPLETED' : 'CONFIRMED'}`);
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

/**
 * Exports events as RFC 5545 .ics (downloads directly on Web, opens iOS/Android Share sheet on Mobile).
 */
export async function exportEventsToIcs(events: MobileEvent[]): Promise<void> {
  if (!events || events.length === 0) {
    if (Platform.OS === 'web') {
      window.alert('Chưa có sự kiện nào trong tuần để xuất file .ics!');
    } else {
      Alert.alert('Chưa có sự kiện', 'Tuần hiện tại chưa có lịch nào để xuất .ics.');
    }
    return;
  }

  const ics = buildIcsContent(events);
  const now = new Date();
  const localYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const filename = `SmartWeek_Schedule_${localYmd}.ics`;

  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return;
  }

  await Share.share({
    title: filename,
    message: ics,
  });
}
