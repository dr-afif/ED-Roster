import { isQualifyingNightShift, normalizeShiftCode } from './semantics';
import {
  getMoWorkMode,
  type Assignment,
  type ShiftSemanticDefinition,
  type StaffRosterIdentity,
} from './types';
import { getDatesForWeek, getRosterWeeks, getWeekMonday } from './weeklyOff';

/**
 * Adds or removes the Extended `(X)` modifier on `AM` / `PM` shifts while preserving Standby `(S)`.
 * Non-`AM`/`PM` shifts are returned unchanged.
 */
export function applyExtendedModifier(shiftCode: string, extended: boolean): string {
  const { base } = normalizeShiftCode(shiftCode);
  if (base !== 'AM' && base !== 'PM') {
    return shiftCode;
  }
  const isStandby = /\(S\)|-S/i.test(shiftCode);
  return `${base}${isStandby ? ' (S)' : ''}${extended ? ' (X)' : ''}`;
}

/**
 * Computes automatic `(X)` (Extended) updates for `AM` and `PM` shifts:
 * - Applies `(X)` to all `AM` / `PM` shifts in Mon–Sun weeks with NO qualifying night shifts (`ON1`, `ON2`, `PN`, etc.).
 * - Removes `(X)` from `AM` / `PM` shifts in Mon–Sun weeks that DO have at least one qualifying night shift.
 *
 * Applies to shift-mode MOs only, checks `adjacentAssignments` for boundary weeks, and only emits
 * updates for dates inside `[periodStart, periodEnd]`.
 */
export function computeAutoExtendedUpdates(params: {
  periodStart: string;
  periodEnd: string;
  staffList: readonly StaffRosterIdentity[];
  currentShiftMap: ReadonlyMap<string, string>;
  adjacentAssignments?: readonly Assignment[];
  touchedCells?: readonly { staffId: number; dutyDate: string }[];
  nightQualifyingCodes?: readonly string[];
  semantics?: readonly ShiftSemanticDefinition[];
}): Map<string, string> {
  const {
    periodStart,
    periodEnd,
    staffList,
    currentShiftMap,
    adjacentAssignments = [],
    touchedCells,
    nightQualifyingCodes,
    semantics,
  } = params;

  const updates = new Map<string, string>();
  if (!periodStart || !periodEnd) return updates;

  const staffById = new Map(staffList.map((s) => [s.id, s]));
  const adjacentByStaffDate = new Map<string, string>();
  for (const a of adjacentAssignments) {
    if (a.dutyDate >= periodStart && a.dutyDate <= periodEnd) continue;
    adjacentByStaffDate.set(`${a.staffId}:${a.dutyDate}`, a.shiftCode);
  }

  const targetWeeks = new Map<string, { staffId: number; weekMonday: string }>();
  if (touchedCells) {
    for (const cell of touchedCells) {
      const staff = staffById.get(cell.staffId);
      if (!staff || getMoWorkMode(staff.staffGroup) !== 'shift') continue;
      if (!cell.dutyDate) continue;
      const weekMonday = getWeekMonday(cell.dutyDate);
      targetWeeks.set(`${cell.staffId}:${weekMonday}`, {
        staffId: cell.staffId,
        weekMonday,
      });
    }
  } else {
    const weeks = getRosterWeeks(periodStart, periodEnd);
    for (const staff of staffList) {
      if (getMoWorkMode(staff.staffGroup) !== 'shift') continue;
      for (const week of weeks) {
        targetWeeks.set(`${staff.id}:${week.weekStart}`, {
          staffId: staff.id,
          weekMonday: week.weekStart,
        });
      }
    }
  }

  for (const { staffId, weekMonday } of targetWeeks.values()) {
    const weekDates = getDatesForWeek(weekMonday);
    let hasNight = false;
    for (const d of weekDates) {
      const key = `${staffId}:${d}`;
      const code =
        d >= periodStart && d <= periodEnd
          ? currentShiftMap.get(key)
          : adjacentByStaffDate.get(key);
      if (code && isQualifyingNightShift(code, nightQualifyingCodes, semantics)) {
        hasNight = true;
        break;
      }
    }

    const shouldBeExtended = !hasNight;
    for (const d of weekDates) {
      if (d < periodStart || d > periodEnd) continue;
      const key = `${staffId}:${d}`;
      const existing = currentShiftMap.get(key);
      if (!existing) continue;
      const { base } = normalizeShiftCode(existing);
      if (base !== 'AM' && base !== 'PM') continue;
      const desired = applyExtendedModifier(existing, shouldBeExtended);
      if (desired !== existing) {
        updates.set(key, desired);
      }
    }
  }

  return updates;
}
