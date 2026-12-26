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

function csvCell(val: unknown): string {
  const s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/[",]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Exports events as UTF-8 BOM CSV so Microsoft Excel opens Vietnamese cleanly.
 */
export async function exportEventsToCsv(events: MobileEvent[]): Promise<void> {
  if (!events || events.length === 0) {
    if (Platform.OS === 'web') {
      window.alert('Chưa có sự kiện nào trong tuần để xuất file Excel (.csv)!');
    } else {
      Alert.alert('Chưa có sự kiện', 'Tuần hiện tại chưa có lịch nào để xuất .csv.');
    }
    return;
  }

  const header = ['Tiêu đề', 'Ngày', 'Bắt đầu', 'Kết thúc', 'Danh mục', 'Địa điểm', 'Ưu tiên', 'Pomodoro', 'Hoàn thành', 'Mô tả'];
  const rows = events.map((e) => {
    const s = new Date(e.start);
    const en = new Date(e.end);
    const pad = (n: number) => String(n).padStart(2, '0');
    const dateStr = `${s.getFullYear()}-${pad(s.getMonth() + 1)}-${pad(s.getDate())}`;
    const startHM = `${pad(s.getHours())}:${pad(s.getMinutes())}`;
    const endHM = `${pad(en.getHours())}:${pad(en.getMinutes())}`;
    return [
      e.title,
      dateStr,
      startHM,
      endHM,
      e.category,
      e.location || '',
      e.priority ?? 1,
      e.pomodoroCount ?? 0,
      e.isCompleted ? 'Đã xong' : 'Chưa xong',
      e.description || '',
    ]
      .map(csvCell)
      .join(',');
  });

  // UTF-8 BOM ensures Excel renders Vietnamese characters properly
  const csv = '\uFEFF' + [header.map(csvCell).join(','), ...rows].join('\r\n');
  const now = new Date();
  const localYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const filename = `SmartWeek_Schedule_${localYmd}.csv`;

  if (Platform.OS === 'web' && typeof document !== 'undefined') {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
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
    message: csv,
  });
}
