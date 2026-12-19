import type { DayScheduleConfig, WeeklyScheduleConfig } from '../db/schema.ts';

export const OFFICE_TIMEZONE = 'Asia/Tashkent';

export const DEFAULT_WEEKLY_SCHEDULE: WeeklyScheduleConfig = {
  monday: { active: true, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00', breakMinutes: 60 },
  tuesday: { active: true, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00', breakMinutes: 60 },
  wednesday: { active: true, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00', breakMinutes: 60 },
  thursday: { active: true, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00', breakMinutes: 60 },
  friday: { active: true, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00', breakMinutes: 60 },
  saturday: { active: true, start: '09:00', end: '14:00', breakStart: '12:00', breakEnd: '12:00', breakMinutes: 0 },
  sunday: { active: false, start: '09:00', end: '18:00', breakStart: '13:00', breakEnd: '14:00', breakMinutes: 0 },
};

const DAY_KEYS: Array<keyof WeeklyScheduleConfig> = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

export const DAY_LABELS_UZ: Record<keyof WeeklyScheduleConfig, string> = {
  monday: 'Dushanba',
  tuesday: 'Seshanba',
  wednesday: 'Chorshanba',
  thursday: 'Payshanba',
  friday: 'Juma',
  saturday: 'Shanba',
  sunday: 'Yakshanba',
};

export function getTashkentDateString(date: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: OFFICE_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(date); // YYYY-MM-DD
}

export function getTashkentTimeMinutes(date: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: OFFICE_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return (hour === 24 ? 0 : hour) * 60 + minute;
}

export function formatTashkentTime(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '—';
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('uz-UZ', {
    timeZone: OFFICE_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function formatTashkentDateTime(isoOrDate: string | Date | null | undefined): string {
  if (!isoOrDate) return '—';
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('uz-UZ', {
    timeZone: OFFICE_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);
}

export function parseTimeToMinutes(timeStr: string | null | undefined): number {
  if (!timeStr) return 0;
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeStr.trim());
  if (!match) return 0;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function getDayKeyFromDateString(dateStr: string): keyof WeeklyScheduleConfig {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, d || 1, 12, 0, 0));
  return DAY_KEYS[dt.getUTCDay()];
}

export function resolveDaySchedule(
  weeklyConfig: WeeklyScheduleConfig | null | undefined,
  workDate: string,
  customStartTime?: string | null,
  customEndTime?: string | null,
  customBreakMinutes?: number | null,
): DayScheduleConfig {
  const key = getDayKeyFromDateString(workDate);
  const base = weeklyConfig?.[key] ?? DEFAULT_WEEKLY_SCHEDULE[key];
  if (!base.active) {
    return base;
  }
  return {
    ...base,
    start: customStartTime || base.start,
    end: customEndTime || base.end,
    breakMinutes:
      customBreakMinutes !== null && customBreakMinutes !== undefined
        ? customBreakMinutes
        : base.breakMinutes,
  };
}

export function calculateAttendanceMetrics(params: {
  workDate: string;
  checkInAt: Date | null;
  checkOutAt: Date | null;
  weeklyConfig?: WeeklyScheduleConfig | null;
  graceMinutes?: number;
  customStartTime?: string | null;
  customEndTime?: string | null;
  customBreakMinutes?: number | null;
}) {
  const dayCfg = resolveDaySchedule(
    params.weeklyConfig,
    params.workDate,
    params.customStartTime,
    params.customEndTime,
    params.customBreakMinutes,
  );
  const grace = params.graceMinutes ?? 10;

  if (!params.checkInAt) {
    return {
      workedMinutes: 0,
      lateMinutes: 0,
      earlyLeaveMinutes: 0,
      overtimeMinutes: 0,
      breakMinutes: dayCfg.active ? dayCfg.breakMinutes : 0,
      status: dayCfg.active ? ('absent' as const) : ('day_off' as const),
    };
  }

  const schedStart = parseTimeToMinutes(dayCfg.start);
  const schedEnd = parseTimeToMinutes(dayCfg.end);
  const expectedNetMinutes = dayCfg.active
    ? Math.max(0, schedEnd - schedStart - (dayCfg.breakMinutes || 0))
    : 0;

  const checkInMin = getTashkentTimeMinutes(params.checkInAt);
  const lateMinutes =
    dayCfg.active && checkInMin > schedStart + grace ? checkInMin - schedStart : 0;

  let workedMinutes = 0;
  let earlyLeaveMinutes = 0;
  let overtimeMinutes = 0;
  const breakMinutes = dayCfg.active ? dayCfg.breakMinutes : 0;

  if (params.checkOutAt) {
    const rawDiff = Math.max(
      0,
      Math.round((params.checkOutAt.getTime() - params.checkInAt.getTime()) / 60000),
    );
    const appliedBreak = rawDiff >= 240 ? breakMinutes : 0;
    workedMinutes = Math.max(0, rawDiff - appliedBreak);

    const checkOutMin = getTashkentTimeMinutes(params.checkOutAt);
    if (dayCfg.active && checkOutMin < schedEnd) {
      earlyLeaveMinutes = schedEnd - checkOutMin;
    }
    if (dayCfg.active) {
      if (workedMinutes > expectedNetMinutes) {
        overtimeMinutes = workedMinutes - expectedNetMinutes;
      }
    } else {
      overtimeMinutes = workedMinutes;
    }
  }

  return {
    workedMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    overtimeMinutes,
    breakMinutes,
    status: lateMinutes > 0 ? ('late' as const) : ('present' as const),
  };
}

export function formatMinutesToHours(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h} soat ${String(m).padStart(2, '0')} daq`;
}

export function formatMinutesShort(minutes: number): string {
  const safe = Math.max(0, Math.round(minutes || 0));
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  return `${h}:${String(m).padStart(2, '0')}`;
}

export function listDatesInRange(startDate: string, endDate: string): string[] {
  const result: string[] = [];
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const current = new Date(Date.UTC(sy, (sm || 1) - 1, sd || 1, 12, 0, 0));
  const end = new Date(Date.UTC(ey, (em || 1) - 1, ed || 1, 12, 0, 0));
  let guard = 0;
  while (current <= end && guard < 370) {
    result.push(current.toISOString().slice(0, 10));
    current.setUTCDate(current.getUTCDate() + 1);
    guard++;
  }
  return result;
}
