import { formatDateDmy } from '@/shared/dates';
import { isResetShift, isTransparentShift, isWorkedShift, normalizeShiftCode } from './semantics';
import type { RosterIssue, SequenceResult, ShiftSemanticDefinition } from './types';

export type DailyAssignmentEntry = {
  readonly date: string;
  readonly shiftCode: string;
};

function diffCalendarDays(earlierDate: string, laterDate: string): number {
  const t1 = Date.parse(`${earlierDate}T00:00:00Z`);
  const t2 = Date.parse(`${laterDate}T00:00:00Z`);
  if (!Number.isFinite(t1) || !Number.isFinite(t2)) return 1;
  return Math.round((t2 - t1) / 86_400_000);
}

/**
 * Evaluates consecutive worked sequences and night rest/bundles for a single staff member across ordered dates.
 */
export function evaluateStaffSequences(
  staffId: number,
  staffName: string,
  orderedAssignments: readonly DailyAssignmentEntry[],
  maxConsecutiveDays = 6,
  customSemantics?: readonly ShiftSemanticDefinition[],
  periodBounds?: { readonly startDate: string; readonly endDate: string },
): {
  result: SequenceResult;
  issues: RosterIssue[];
} {
  const issues: RosterIssue[] = [];
  const excessiveSequences: { startDate: string; endDate: string; length: number }[] = [];
  const nightBundleIssues: { date: string; pattern: string; issue: string }[] = [];

  const isInPeriod = (date: string) =>
    !periodBounds || (date >= periodBounds.startDate && date <= periodBounds.endDate);

  let currentWorkedCount = 0;
  let currentSeqStartDate: string | null = null;
  let maxWorkedSequence = 0;

  for (let i = 0; i < orderedAssignments.length; i++) {
    const cur = orderedAssignments[i];
    if (!cur) continue;

    const prev = orderedAssignments[i - 1];
    const next = orderedAssignments[i + 1];

    if (prev && diffCalendarDays(prev.date, cur.date) > 1) {
      currentWorkedCount = 0;
      currentSeqStartDate = null;
    }

    const { base: curBase } = normalizeShiftCode(cur.shiftCode);
    const isWorked = isWorkedShift(cur.shiftCode, customSemantics);
    const isTrans = isTransparentShift(cur.shiftCode, customSemantics);
    const isReset = isResetShift(cur.shiftCode, customSemantics);

    // 1. CONSECUTIVE WORK EVALUATION
    if (isWorked) {
      currentWorkedCount += 1;
      if (!currentSeqStartDate) {
        currentSeqStartDate = cur.date;
      }
      if (isInPeriod(cur.date) && currentWorkedCount > maxWorkedSequence) {
        maxWorkedSequence = currentWorkedCount;
      }

      if (isInPeriod(cur.date) && currentWorkedCount > maxConsecutiveDays) {
        // Record or extend excessive sequence for consolidated stretch warning
        const existing = excessiveSequences.find((s) => s.startDate === currentSeqStartDate);
        if (existing) {
          existing.endDate = cur.date;
          existing.length = currentWorkedCount;
        } else if (currentSeqStartDate) {
          excessiveSequences.push({
            startDate: currentSeqStartDate,
            endDate: cur.date,
            length: currentWorkedCount,
          });
        }
      }
    } else if (isTrans) {
      // PN is transparent: neither increments nor resets the sequence
    } else if (isReset) {
      currentWorkedCount = 0;
      currentSeqStartDate = null;
    }

    if (!isInPeriod(cur.date)) {
      continue;
    }

    // 2. NIGHT BUNDLE AND REST EVALUATION
    const immediatePrev = prev && diffCalendarDays(prev.date, cur.date) === 1 ? prev : undefined;
    const immediateNext = next && diffCalendarDays(cur.date, next.date) === 1 ? next : undefined;
    const nextBase = immediateNext ? normalizeShiftCode(immediateNext.shiftCode).base : null;
    const prevBase = immediatePrev ? normalizeShiftCode(immediatePrev.shiftCode).base : null;

    // A: Single-night duty: ON, NIGHT, N, ND
    if (['ON', 'NIGHT', 'N', 'ND'].includes(curBase)) {
      if (immediateNext) {
        // If next shift is a worked shift (not PN and not reset), warn for lack of rest
        if (isWorkedShift(immediateNext.shiftCode, customSemantics)) {
          const issueDesc = `Night duty on ${formatDateDmy(cur.date)} followed directly by worked shift (${nextBase}) on ${formatDateDmy(immediateNext.date)} without required post-night rest (PN).`;
          nightBundleIssues.push({
            date: cur.date,
            pattern: `${curBase} -> ${nextBase}`,
            issue: issueDesc,
          });
          issues.push({
            id: `night-rest-${staffId}-${cur.date}`,
            code: 'insufficient_night_rest',
            severity: 'error',
            staffId,
            staffName,
            date: cur.date,
            message: `${staffName}: ${issueDesc}`,
            suggestion: `Assign PN or OFF on ${formatDateDmy(immediateNext.date)} following night shift.`,
          });
        }
      }
    }

    // B: Split bundle ON1: Should be followed by ON2 or PN
    if (curBase === 'ON1') {
      if (immediateNext) {
        if (nextBase !== 'ON2' && nextBase !== 'PN') {
          const issueDesc = `Bundle night ON1 on ${formatDateDmy(cur.date)} followed by ${nextBase} on ${formatDateDmy(immediateNext.date)}; expected ON2 or PN.`;
          nightBundleIssues.push({
            date: cur.date,
            pattern: `ON1 -> ${nextBase}`,
            issue: issueDesc,
          });
          issues.push({
            id: `bundle-on1-${staffId}-${cur.date}`,
            code: 'broken_night_bundle',
            severity: 'warning',
            staffId,
            staffName,
            date: cur.date,
            message: `${staffName}: ${issueDesc}`,
            suggestion: 'Follow ON1 with ON2 for a two-night bundle or PN for single night.',
          });
        }
      }
    }

    // C: Split bundle ON2: Should be preceded by ON1 and followed by PN
    if (curBase === 'ON2') {
      if (immediatePrev && prevBase !== 'ON1') {
        const issueDesc = `Bundle night ON2 on ${formatDateDmy(cur.date)} preceded by ${prevBase} on ${formatDateDmy(immediatePrev.date)}; expected ON1.`;
        nightBundleIssues.push({
          date: cur.date,
          pattern: `${prevBase} -> ON2`,
          issue: issueDesc,
        });
        issues.push({
          id: `bundle-on2-prev-${staffId}-${cur.date}`,
          code: 'broken_night_bundle',
          severity: 'warning',
          staffId,
          staffName,
          date: cur.date,
          message: `${staffName}: ${issueDesc}`,
          suggestion: 'Ensure ON2 is preceded by ON1.',
        });
      }

      if (immediateNext && nextBase !== 'PN') {
        const issueDesc = `Bundle night ON2 on ${formatDateDmy(cur.date)} followed by ${nextBase} on ${formatDateDmy(immediateNext.date)}; expected PN.`;
        nightBundleIssues.push({
          date: cur.date,
          pattern: `ON2 -> ${nextBase}`,
          issue: issueDesc,
        });
        issues.push({
          id: `bundle-on2-next-${staffId}-${cur.date}`,
          code: 'insufficient_night_rest',
          severity: 'error',
          staffId,
          staffName,
          date: cur.date,
          message: `${staffName}: ${issueDesc}`,
          suggestion: `Assign PN on ${formatDateDmy(immediateNext.date)} following two consecutive nights.`,
        });
      }
    }
  }

  for (const seq of excessiveSequences) {
    const inPeriodStart =
      periodBounds && seq.startDate < periodBounds.startDate
        ? periodBounds.startDate
        : seq.startDate;
    issues.push({
      id: `consecutive-${staffId}-${seq.startDate}-${seq.endDate}`,
      code: 'consecutive_work_exceeded',
      severity: 'warning',
      staffId,
      staffName,
      date: inPeriodStart,
      message: `${staffName} worked ${seq.length} consecutive shifts from ${formatDateDmy(seq.startDate)} to ${formatDateDmy(seq.endDate)} (maximum recommended is ${maxConsecutiveDays}).`,
      suggestion: `Assign a rest/leave day (OFF, AL, GHKA, etc.) between ${formatDateDmy(inPeriodStart)} and ${formatDateDmy(seq.endDate)} to break this ${seq.length}-day stretch.`,
    });
  }

  return {
    result: {
      staffId,
      maxWorkedSequence,
      excessiveSequences,
      nightBundleIssues,
    },
    issues,
  };
}
