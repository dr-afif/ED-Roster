export type RequestFreezeScope = 'all' | 'off_group' | 'specific';

export interface RequestFreezePeriod {
  id: number;
  label: string;
  start_date: string;
  end_date: string;
  scope: RequestFreezeScope;
  shift_codes: string[];
  reason: string | null;
  is_active: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface RequestFreezePeriodInput {
  label: string;
  start_date: string;
  end_date: string;
  scope: RequestFreezeScope;
  shift_codes?: string[];
  reason?: string | null;
  is_active?: boolean;
}

export const FREEZE_OFF_GROUP_CODES = new Set([
  'OFF',
  'GOFF',
  'AL',
  'MC',
  'EL',
  'HKA',
  'GHKA',
  'COURSE',
]);

export function normalizeShiftCodes(codes: string[] = []): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of codes) {
    const clean = raw.trim().toUpperCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
  }
  return result;
}

export function getMalaysiaTodayIso(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    timeZone: 'Asia/Kuala_Lumpur',
  }).format(now);
}

export function doesFreezeRuleMatchShift(
  rule: Pick<RequestFreezePeriod, 'scope' | 'shift_codes'>,
  shiftCode: string,
): boolean {
  const cleanCode = (shiftCode || 'OFF').trim().toUpperCase() || 'OFF';
  if (rule.scope === 'all') return true;
  if (rule.scope === 'off_group') {
    return FREEZE_OFF_GROUP_CODES.has(cleanCode);
  }
  return rule.shift_codes.some((code) => code.trim().toUpperCase() === cleanCode);
}

export function getActiveFreezesForDate(
  freezePeriods: RequestFreezePeriod[] = [],
  dateIso: string,
): RequestFreezePeriod[] {
  if (!dateIso) return [];
  return freezePeriods.filter(
    (rule) => rule.is_active && dateIso >= rule.start_date && dateIso <= rule.end_date,
  );
}

export function isDateFullyFrozen(
  freezePeriods: RequestFreezePeriod[] = [],
  dateIso: string,
): boolean {
  return getActiveFreezesForDate(freezePeriods, dateIso).some((rule) => rule.scope === 'all');
}

export function getBlockingFreezeForShift(
  freezePeriods: RequestFreezePeriod[] = [],
  dateIso: string,
  shiftCode: string,
): RequestFreezePeriod | null {
  const activeForDate = getActiveFreezesForDate(freezePeriods, dateIso);
  return activeForDate.find((rule) => doesFreezeRuleMatchShift(rule, shiftCode)) ?? null;
}

export function getActiveFreezesInMonth(
  freezePeriods: RequestFreezePeriod[] = [],
  yearMonth: string,
): RequestFreezePeriod[] {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) return [];
  const [yrStr, moStr] = yearMonth.split('-');
  const yr = Number(yrStr);
  const mo = Number(moStr);
  if (!Number.isFinite(yr) || !Number.isFinite(mo)) return [];
  const monthStart = `${yearMonth}-01`;
  const lastDay = new Date(yr, mo, 0).getDate();
  const monthEnd = `${yearMonth}-${String(lastDay).padStart(2, '0')}`;

  return freezePeriods.filter(
    (rule) => rule.is_active && rule.start_date <= monthEnd && rule.end_date >= monthStart,
  );
}

export function formatFreezeScopeLabel(
  rule: Pick<RequestFreezePeriod, 'scope' | 'shift_codes'>,
): string {
  if (rule.scope === 'all') return 'All Requests (Full Blackout)';
  if (rule.scope === 'off_group') return 'OFF / Leave Group Only';
  const codes = normalizeShiftCodes(rule.shift_codes);
  return codes.length > 0 ? `Specific: ${codes.join(', ')}` : 'Specific Shifts';
}

function formatShortIsoDate(dateIso: string): string {
  const parsed = new Date(`${dateIso}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return dateIso;
  return parsed.toLocaleDateString('en-MY', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function formatFreezeDateRange(startDate: string, endDate: string): string {
  if (!startDate) return '';
  if (!endDate || startDate === endDate) {
    return formatShortIsoDate(startDate);
  }
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  const dayCount =
    !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime())
      ? Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1)
      : null;

  const base = `${formatShortIsoDate(startDate)} – ${formatShortIsoDate(endDate)}`;
  return dayCount ? `${base} (${dayCount} days)` : base;
}

export function getFreezePeriodStatus(
  rule: Pick<RequestFreezePeriod, 'is_active' | 'start_date' | 'end_date'>,
  todayIso: string = getMalaysiaTodayIso(),
): 'active' | 'upcoming' | 'expired' | 'paused' {
  if (!rule.is_active) return 'paused';
  if (todayIso < rule.start_date) return 'upcoming';
  if (todayIso > rule.end_date) return 'expired';
  return 'active';
}
