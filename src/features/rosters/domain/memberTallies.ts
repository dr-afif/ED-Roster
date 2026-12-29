import {
  getMoWorkMode,
  isStaffInServiceOnDate,
  type Assignment,
  type ShiftSemanticDefinition,
  type StaffRosterIdentity,
} from './types';

export interface DailyShiftTally {
  am: number;
  pm: number;
  night: number;
  pn: number;
  leave: number;
  empty: number;
}

export interface MemberShiftStats {
  am: number;
  pm: number;
  night: number;
  pn: number;
  off: number;
  weekendOffDays: number;
  fullWeekendsOff: number;
  goff: number;
  al: number;
  ghka: number;
  leave: number;
  totalWorked: number;
  unassigned: number;
}

export type TallyRequestItem = {
  staff_id?: number | string;
  date: string;
  request: string;
};

function cleanShiftCode(raw?: string): string {
  return (raw || '')
    .toUpperCase()
    .replace(/\(S\)|-S|\(X\)|-X/g, '')
    .trim();
}

/**
 * Computes both daily staffing distribution tallies and per-member workload/leave/weekend-off tallies
 * from the active assignments, honored/unassigned requests, and custom semantics.
 */
export function computeRosterTallies(params: {
  periodDates: readonly string[];
  staffList: readonly StaffRosterIdentity[];
  assignments: readonly Assignment[];
  requests?: readonly TallyRequestItem[];
  customSemantics?: readonly ShiftSemanticDefinition[];
}): {
  dailyTally: Map<string, DailyShiftTally>;
  memberTally: Map<number, MemberShiftStats>;
} {
  const { periodDates, staffList, assignments, requests = [], customSemantics } = params;

  const dailyTally = new Map<string, DailyShiftTally>();
  for (const date of periodDates) {
    dailyTally.set(date, { am: 0, pm: 0, night: 0, pn: 0, leave: 0, empty: staffList.length });
  }

  const periodDateSet = new Set(periodDates);
  const memberTally = new Map<number, MemberShiftStats>();
  const weekendOffDatesByStaff = new Map<number, Set<string>>();

  for (const staff of staffList) {
    let inServiceDays = 0;
    for (const date of periodDates) {
      if (isStaffInServiceOnDate(staff, date)) {
        inServiceDays += 1;
      }
    }
    memberTally.set(staff.id, {
      am: 0,
      pm: 0,
      night: 0,
      pn: 0,
      off: 0,
      weekendOffDays: 0,
      fullWeekendsOff: 0,
      goff: 0,
      al: 0,
      ghka: 0,
      leave: 0,
      totalWorked: 0,
      unassigned: inServiceDays,
    });
    weekendOffDatesByStaff.set(staff.id, new Set<string>());
  }

  const staffById = new Map(staffList.map((s) => [s.id, s]));

  const assignedCellKeys = new Set<string>();
  const effectiveEntries: Array<{ staffId: number; dutyDate: string; shiftCode: string }> = [];

  for (const a of assignments) {
    if (a.shiftCode) {
      assignedCellKeys.add(`${a.staffId}:${a.dutyDate}`);
    }
    effectiveEntries.push({
      staffId: a.staffId,
      dutyDate: a.dutyDate,
      shiftCode: a.shiftCode,
    });
  }

  const seenRequestKeys = new Set<string>();
  for (const r of requests) {
    if (r.staff_id == null || !r.date || !r.request) continue;
    const numericStaffId = Number(r.staff_id);
    if (!Number.isFinite(numericStaffId)) continue;
    const key = `${numericStaffId}:${r.date}`;
    if (assignedCellKeys.has(key) || seenRequestKeys.has(key)) continue;
    seenRequestKeys.add(key);
    effectiveEntries.push({
      staffId: numericStaffId,
      dutyDate: r.date,
      shiftCode: r.request,
    });
  }

  const countedMemberDateKeys = new Set<string>();
  const customSemanticByCode = new Map(
    (customSemantics ?? []).map((s) => [s.shiftCode.toUpperCase(), s]),
  );

  for (const a of effectiveEntries) {
    const code = cleanShiftCode(a.shiftCode);
    const day = dailyTally.get(a.dutyDate);
    const mem = memberTally.get(a.staffId);
    const staff = staffById.get(a.staffId);
    const workMode = getMoWorkMode(staff?.staffGroup);

    const cellKey = `${a.staffId}:${a.dutyDate}`;
    if (
      mem &&
      staff &&
      code &&
      periodDateSet.has(a.dutyDate) &&
      !countedMemberDateKeys.has(cellKey) &&
      isStaffInServiceOnDate(staff, a.dutyDate)
    ) {
      countedMemberDateKeys.add(cellKey);
      mem.unassigned = Math.max(0, mem.unassigned - 1);
    }

    if (workMode === 'oh_non_clinical') {
      if (day && code) day.empty = Math.max(0, day.empty - 1);
      continue;
    }

    let isAm = code === 'AM' || code === 'AMX' || (workMode === 'oh_clinical' && code === 'OH');
    let isPm = code === 'PM' || code === 'PMX';
    let isNight =
      code === 'ND' || code === 'NIGHT' || code === 'ON' || code === 'ON1' || code === 'ON2';
    let isPostNight = code === 'PN';
    const isOff = code === 'OFF';
    const isGoff = code === 'GOFF';
    let isLeave =
      !(workMode === 'oh_clinical' && code === 'OH') &&
      [
        'AL',
        'EL',
        'MC',
        'HKA',
        'GHKA',
        'COURSE',
        'OH',
        'COURT',
        'LEAVE',
        'CR_LEAVE',
        'MATERNITY',
        'UNPAID',
      ].includes(code);

    const customSem =
      !isAm && !isPm && !isNight && !isPostNight && !isOff && !isGoff && !isLeave
        ? customSemanticByCode.get(code)
        : undefined;
    let isCustomWorkedNoBucket = false;
    if (customSem) {
      if (customSem.bucket === 'am') isAm = true;
      else if (customSem.bucket === 'pm') isPm = true;
      else if (customSem.bucket === 'night') isNight = true;
      else if (customSem.semanticClass === 'transparent') isPostNight = true;
      else if (customSem.semanticClass === 'worked') isCustomWorkedNoBucket = true;
      else if (customSem.semanticClass === 'reset') isLeave = true;
    }

    if (day) {
      if (isAm) day.am += 1;
      else if (isPm) day.pm += 1;
      else if (isNight) day.night += 1;
      else if (isPostNight) day.pn += 1;
      else if (isOff || isGoff || isLeave) day.leave += 1;
      if (code) day.empty = Math.max(0, day.empty - 1);
    }

    if (mem) {
      if (isAm) {
        mem.am += 1;
        mem.totalWorked += 1;
      } else if (isPm) {
        mem.pm += 1;
        mem.totalWorked += 1;
      } else if (code === 'MEDSB' || isCustomWorkedNoBucket) {
        mem.totalWorked += 1;
      } else if (isNight) {
        mem.night += 1;
        mem.totalWorked += 1;
      } else if (isPostNight) {
        mem.pn += 1;
      } else if (isOff) {
        mem.off += 1;
      } else if (isGoff) {
        mem.goff += 1;
      } else if (isLeave) {
        mem.leave += 1;
        if (code === 'AL') mem.al += 1;
        if (code === 'GHKA') mem.ghka += 1;
      }

      if (periodDateSet.has(a.dutyDate) && (isOff || isGoff || isLeave)) {
        const utcDay = new Date(`${a.dutyDate}T00:00:00Z`).getUTCDay();
        if (utcDay === 0 || utcDay === 6) {
          weekendOffDatesByStaff.get(a.staffId)?.add(a.dutyDate);
        }
      }
    }
  }

  for (const [staffId, mem] of memberTally.entries()) {
    const offDates = weekendOffDatesByStaff.get(staffId);
    if (!offDates || offDates.size === 0) continue;
    mem.weekendOffDays = offDates.size;
    for (const satDate of periodDates) {
      const d = new Date(`${satDate}T00:00:00Z`);
      if (d.getUTCDay() !== 6) continue;
      d.setUTCDate(d.getUTCDate() + 1);
      const sunDate = d.toISOString().slice(0, 10);
      if (periodDateSet.has(sunDate) && offDates.has(satDate) && offDates.has(sunDate)) {
        mem.fullWeekendsOff += 1;
      }
    }
  }

  return { dailyTally, memberTally };
}

/**
 * Convenience wrapper returning only per-member shift tallies.
 */
export function computeMemberShiftTallies(params: {
  periodDates: readonly string[];
  staffList: readonly StaffRosterIdentity[];
  assignments: readonly Assignment[];
  requests?: readonly TallyRequestItem[];
  customSemantics?: readonly ShiftSemanticDefinition[];
}): Map<number, MemberShiftStats> {
  return computeRosterTallies(params).memberTally;
}
