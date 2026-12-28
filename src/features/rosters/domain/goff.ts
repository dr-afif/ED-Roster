/**
 * Pure Compensatory Rest (GOFF) Domain Module (02_TARGET_ARCHITECTURE.md, TASK-005).
 * Deterministic balance calculation and accrual detection for Emergency Department doctors.
 */

import { normalizeShiftCode } from './semantics';
import type {
  Assignment,
  GoffLedgerEntry,
  GoffPosition,
  ShiftSemanticDefinition,
} from './types';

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
}

/**
 * Computes the effective GOFF position for a staff member in a specific roster period,
 * combining `goff_ledger` entries (`opening_balance`, `earned`, `used`, `adjustment`, `expired`),
 * previous-period auto carry-forward, and live off-displacement accruals.
 */
export function computePeriodGoffPosition(params: {
  staffId: number;
  entries: readonly GoffLedgerEntry[];
  periodId?: number | null;
  periodStart: string;
  periodEnd: string;
  prevPeriodStart?: string;
  prevAutoCarryForward: number;
  displacementEarns?: number;
}): PeriodGoffBreakdown {
  const {
    staffId,
    entries,
    periodId,
    periodStart,
    periodEnd,
    prevPeriodStart,
    prevAutoCarryForward,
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

  let baseline: number;
  let isManualBaseline = false;
  let ledgerEarned = 0;
  let ledgerUsed = 0;

  const applyNonOpeningToCurrent = (e: GoffLedgerEntry) => {
    switch (e.transactionType) {
      case 'earned':
        ledgerEarned += e.amount;
        break;
      case 'used':
        ledgerUsed += e.amount;
        break;
      case 'adjustment':
        if (e.amount >= 0) ledgerEarned += e.amount;
        else ledgerUsed += -e.amount;
        break;
      case 'expired':
        ledgerUsed += e.amount;
        break;
      default:
        break;
    }
  };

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
    let priorOpeningIdx = -1;
    for (let i = staffEntries.length - 1; i >= 0; i -= 1) {
      const e = staffEntries[i];
      if (e && e.transactionType === 'opening_balance' && e.effectiveDate < periodStart) {
        priorOpeningIdx = i;
        break;
      }
    }

    const startIdx = priorOpeningIdx >= 0 ? priorOpeningIdx : 0;
    let priorLedgerNet = 0;
    let hasPriorLedgerEntries = false;
    let hasPrevMonthLedgerEntry = false;

    for (let i = startIdx; i < staffEntries.length; i += 1) {
      const e = staffEntries[i];
      if (!e) continue;

      if (isCurrentPeriodEntry(e)) {
        if (e.transactionType !== 'opening_balance') {
          applyNonOpeningToCurrent(e);
        }
        continue;
      }

      if (e.effectiveDate < periodStart) {
        hasPriorLedgerEntries = true;
        if (prevPeriodStart && e.effectiveDate >= prevPeriodStart) {
          hasPrevMonthLedgerEntry = true;
        }
        switch (e.transactionType) {
          case 'opening_balance':
          case 'earned':
          case 'adjustment':
            priorLedgerNet += e.amount;
            break;
          case 'used':
          case 'expired':
            priorLedgerNet -= e.amount;
            break;
        }
      }
    }

    if (!hasPriorLedgerEntries) {
      baseline = prevAutoCarryForward;
    } else {
      baseline = priorLedgerNet + (hasPrevMonthLedgerEntry ? 0 : prevAutoCarryForward);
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
    autoBaseline: prevAutoCarryForward,
    isManualBaseline,
    ledgerEarned,
    ledgerUsed,
    displacementEarns,
  };
}

/**
 * Detects whether operational schedule changes displaced a planned normal OFF or GOFF
 * with a duty shift providing emergency coverage, qualifying the doctor for +1 GOFF accrual.
 */
export function detectOffDisplacementGoffAccruals(
  plannedAssignments: readonly Assignment[],
  currentAssignments: readonly Assignment[],
  shiftSemantics: readonly ShiftSemanticDefinition[],
): GoffDisplacementCandidate[] {
  const coverageCodes = new Set(
    shiftSemantics.filter((s) => s.providesCoverage).map((s) => s.shiftCode.toUpperCase()),
  );
  const displacesOffCodes = new Set(
    shiftSemantics.filter((s) => s.displacesOffEarnsGoff).map((s) => s.shiftCode.toUpperCase()),
  );

  const offCodes = new Set(
    shiftSemantics
      .filter((s) => s.semanticClass === 'reset' && !s.providesCoverage)
      .map((s) => s.shiftCode.toUpperCase()),
  );
  // Guarantee common rest codes
  offCodes.add('OFF');
  offCodes.add('GOFF');

  const plannedMap = new Map<string, Assignment>();
  for (const p of plannedAssignments) {
    plannedMap.set(`${p.staffId}_${p.dutyDate}`, p);
  }

  const candidates: GoffDisplacementCandidate[] = [];

  for (const cur of currentAssignments) {
    const key = `${cur.staffId}_${cur.dutyDate}`;
    const orig = plannedMap.get(key);

    if (!orig) continue;

    const origBase = normalizeShiftCode(orig.shiftCode).base;
    const curBase = normalizeShiftCode(cur.shiftCode).base;

    // If planned was OFF or GOFF, and live duty became a coverage-providing or GOFF-accruing shift
    if (offCodes.has(origBase) && (coverageCodes.has(curBase) || displacesOffCodes.has(curBase))) {
      candidates.push({
        staffId: cur.staffId,
        dutyDate: cur.dutyDate,
        originalShiftCode: orig.shiftCode,
        newShiftCode: cur.shiftCode,
        reason: `Displaced planned ${orig.shiftCode} with coverage shift ${cur.shiftCode} on ${cur.dutyDate}`,
      });
    }
  }

  return candidates;
}
