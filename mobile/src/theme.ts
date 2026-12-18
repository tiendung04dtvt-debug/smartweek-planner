export type ThemeMode = 'light' | 'dark';

export interface AppTheme {
  mode: ThemeMode;
  bg: string;
  shellBg: string;
  card: string;
  cardAlt: string;
  border: string;
  text: string;
  textMuted: string;
  textSubtle: string;
  primary: string;
  primarySoft: string;
  primaryText: string;
  inputBg: string;
  danger: string;
  dangerSoft: string;
  success: string;
  successSoft: string;
  warning: string;
  warningSoft: string;
  warningBorder: string;
  warningText: string;
}

export const LIGHT_THEME: AppTheme = {
  mode: 'light',
  bg: '#F8FAFC',
  shellBg: '#E2E8F0',
  card: '#FFFFFF',
  cardAlt: '#F1F5F9',
  border: '#E2E8F0',
  text: '#0F172A',
  textMuted: '#475569',
  textSubtle: '#64748B',
  primary: '#164EB6',
  primarySoft: '#EFF6FF',
  primaryText: '#1D4ED8',
  inputBg: '#FFFFFF',
  danger: '#DC2626',
  dangerSoft: '#FEE2E2',
  success: '#059669',
  successSoft: '#D1FAE5',
  warning: '#D97706',
  warningSoft: '#FEF3C7',
  warningBorder: '#F59E0B',
  warningText: '#92400E',
};

export const DARK_THEME: AppTheme = {
  mode: 'dark',
  bg: '#0B1120',
  shellBg: '#020617',
  card: '#111827',
  cardAlt: '#1E293B',
  border: '#243045',
  text: '#F8FAFC',
  textMuted: '#CBD5E1',
  textSubtle: '#94A3B8',
  primary: '#3B82F6',
  primarySoft: 'rgba(59, 130, 246, 0.16)',
  primaryText: '#93C5FD',
  inputBg: '#0F172A',
  danger: '#F87171',
  dangerSoft: 'rgba(239, 68, 68, 0.18)',
  success: '#34D399',
  successSoft: 'rgba(16, 185, 129, 0.18)',
  warning: '#FBBF24',
  warningSoft: 'rgba(245, 158, 11, 0.16)',
  warningBorder: 'rgba(245, 158, 11, 0.45)',
  warningText: '#FDE68A',
};

export const CATEGORIES = [
  { key: 'study' as const, label: 'Học tập', color: '#6366F1', darkColor: '#818CF8' },
  { key: 'work' as const, label: 'Công việc', color: '#2563EB', darkColor: '#60A5FA' },
  { key: 'personal' as const, label: 'Cá nhân', color: '#059669', darkColor: '#34D399' },
  { key: 'urgent' as const, label: 'Khẩn cấp', color: '#DC2626', darkColor: '#F87171' },
];

export function getCategoryColor(key: string, mode: ThemeMode): string {
  const found = CATEGORIES.find((c) => c.key === key) || CATEGORIES[0];
  return mode === 'dark' ? found.darkColor : found.color;
}
