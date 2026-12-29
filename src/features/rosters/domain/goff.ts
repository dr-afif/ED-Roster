/**
 * Pure Compensatory Rest (GOFF) Domain Module (02_TARGET_ARCHITECTURE.md, TASK-005).
 * Deterministic balance calculation and accrual detection for Emergency Department doctors.
 */

import { formatDateDmy } from '@/shared/dates';
import { normalizeShiftCode } from './semantics';
import {
  isStaffInServiceOnDate,
  type Assignment,
  type GoffDetailItem,
  type GoffLedgerEntry,
  type GoffPosition,
  type ShiftSemanticDefinition,
  type StaffRosterIdentity,
  type VersionedRuleConfiguration,
  type WeeklyOffResult,
} from './types';
import { evaluateWeeklyOffForStaff, getRosterWeeks } from './weeklyOff';

export type GoffBalanceSummary = {
  opening: number;
  earned: number;
  used: number;
  adjustments: number;
  netBalance: number;
};

export type GoffDisplacementCandidate = {
  staffId: number;
  dutyDate: string;
  originalShiftCode: string;
  newShiftCode: string;
  reason: string;
};

/**
 * Calculates current GOFF balance metrics for a specific staff member.
 */
export function calculateStaffGoffBalance(
  entries: readonly GoffLedgerEntry[],
  staffId: number,
): GoffBalanceSummary {
  const staffEntries = entries.filter((e) => e.staffId === staffId);

  let opening = 0;
  let earned = 0;
  let used = 0;
  let adjustments = 0;

  for (const entry of staffEntries) {
    switch (entry.transactionType) {
      case 'opening_balance':
        opening += entry.amount;
        break;
      case 'earned':
        earned += entry.amount;
        break;
      case 'used':
        used += entry.amount;
        break;
      case 'adjustment':
        adjustments += entry.amount;
        break;
      case 'expired':
        adjustments -= entry.amount;
        break;
    }
  }

  const netBalance = opening + earned - used + adjustments;

  return {
    opening,
    earned,
    used,
    adjustments,
    netBalance,
  };
}

/**
 * Summarizes GOFF balance metrics for all staff members across the ledger.
 */
export function summarizeAllStaffGoffBalances(
  entries: readonly GoffLedgerEntry[],
): Map<number, GoffBalanceSummary> {
  const resultMap = new Map<number, GoffBalanceSummary>();

  const staffIds = Array.from(new Set(entries.map((e) => e.staffId)));

  for (const staffId of staffIds) {
    resultMap.set(staffId, calculateStaffGoffBalance(entries, staffId));
  }

  return resultMap;
}

export interface PeriodGoffBreakdown {
  readonly position: GoffPosition;
  readonly baseline: number;
  readonly autoBaseline: number;
  readonly isManualBaseline: boolean;
  readonly ledgerEarned: number;
  readonly ledgerUsed: number;
  readonly displacementEarns: number;
  readonly ledgerEarnedDetails: readonly GoffDetailItem[];
  readonly ledgerUsedDetails: readonly GoffDetailItem[];
  readonly carryForwardDetails: readonly GoffDetailItem[];
}

/** First roster period included in automatic GOFF month-to-month rollover (prior months are legacy). */
export const GOFF_ROLLOVER_START_DATE = '2026-12-01';

export interface PriorPeriodGoffActivity {
  readonly periodId?: number | null;
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly rosterEarned: number;
  readonly rosterUsed: number;
  readonly earnedDetails?: readonly GoffDetailItem[];
  readonly usedDetails?: readonly GoffDetailItem[];
}

/**
 * Evaluates a single prior period's roster assignments to determine how many GOFF days
 * each staff member earned (uncompensated weekly OFF deficits + off-displacement accruals)
 * and how many GOFF days they used (`GOFF` shifts assigned), along with dated details.
 *
 * Empty/partially-filled draft weeks do not generate phantom earned GOFFs because blank
 * cells could still be assigned normal `OFF`.
 */
export function computePriorPeriodGoffActivity(params: {
  periodStart: string;
  periodEnd: string;
  people: readonly StaffRosterIdentity[];
  assignments: readonly Assignment[];
  plannedAssignments?: readonly Assignment[];
  adjacentAssignments?: readonly Assignment[];
  configuration: VersionedRuleConfiguration;
}): Map<
  number,
  {
    rosterEarned: number;
    rosterUsed: number;
    earnedDetails: GoffDetailItem[];
    usedDetails: GoffDetailItem[];
  }
> {
  const {
    periodStart,
    periodEnd,
    people,
    assignments,
    plannedAssignments,
    adjacentAssignments = [],
    configuration,
  } = params;

  const assignmentsByStaff = new Map<number, Map<string, Assignment>>();
  for (const person of people) {
    assignmentsByStaff.set(person.id, new Map<string, Assignment>());
  }

  for (const a of adjacentAssignments) {
    if (a.dutyDate >= periodStart && a.dutyDate <= periodEnd) continue;
    let map = assignmentsByStaff.get(a.staffId);
    if (!map) {
      map = new Map<string, Assignment>();
      assignmentsByStaff.set(a.staffId, map);
    }
    map.set(a.dutyDate, a);
  }

  for (const a of assignments) {
    let map = assignmentsByStaff.get(a.staffId);
    if (!map) {
      map = new Map<string, Assignment>();
      assignmentsByStaff.set(a.staffId, map);
    }
    map.set(a.dutyDate, a);
  }

  const displacementByStaff = new Map<number, number>();
  const displacementDetailsByStaff = new Map<number, GoffDetailItem[]>();
  const displacedNormalOffDatesByStaff = new Map<number, Set<string>>();
  if (plannedAssignments && plannedAssignments.length > 0) {
    const accruals = detectOffDisplacementGoffAccruals(
      plannedAssignments,
      assignments,
      configuration.semantics ?? [],
      {
        periodStart,
        periodEnd,
        people,
        adjacentAssignments,
        configuration,
      },
    );
    for (const c of accruals) {
      displacementByStaff.set(c.staffId, (displacementByStaff.get(c.staffId) ?? 0) + 1);
      const list = displacementDetailsByStaff.get(c.staffId) ?? [];
      list.push({
        kind: 'earned',
        amount: 1,
        dateLabel: formatDateDmy(c.dutyDate),
        reason: `Displaced ${c.originalShiftCode} → ${c.newShiftCode}`,
      });
      displacementDetailsByStaff.set(c.staffId, list);
      if (normalizeShiftCode(c.originalShiftCode).base === 'OFF') {
        let dates = displacedNormalOffDatesByStaff.get(c.staffId);
        if (!dates) {
          dates = new Set<string>();
          displacedNormalOffDatesByStaff.set(c.staffId, dates);
        }
        dates.add(c.dutyDate);
      }
    }
  }

  const weeks = getRosterWeeks(periodStart, periodEnd);
  const hasAdjacent = adjacentAssignments.length > 0;
  const result = new Map<
    number,
    {
      rosterEarned: number;
      rosterUsed: number;
      earnedDetails: GoffDetailItem[];
      usedDetails: GoffDetailItem[];
    }
  >();

  for (const person of people) {
    const staffAssignmentsMap = assignmentsByStaff.get(person.id) ?? new Map<string, Assignment>();

    let rosterUsed = 0;
    const usedDetails: GoffDetailItem[] = [];
    const sortedPeriodAssignments = Array.from(staffAssignmentsMap.values())
      .filter((a) => a.dutyDate >= periodStart && a.dutyDate <= periodEnd)
      .sort((a, b) => a.dutyDate.localeCompare(b.dutyDate));
    for (const a of sortedPeriodAssignments) {
      if (normalizeShiftCode(a.shiftCode).base === 'GOFF') {
        rosterUsed += 1;
        usedDetails.push({
          kind: 'used',
          amount: 1,
          dateLabel: formatDateDmy(a.dutyDate),
          reason: `${a.shiftCode} shift`,
        });
      }
    }

    const personWeekEvals: Array<{
      weekStart: string;
      weekEnd: string;
      weekDates: readonly string[];
      offResult: WeeklyOffResult;
      goffCount: number;
      unassignedCount: number;
    }> = [];

    for (const week of weeks) {
      const inServiceDaysInWeek = week.dates.filter((d) =>
        isStaffInServiceOnDate(person, d),
      ).length;
      if (inServiceDaysInWeek === 0) {
        continue;
      }

      const shiftMap = new Map<string, string>();
      let goffCount = 0;
      let assignedCount = 0;
      for (const d of week.dates) {
        const a = staffAssignmentsMap.get(d);
        if (a) {
          assignedCount += 1;
          shiftMap.set(d, a.shiftCode);
          if (normalizeShiftCode(a.shiftCode).base === 'GOFF') {
            goffCount += 1;
          }
        }
      }

      const offResult = evaluateWeeklyOffForStaff(
        person.id,
        week,
        shiftMap,
        configuration.weeklyOffPolicy,
        configuration.nightQualifyingCodes,
        configuration.semantics,
        hasAdjacent,
        inServiceDaysInWeek < 7,
      );

      personWeekEvals.push({
        weekStart: week.weekStart,
        weekEnd: week.weekEnd,
        weekDates: week.dates,
        offResult,
        goffCount,
        unassignedCount: Math.max(0, 7 - assignedCount),
      });
    }

    type DeficitTracker = {
      weekStart: string;
      weekEnd: string;
      remaining: number;
      goffCompensated: number;
    };
    const openDeficits: DeficitTracker[] = [];
    const trackers: DeficitTracker[] = [];
    let goffUsedForCompensation = 0;

    for (const entry of personWeekEvals) {
      const { weekStart, weekEnd, weekDates, offResult, goffCount, unassignedCount } = entry;
      if (offResult.status === 'short') {
        const displacedDates = displacedNormalOffDatesByStaff.get(person.id);
        const displacedInWeek = displacedDates
          ? weekDates.filter((d) => displacedDates.has(d)).length
          : 0;
        const unavoidableDeficit = Math.max(
          0,
          offResult.requiredOff - (offResult.actualOff + unassignedCount) - displacedInWeek,
        );
        if (unavoidableDeficit > 0) {
          const tracker: DeficitTracker = {
            weekStart,
            weekEnd,
            remaining: unavoidableDeficit,
            goffCompensated: 0,
          };
          openDeficits.push(tracker);
          trackers.push(tracker);
        }
      } else {
        let surplusOff = Math.max(0, offResult.actualOff - offResult.requiredOff);
        let remainingGoff = goffCount;
        while ((surplusOff > 0 || remainingGoff > 0) && openDeficits.length > 0) {
          const head = openDeficits[0];
          if (!head) break;
          let used = 0;
          if (surplusOff > 0) {
            const fromOff = Math.min(surplusOff, head.remaining);
            surplusOff -= fromOff;
            used += fromOff;
          }
          if (used < head.remaining && remainingGoff > 0) {
            const fromGoff = Math.min(remainingGoff, head.remaining - used);
            remainingGoff -= fromGoff;
            goffUsedForCompensation += fromGoff;
            head.goffCompensated += fromGoff;
            used += fromGoff;
          }
          head.remaining -= used;
          if (head.remaining <= 0) {
            openDeficits.shift();
          }
        }
      }
    }

    const earnedDetails: GoffDetailItem[] = [];
    for (const t of trackers) {
      const amt = t.remaining + t.goffCompensated;
      if (amt > 0) {
        earnedDetails.push({
          kind: 'earned',
          amount: amt,
          dateLabel: `${formatDateDmy(t.weekStart)} – ${formatDateDmy(t.weekEnd)}`,
          reason: t.remaining === 0 ? 'Missing weekly OFF (repaid by GOFF)' : 'Missing weekly OFF',
        });
      }
    }
    const dispDetails = displacementDetailsByStaff.get(person.id) ?? [];
    earnedDetails.push(...dispDetails);

    const uncompensatedOffDeficit = openDeficits.reduce((sum, d) => sum + d.remaining, 0);
    const weeklyOffEarned = uncompensatedOffDeficit + goffUsedForCompensation;
    const displacementCount = displacementByStaff.get(person.id) ?? 0;

    result.set(person.id, {
      rosterEarned: weeklyOffEarned + displacementCount,
      rosterUsed,
      earnedDetails,
      usedDetails,
    });
  }

  return result;
}

/**
 * Computes the effective GOFF position for a staff member in a specific roster period,
 * combining `goff_ledger` entries (`opening_balance`, `earned`, `used`, `adjustment`, `expired`),
 * previous-period auto carry-forward, multi-month prior roster activity, and live off-displacement accruals.
 */
export function computePeriodGoffPosition(params: {
  staffId: number;
  entries: readonly GoffLedgerEntry[];
  periodId?: number | null;
  periodStart: string;
  periodEnd: string;
  prevPeriodStart?: string;
  prevAutoCarryForward?: number;
  priorPeriodActivities?: readonly PriorPeriodGoffActivity[];
  rolloverStartDate?: string;
  displacementEarns?: number;
}): PeriodGoffBreakdown {
  const {
    staffId,
    entries,
    periodId,
    periodStart,
    periodEnd,
    prevPeriodStart,
    prevAutoCarryForward = 0,
    priorPeriodActivities,
    rolloverStartDate,
    displacementEarns = 0,
  } = params;

  const staffEntries = entries
    .filter((e) => e.staffId === staffId && e.effectiveDate <= periodEnd)
    .sort((a, b) => a.effectiveDate.localeCompare(b.effectiveDate) || a.id - b.id);

  const isCurrentPeriodEntry = (e: GoffLedgerEntry) =>
    (periodId != null && e.periodId === periodId) ||
    (e.effectiveDate >= periodStart && e.effectiveDate <= periodEnd);

  const isAnchoredManualOpening = (e: GoffLedgerEntry) =>
    e.transactionType === 'opening_balance' &&
    ((periodId != null && e.periodId === periodId) || e.effectiveDate === periodStart);

  let manualOpeningIdx = -1;
  for (let i = staffEntries.length - 1; i >= 0; i -= 1) {
    const entry = staffEntries[i];
    if (entry && isAnchoredManualOpening(entry)) {
      manualOpeningIdx = i;
      break;
    }
  }

  let ledgerEarned = 0;
  let ledgerUsed = 0;
  const ledgerEarnedDetails: GoffDetailItem[] = [];
  const ledgerUsedDetails: GoffDetailItem[] = [];
  const carryForwardDetails: GoffDetailItem[] = [];

  const applyNonOpeningToCurrent = (e: GoffLedgerEntry) => {
    const dateLabel = formatDateDmy(e.effectiveDate);
    switch (e.transactionType) {
      case 'earned':
        ledgerEarned += e.amount;
        ledgerEarnedDetails.push({
          kind: 'earned',
          amount: e.amount,
          dateLabel,
          reason: e.reason || 'Ledger GOFF earned',
        });
        break;
      case 'used':
        ledgerUsed += e.amount;
        ledgerUsedDetails.push({
          kind: 'used',
          amount: e.amount,
          dateLabel,
          reason: e.reason || 'Ledger GOFF used',
        });
        break;
      case 'adjustment':
        if (e.amount >= 0) {
          ledgerEarned += e.amount;
          ledgerEarnedDetails.push({
            kind: 'earned',
            amount: e.amount,
            dateLabel,
            reason: e.reason || 'Ledger adjustment',
          });
        } else {
          ledgerUsed += -e.amount;
          ledgerUsedDetails.push({
            kind: 'used',
            amount: -e.amount,
            dateLabel,
            reason: e.reason || 'Ledger adjustment',
          });
        }
        break;
      case 'expired':
        ledgerUsed += e.amount;
        ledgerUsedDetails.push({
          kind: 'used',
          amount: e.amount,
          dateLabel,
          reason: e.reason || 'GOFF expired',
        });
        break;
      default:
        break;
    }
  };

  // Compute autoBaseline unconditionally from prior opening_balance anchor + prior ledger / roster activity
  let autoBaseline: number;
  if (rolloverStartDate && periodStart <= rolloverStartDate) {
    autoBaseline = 0;
  } else {
    let priorOpeningIdx = -1;
    for (let i = staffEntries.length - 1; i >= 0; i -= 1) {
      const e = staffEntries[i];
      if (
        e &&
        e.transactionType === 'opening_balance' &&
        e.effectiveDate < periodStart &&
        (!rolloverStartDate || e.effectiveDate >= rolloverStartDate) &&
        !isCurrentPeriodEntry(e)
      ) {
        priorOpeningIdx = i;
        break;
      }
    }

    const priorAnchorEntry = priorOpeningIdx >= 0 ? staffEntries[priorOpeningIdx] : undefined;
    const anchorDate = priorAnchorEntry?.effectiveDate ?? '';
    let runningAuto = priorAnchorEntry?.amount ?? 0;

    const postAnchorPriorEntries: GoffLedgerEntry[] = [];
    const priorStartIdx = priorOpeningIdx >= 0 ? priorOpeningIdx + 1 : 0;
    for (let i = priorStartIdx; i < staffEntries.length; i += 1) {
      const e = staffEntries[i];
      if (!e || isCurrentPeriodEntry(e)) continue;
      if (
        e.effectiveDate < periodStart &&
        (!rolloverStartDate || e.effectiveDate >= rolloverStartDate) &&
        e.transactionType !== 'opening_balance'
      ) {
        postAnchorPriorEntries.push(e);
      }
    }

    const applyPriorLedgerDelta = (e: GoffLedgerEntry) => {
      const dateLabel = formatDateDmy(e.effectiveDate);
      switch (e.transactionType) {
        case 'earned':
        case 'adjustment':
          runningAuto += e.amount;
          if (e.amount >= 0) {
            carryForwardDetails.push({
              kind: 'earned',
              amount: e.amount,
              dateLabel,
              reason: e.reason || 'Prior ledger earned',
            });
          } else {
            carryForwardDetails.push({
              kind: 'used',
              amount: -e.amount,
              dateLabel,
              reason: e.reason || 'Prior ledger adjustment',
            });
          }
          break;
        case 'used':
        case 'expired':
          runningAuto -= e.amount;
          carryForwardDetails.push({
            kind: 'used',
            amount: e.amount,
            dateLabel,
            reason: e.reason || 'Prior ledger used',
          });
          break;
        default:
          break;
      }
    };

    if (priorPeriodActivities !== undefined) {
      const effectiveAnchor =
        anchorDate && (!rolloverStartDate || anchorDate > rolloverStartDate)
          ? anchorDate
          : (rolloverStartDate ?? '');
      const eligiblePeriods = priorPeriodActivities
        .filter(
          (p) =>
            p.periodStart < periodStart &&
            (!rolloverStartDate || p.periodStart >= rolloverStartDate) &&
            (!effectiveAnchor || p.periodEnd >= effectiveAnchor),
        )
        .sort((a, b) => a.periodStart.localeCompare(b.periodStart));

      const consumedEntryIds = new Set<number>();
      for (const p of eligiblePeriods) {
        const entriesInP = postAnchorPriorEntries.filter(
          (e) =>
            (p.periodId != null && e.periodId === p.periodId) ||
            (e.effectiveDate >= p.periodStart && e.effectiveDate <= p.periodEnd),
        );
        const hasLedgerEarned = entriesInP.some((e) => e.transactionType === 'earned');
        const hasLedgerUsed = entriesInP.some((e) => e.transactionType === 'used');

        for (const e of entriesInP) {
          applyPriorLedgerDelta(e);
          consumedEntryIds.add(e.id);
        }
        if (!hasLedgerEarned && p.rosterEarned > 0) {
          runningAuto += p.rosterEarned;
          if (p.earnedDetails && p.earnedDetails.length > 0) {
            carryForwardDetails.push(...p.earnedDetails);
          } else {
            carryForwardDetails.push({
              kind: 'earned',
              amount: p.rosterEarned,
              dateLabel: `${formatDateDmy(p.periodStart)} – ${formatDateDmy(p.periodEnd)}`,
              reason: 'Prior month roster earned',
            });
          }
        }
        if (!hasLedgerUsed && p.rosterUsed > 0) {
          runningAuto -= p.rosterUsed;
          if (p.usedDetails && p.usedDetails.length > 0) {
            carryForwardDetails.push(...p.usedDetails);
          } else {
            carryForwardDetails.push({
              kind: 'used',
              amount: p.rosterUsed,
              dateLabel: `${formatDateDmy(p.periodStart)} – ${formatDateDmy(p.periodEnd)}`,
              reason: 'Prior month GOFF used',
            });
          }
        }
      }

      for (const e of postAnchorPriorEntries) {
        if (!consumedEntryIds.has(e.id)) {
          applyPriorLedgerDelta(e);
        }
      }
      autoBaseline = runningAuto;
    } else {
      let hasPrevMonthNonOpeningLedger = false;
      for (const e of postAnchorPriorEntries) {
        if (prevPeriodStart && e.effectiveDate >= prevPeriodStart) {
          hasPrevMonthNonOpeningLedger = true;
        }
        applyPriorLedgerDelta(e);
      }
      autoBaseline = runningAuto + (hasPrevMonthNonOpeningLedger ? 0 : prevAutoCarryForward);
    }
  }

  let baseline: number;
  let isManualBaseline = false;

  if (manualOpeningIdx >= 0) {
    isManualBaseline = true;
    const manualOpening = staffEntries[manualOpeningIdx];
    baseline = manualOpening?.amount ?? 0;

    for (let i = manualOpeningIdx + 1; i < staffEntries.length; i += 1) {
      const e = staffEntries[i];
      if (!e || e.transactionType === 'opening_balance') continue;
      if (isCurrentPeriodEntry(e)) {
        applyNonOpeningToCurrent(e);
      }
    }
  } else {
    baseline = autoBaseline;
    for (const e of staffEntries) {
      if (e.transactionType === 'opening_balance') continue;
      if (isCurrentPeriodEntry(e)) {
        applyNonOpeningToCurrent(e);
      }
    }
  }

  return {
    position: {
      staffId,
      openingBalance: baseline,
      earned: ledgerEarned + displacementEarns,
      used: ledgerUsed,
      activeReservations: 0,
    },
    baseline,
    autoBaseline,
    isManualBaseline,
    ledgerEarned,
    ledgerUsed,
    displacementEarns,
    ledgerEarnedDetails,
    ledgerUsedDetails,
    carryForwardDetails,
  };
}

export interface OffDisplacementWeeklyOffContext {
  readonly periodStart: string;
  readonly periodEnd: string;
  readonly people: readonly StaffRosterIdentity[];
  readonly adjacentAssignments?: readonly Assignment[];
  readonly configuration: VersionedRuleConfiguration;
}

/**
 * Detects whether operational schedule changes displaced a planned normal weekly `OFF`
 * with a duty shift providing emergency coverage, qualifying the doctor for +1 GOFF accrual.
 * Leave codes (`AL`, `MC`, `EL`, `HKA`, `GHKA`, `COURSE`, `GOFF`, etc.) never qualify.
 *
 * When `weeklyContext` is provided, only displacements that actually leave the doctor's
 * weekly `OFF` entitlement short (after accounting for replacement/surplus normal `OFF`s
 * in the same or later weeks) warrant a GOFF accrual.
 */
export function detectOffDisplacementGoffAccruals(
  plannedAssignments: readonly Assignment[],
  currentAssignments: readonly Assignment[],
  shiftSemantics: readonly ShiftSemanticDefinition[],
  weeklyContext?: OffDisplacementWeeklyOffContext,
): GoffDisplacementCandidate[] {
  const coverageCodes = new Set(
    shiftSemantics.filter((s) => s.providesCoverage).map((s) => s.shiftCode.toUpperCase()),
  );
  const displacesOffCodes = new Set(
    shiftSemantics.filter((s) => s.displacesOffEarnsGoff).map((s) => s.shiftCode.toUpperCase()),
  );

  const plannedMap = new Map<string, Assignment>();
  for (const p of plannedAssignments) {
    plannedMap.set(`${p.staffId}_${p.dutyDate}`, p);
  }

  const rawCandidates: GoffDisplacementCandidate[] = [];

  for (const cur of currentAssignments) {
    const key = `${cur.staffId}_${cur.dutyDate}`;
    const orig = plannedMap.get(key);

    if (!orig) continue;

    const origBase = normalizeShiftCode(orig.shiftCode).base;
    const curBase = normalizeShiftCode(cur.shiftCode).base;

    // Only normal weekly OFF qualifies for displacement GOFF; AL/MC/HKA/GOFF/etc. do not.
    if (origBase === 'OFF' && (coverageCodes.has(curBase) || displacesOffCodes.has(curBase))) {
      rawCandidates.push({
        staffId: cur.staffId,
        dutyDate: cur.dutyDate,
        originalShiftCode: orig.shiftCode,
        newShiftCode: cur.shiftCode,
        reason: `Displaced planned ${orig.shiftCode} with coverage shift ${cur.shiftCode} on ${cur.dutyDate}`,
      });
    }
  }

  if (!weeklyContext || rawCandidates.length === 0) {
    return rawCandidates;
  }

  const { periodStart, periodEnd, people, adjacentAssignments = [], configuration } = weeklyContext;
  const peopleById = new Map(people.map((p) => [p.id, p]));
  const weeks = getRosterWeeks(periodStart, periodEnd);
  const hasAdjacent = adjacentAssignments.length > 0;

  const currentByStaff = new Map<number, Map<string, string>>();
  for (const a of adjacentAssignments) {
    if (a.dutyDate >= periodStart && a.dutyDate <= periodEnd) continue;
    let map = currentByStaff.get(a.staffId);
    if (!map) {
      map = new Map<string, string>();
      currentByStaff.set(a.staffId, map);
    }
    map.set(a.dutyDate, a.shiftCode);
  }
  for (const a of currentAssignments) {
    let map = currentByStaff.get(a.staffId);
    if (!map) {
      map = new Map<string, string>();
      currentByStaff.set(a.staffId, map);
    }
    map.set(a.dutyDate, a.shiftCode);
  }

  const plannedByStaff = new Map<number, Map<string, string>>();
  for (const p of plannedAssignments) {
    let map = plannedByStaff.get(p.staffId);
    if (!map) {
      map = new Map<string, string>();
      plannedByStaff.set(p.staffId, map);
    }
    map.set(p.dutyDate, p.shiftCode);
  }

  const candidatesByStaff = new Map<number, GoffDisplacementCandidate[]>();
  for (const c of rawCandidates) {
    const arr = candidatesByStaff.get(c.staffId) ?? [];
    arr.push(c);
    candidatesByStaff.set(c.staffId, arr);
  }

  const warranted: GoffDisplacementCandidate[] = [];

  for (const [staffId, staffCandidates] of candidatesByStaff.entries()) {
    const person = peopleById.get(staffId);
    if (!person) {
      warranted.push(...staffCandidates);
      continue;
    }

    const staffCurrent = currentByStaff.get(staffId) ?? new Map<string, string>();
    const staffPlanned = plannedByStaff.get(staffId) ?? new Map<string, string>();

    type WeekEvalEntry = {
      week: (typeof weeks)[number];
      offResult: WeeklyOffResult;
      tracker?: { remaining: number };
    };
    const weekEntries: WeekEvalEntry[] = [];
    const openDeficits: Array<{ remaining: number }> = [];

    for (const week of weeks) {
      const inServiceDaysInWeek = week.dates.filter((d) =>
        isStaffInServiceOnDate(person, d),
      ).length;
      if (inServiceDaysInWeek === 0) continue;

      const shiftMap = new Map<string, string>();
      for (const d of week.dates) {
        const code = staffCurrent.get(d);
        if (code) shiftMap.set(d, code);
      }

      const offResult = evaluateWeeklyOffForStaff(
        staffId,
        week,
        shiftMap,
        configuration.weeklyOffPolicy,
        configuration.nightQualifyingCodes,
        configuration.semantics,
        hasAdjacent,
        inServiceDaysInWeek < 7,
      );

      if (offResult.status === 'short') {
        const deficit = Math.max(1, offResult.requiredOff - offResult.actualOff);
        const tracker = { remaining: deficit };
        openDeficits.push(tracker);
        weekEntries.push({ week, offResult, tracker });
      } else {
        // Match prior short weeks ONLY against surplus normal OFFs (not GOFFs)
        let surplusOff = Math.max(0, offResult.actualOff - offResult.requiredOff);
        while (surplusOff > 0 && openDeficits.length > 0) {
          const head = openDeficits[0];
          if (!head) break;
          const used = Math.min(surplusOff, head.remaining);
          surplusOff -= used;
          head.remaining -= used;
          if (head.remaining <= 0) {
            openDeficits.shift();
          }
        }
        weekEntries.push({ week, offResult });
      }
    }

    const includedKeys = new Set<string>();
    const weekDatesSet = new Set<string>();

    for (const entry of weekEntries) {
      for (const d of entry.week.dates) {
        weekDatesSet.add(d);
      }

      let warrantedCount = 0;
      if (entry.offResult.status === 'short') {
        warrantedCount = entry.tracker?.remaining ?? 0;
      } else if (entry.offResult.status === 'provisional') {
        let plannedInPeriodOff = 0;
        let currentInPeriodOff = 0;
        for (const d of entry.week.dates) {
          if (d < periodStart || d > periodEnd) continue;
          const pCode = staffPlanned.get(d);
          if (pCode && normalizeShiftCode(pCode).base === 'OFF') {
            plannedInPeriodOff += 1;
          }
          const cCode = staffCurrent.get(d);
          if (cCode && normalizeShiftCode(cCode).base === 'OFF') {
            currentInPeriodOff += 1;
          }
        }
        const netLoss = Math.max(0, plannedInPeriodOff - currentInPeriodOff);
        const shortFromReq = Math.max(0, entry.offResult.requiredOff - entry.offResult.actualOff);
        warrantedCount = Math.min(shortFromReq, netLoss);
      }

      if (warrantedCount <= 0) continue;

      const weekCands = staffCandidates
        .filter((c) => entry.week.dates.includes(c.dutyDate))
        .sort((a, b) => a.dutyDate.localeCompare(b.dutyDate));

      for (const c of weekCands.slice(0, warrantedCount)) {
        const key = `${c.staffId}:${c.dutyDate}`;
        if (!includedKeys.has(key)) {
          includedKeys.add(key);
          warranted.push(c);
        }
      }
    }

    // Preserve any candidate whose date fell outside evaluated weeks
    for (const c of staffCandidates) {
      if (!weekDatesSet.has(c.dutyDate)) {
        const key = `${c.staffId}:${c.dutyDate}`;
        if (!includedKeys.has(key)) {
          includedKeys.add(key);
          warranted.push(c);
        }
      }
    }
  }

  return warranted;
}
