import { classifyPublicHolidayShift, mergeHolidays } from '@/features/public-holidays/constants';
import { formatDateDmy } from '@/shared/dates';
import type { Assignment, PublicHolidayEntry, StaffRosterIdentity } from './types';

export type MemberGhkaDetailItem = {
  readonly kind: 'earned' | 'used';
  readonly amount: number;
  readonly dateLabel: string;
  readonly reason: string;
};

export interface MemberGhkaSummary {
  readonly baseBalance: number;
  readonly earnedThisMonth: number;
  readonly usedThisMonth: number;
  readonly balance: number;
  readonly earnedDetails: readonly MemberGhkaDetailItem[];
  readonly usedDetails: readonly MemberGhkaDetailItem[];
}

function cleanGhkaShiftCode(raw?: string): string {
  return (raw || '')
    .replace(/\(s\)/i, '')
    .replace(/-s/i, '')
    .replace(/\(x\)/i, '')
    .replace(/-x/i, '')
    .trim()
    .toUpperCase();
}

export interface PublishedAssignmentRowLite {
  staff_id: number;
  duty_date: string;
  shift_code: string;
  period_id: number;
  publication_id?: string | null;
}

export interface ActiveAmendmentLineLite {
  event_id: number;
  period_id: number;
  staff_id: number;
  duty_date: string;
  to_shift_code: string;
}

/**
 * Merges latest-publication `roster_planned_assignments` with active (non-reversed)
 * `roster_amendment_lines` so GHKA credits and usages reflect post-publication amendments
 * across all published months.
 */
export function mergePublishedAssignmentsWithAmendments(params: {
  plannedRows: readonly PublishedAssignmentRowLite[];
  latestPublicationIdByPeriod?: ReadonlyMap<number, string>;
  activeEventIds: ReadonlySet<number>;
  amendmentLines: readonly ActiveAmendmentLineLite[];
}): Array<{
  staff_id: number;
  duty_date: string;
  shift_code: string;
  period_id: number;
}> {
  const { plannedRows, latestPublicationIdByPeriod, activeEventIds, amendmentLines } = params;
  const map = new Map<
    string,
    { staff_id: number; duty_date: string; shift_code: string; period_id: number }
  >();

  for (const row of plannedRows) {
    if (latestPublicationIdByPeriod && latestPublicationIdByPeriod.has(row.period_id)) {
      const latestPubId = latestPublicationIdByPeriod.get(row.period_id);
      if (row.publication_id && latestPubId && row.publication_id !== latestPubId) {
        continue;
      }
    }
    map.set(`${row.staff_id}:${row.duty_date}`, {
      staff_id: row.staff_id,
      duty_date: row.duty_date,
      shift_code: row.shift_code,
      period_id: row.period_id,
    });
  }

  const activeLines = amendmentLines
    .filter((l) => activeEventIds.has(l.event_id))
    .sort((a, b) => a.event_id - b.event_id);

  for (const line of activeLines) {
    const key = `${line.staff_id}:${line.duty_date}`;
    const trimmed = (line.to_shift_code ?? '').trim();
    if (!trimmed) {
      map.delete(key);
    } else {
      map.set(key, {
        staff_id: line.staff_id,
        duty_date: line.duty_date,
        shift_code: trimmed,
        period_id: line.period_id,
      });
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => a.duty_date.localeCompare(b.duty_date) || a.staff_id - b.staff_id,
  );
}

/**
 * Computes live per-staff GHKA replacement credit balances combining:
 * - Opening carry-forward balances (`ph_opening_balances`)
 * - Historical published roster PH credits / GHKA usages strictly before `periodStart`
 * - Current roster period `GHKA` usages (`balance = baseBalance - usedThisMonth`)
 *
 * PH shifts worked in the current editing month are tracked in `earnedThisMonth` / `earnedDetails`
 * for future months only and do NOT add to the current month's spendable `balance`.
 */
export function computeLiveGhkaByStaff(params: {
  periodStart: string;
  periodEnd: string;
  staffList: readonly StaffRosterIdentity[];
  currentAssignments: readonly Assignment[];
  publishedAssignments?: readonly { staffId: number; dutyDate: string; shiftCode: string }[];
  openingBalances?: readonly { staffId: number; openingBalance: number }[];
  holidays: readonly PublicHolidayEntry[];
}): Map<number, MemberGhkaSummary> {
  const {
    periodStart,
    periodEnd,
    staffList,
    currentAssignments,
    publishedAssignments = [],
    openingBalances = [],
    holidays,
  } = params;

  const holidaysMap = mergeHolidays(
    holidays.map((h) => ({
      holidayDate: h.date,
      name: h.name,
      jurisdiction: h.jurisdiction ?? 'federal_and_selangor',
      isStateSpecific: false,
    })),
  );

  const openingByStaff = new Map<number, number>();
  for (const ob of openingBalances) {
    openingByStaff.set(ob.staffId, (openingByStaff.get(ob.staffId) ?? 0) + ob.openingBalance);
  }

  const priorEarnedByStaff = new Map<number, number>();
  const priorUsedByStaff = new Map<number, number>();
  const seenPriorKeys = new Set<string>();

  for (const a of publishedAssignments) {
    if (!a.dutyDate || (periodStart && a.dutyDate >= periodStart)) continue;
    const key = `${a.staffId}:${a.dutyDate}`;
    if (seenPriorKeys.has(key)) continue;
    seenPriorKeys.add(key);

    if (holidaysMap[a.dutyDate] && classifyPublicHolidayShift(a.shiftCode).earnsCredit) {
      priorEarnedByStaff.set(a.staffId, (priorEarnedByStaff.get(a.staffId) ?? 0) + 1);
    }
    if (cleanGhkaShiftCode(a.shiftCode) === 'GHKA') {
      priorUsedByStaff.set(a.staffId, (priorUsedByStaff.get(a.staffId) ?? 0) + 1);
    }
  }

  const currentEarnedByStaff = new Map<number, number>();
  const currentUsedByStaff = new Map<number, number>();
  const earnedDetailsByStaff = new Map<number, MemberGhkaDetailItem[]>();
  const usedDetailsByStaff = new Map<number, MemberGhkaDetailItem[]>();

  const sortedCurrent = currentAssignments
    .filter(
      (a) =>
        Boolean(a.dutyDate) &&
        (!periodStart || a.dutyDate >= periodStart) &&
        (!periodEnd || a.dutyDate <= periodEnd),
    )
    .sort((a, b) => a.dutyDate.localeCompare(b.dutyDate));

  const seenCurrentKeys = new Set<string>();
  for (const a of sortedCurrent) {
    const key = `${a.staffId}:${a.dutyDate}`;
    if (seenCurrentKeys.has(key)) continue;
    seenCurrentKeys.add(key);

    const holidayName = holidaysMap[a.dutyDate];
    if (holidayName && classifyPublicHolidayShift(a.shiftCode).earnsCredit) {
      currentEarnedByStaff.set(a.staffId, (currentEarnedByStaff.get(a.staffId) ?? 0) + 1);
      const list = earnedDetailsByStaff.get(a.staffId) ?? [];
      list.push({
        kind: 'earned',
        amount: 1,
        dateLabel: formatDateDmy(a.dutyDate),
        reason: `${holidayName} (${a.shiftCode})`,
      });
      earnedDetailsByStaff.set(a.staffId, list);
    }

    if (cleanGhkaShiftCode(a.shiftCode) === 'GHKA') {
      currentUsedByStaff.set(a.staffId, (currentUsedByStaff.get(a.staffId) ?? 0) + 1);
      const list = usedDetailsByStaff.get(a.staffId) ?? [];
      list.push({
        kind: 'used',
        amount: 1,
        dateLabel: formatDateDmy(a.dutyDate),
        reason: `${a.shiftCode} shift`,
      });
      usedDetailsByStaff.set(a.staffId, list);
    }
  }

  const result = new Map<number, MemberGhkaSummary>();
  for (const staff of staffList) {
    const opening = openingByStaff.get(staff.id) ?? 0;
    const priorEarned = priorEarnedByStaff.get(staff.id) ?? 0;
    const priorUsed = priorUsedByStaff.get(staff.id) ?? 0;
    const baseBalance = opening + priorEarned - priorUsed;
    const earnedThisMonth = currentEarnedByStaff.get(staff.id) ?? 0;
    const usedThisMonth = currentUsedByStaff.get(staff.id) ?? 0;

    result.set(staff.id, {
      baseBalance,
      earnedThisMonth,
      usedThisMonth,
      balance: baseBalance - usedThisMonth,
      earnedDetails: earnedDetailsByStaff.get(staff.id) ?? [],
      usedDetails: usedDetailsByStaff.get(staff.id) ?? [],
    });
  }

  return result;
}
