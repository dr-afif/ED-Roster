import { DEFAULT_TALLY_THRESHOLDS, type SharedTallyThresholds } from '@/shared/ui';
import { DEFAULT_STAFFING_THRESHOLDS } from './staffing';
import type { DayType, StaffingThreshold } from './types';

const DAY_TYPES: readonly DayType[] = ['weekday', 'weekend', 'holiday'];

export interface StaffingThresholdRowLike {
  readonly id?: number;
  readonly day_type: string;
  readonly shift_bucket: string;
  readonly min_staff: number;
  readonly target_staff: number;
}

export interface SyncedStaffingThresholdInput {
  readonly id?: number;
  readonly day_type: DayType;
  readonly shift_bucket: 'am' | 'pm' | 'night' | 'total';
  readonly min_staff: number;
  readonly target_staff: number;
}

/**
 * Extracts `tally_thresholds` from `rule_versions.config` when at least one finite numeric field is present.
 */
export function parseRawTallyThresholds(
  rawConfig?: Record<string, unknown> | null,
): SharedTallyThresholds | undefined {
  const rawTally = rawConfig?.tally_thresholds as Record<string, unknown> | undefined;
  if (!rawTally || typeof rawTally !== 'object') return undefined;

  const keys: Array<keyof SharedTallyThresholds> = [
    'amMin',
    'pmMin',
    'nightMin',
    'nightMax',
    'totalLeaveMax',
  ];
  const hasAnyFinite = keys.some((k) => Number.isFinite(Number(rawTally[k])));
  if (!hasAnyFinite) return undefined;

  return {
    amMin: Number.isFinite(Number(rawTally.amMin))
      ? Math.max(0, Number(rawTally.amMin))
      : DEFAULT_TALLY_THRESHOLDS.amMin,
    pmMin: Number.isFinite(Number(rawTally.pmMin))
      ? Math.max(0, Number(rawTally.pmMin))
      : DEFAULT_TALLY_THRESHOLDS.pmMin,
    nightMin: Number.isFinite(Number(rawTally.nightMin))
      ? Math.max(0, Number(rawTally.nightMin))
      : DEFAULT_TALLY_THRESHOLDS.nightMin,
    nightMax: Number.isFinite(Number(rawTally.nightMax))
      ? Math.max(0, Number(rawTally.nightMax))
      : DEFAULT_TALLY_THRESHOLDS.nightMax,
    totalLeaveMax: Number.isFinite(Number(rawTally.totalLeaveMax))
      ? Math.max(0, Number(rawTally.totalLeaveMax))
      : DEFAULT_TALLY_THRESHOLDS.totalLeaveMax,
  };
}

/**
 * Derives the unified Alert Thresholds object from `rule_versions.config.tally_thresholds`
 * or falls back to the weekday rows in `staffing_thresholds`.
 */
export function deriveTallyThresholds(
  rows: readonly StaffingThreshold[],
  rawConfig?: Record<string, unknown> | null,
): SharedTallyThresholds {
  const configTally = parseRawTallyThresholds(rawConfig);
  if (configTally) return configTally;

  const am = rows.find((r) => r.dayType === 'weekday' && r.shiftBucket === 'am');
  const pm = rows.find((r) => r.dayType === 'weekday' && r.shiftBucket === 'pm');
  const night = rows.find((r) => r.dayType === 'weekday' && r.shiftBucket === 'night');

  return {
    amMin: am ? am.minStaff : DEFAULT_TALLY_THRESHOLDS.amMin,
    pmMin: pm ? pm.minStaff : DEFAULT_TALLY_THRESHOLDS.pmMin,
    nightMin: night ? night.minStaff : DEFAULT_TALLY_THRESHOLDS.nightMin,
    nightMax: night ? Math.max(night.minStaff, night.targetStaff) : DEFAULT_TALLY_THRESHOLDS.nightMax,
    totalLeaveMax: DEFAULT_TALLY_THRESHOLDS.totalLeaveMax,
  };
}

/**
 * Reconciles `staffing_thresholds` rows with `rule_versions.config.tally_thresholds` so
 * Rules & Policies Staffing Minimums, Roster Alert Thresholds, and Rules Engine Guidance
 * always evaluate against the exact same numbers.
 */
export function reconcileStaffingThresholds(
  rows: readonly StaffingThreshold[],
  rawConfig?: Record<string, unknown> | null,
): StaffingThreshold[] {
  const configTally = parseRawTallyThresholds(rawConfig);
  const baseRows =
    rows.length > 0 || configTally ? rows : DEFAULT_STAFFING_THRESHOLDS;

  const weekdayAm = baseRows.find((r) => r.dayType === 'weekday' && r.shiftBucket === 'am');
  const weekdayPm = baseRows.find((r) => r.dayType === 'weekday' && r.shiftBucket === 'pm');
  const weekdayNight = baseRows.find((r) => r.dayType === 'weekday' && r.shiftBucket === 'night');

  const needsTallySync = Boolean(
    configTally &&
      (baseRows.length === 0 ||
        !weekdayAm ||
        !weekdayPm ||
        !weekdayNight ||
        weekdayAm.minStaff !== configTally.amMin ||
        weekdayPm.minStaff !== configTally.pmMin ||
        weekdayNight.minStaff !== configTally.nightMin ||
        weekdayNight.targetStaff !== Math.max(configTally.nightMin, configTally.nightMax)),
  );

  const result: StaffingThreshold[] = [];

  for (const dayType of DAY_TYPES) {
    const existingAm = baseRows.find((r) => r.dayType === dayType && r.shiftBucket === 'am');
    const existingPm = baseRows.find((r) => r.dayType === dayType && r.shiftBucket === 'pm');
    const existingNight = baseRows.find((r) => r.dayType === dayType && r.shiftBucket === 'night');

    const fallbackAm: StaffingThreshold = DEFAULT_STAFFING_THRESHOLDS.find(
      (r) => r.dayType === dayType && r.shiftBucket === 'am',
    ) ?? { dayType, shiftBucket: 'am', minStaff: 5, targetStaff: 7 };
    const fallbackPm: StaffingThreshold = DEFAULT_STAFFING_THRESHOLDS.find(
      (r) => r.dayType === dayType && r.shiftBucket === 'pm',
    ) ?? { dayType, shiftBucket: 'pm', minStaff: 5, targetStaff: 7 };
    const fallbackNight: StaffingThreshold = DEFAULT_STAFFING_THRESHOLDS.find(
      (r) => r.dayType === dayType && r.shiftBucket === 'night',
    ) ?? { dayType, shiftBucket: 'night', minStaff: 4, targetStaff: 4 };

    const am: StaffingThreshold =
      needsTallySync && configTally
        ? {
            dayType,
            shiftBucket: 'am',
            minStaff: configTally.amMin,
            targetStaff: Math.max(
              configTally.amMin,
              existingAm?.targetStaff ?? configTally.amMin,
            ),
          }
        : existingAm ?? fallbackAm;

    const pm: StaffingThreshold =
      needsTallySync && configTally
        ? {
            dayType,
            shiftBucket: 'pm',
            minStaff: configTally.pmMin,
            targetStaff: Math.max(
              configTally.pmMin,
              existingPm?.targetStaff ?? configTally.pmMin,
            ),
          }
        : existingPm ?? fallbackPm;

    const night: StaffingThreshold =
      needsTallySync && configTally
        ? {
            dayType,
            shiftBucket: 'night',
            minStaff: configTally.nightMin,
            targetStaff: Math.max(configTally.nightMin, configTally.nightMax),
          }
        : existingNight ?? fallbackNight;

    const total: StaffingThreshold = {
      dayType,
      shiftBucket: 'total',
      minStaff: am.minStaff + pm.minStaff + night.minStaff,
      targetStaff: am.targetStaff + pm.targetStaff + night.targetStaff,
    };

    result.push(am, pm, night, total);
  }

  return result;
}

/**
 * Builds the full 12-row `staffing_thresholds` payload from Roster Alert Thresholds.
 */
export function buildStaffingThresholdInputsFromTally(
  next: SharedTallyThresholds,
  existingRows: readonly StaffingThresholdRowLike[],
): SyncedStaffingThresholdInput[] {
  const payload: SyncedStaffingThresholdInput[] = [];

  for (const dayType of DAY_TYPES) {
    const findRow = (bucket: 'am' | 'pm' | 'night' | 'total') =>
      existingRows.find((r) => r.day_type === dayType && r.shift_bucket === bucket);

    const existingAm = findRow('am');
    const existingPm = findRow('pm');
    const existingNight = findRow('night');
    const existingTotal = findRow('total');

    const amTarget = Math.max(next.amMin, existingAm?.target_staff ?? next.amMin);
    const pmTarget = Math.max(next.pmMin, existingPm?.target_staff ?? next.pmMin);
    const nightTarget = Math.max(next.nightMin, next.nightMax);

    payload.push(
      {
        id: existingAm?.id,
        day_type: dayType,
        shift_bucket: 'am',
        min_staff: next.amMin,
        target_staff: amTarget,
      },
      {
        id: existingPm?.id,
        day_type: dayType,
        shift_bucket: 'pm',
        min_staff: next.pmMin,
        target_staff: pmTarget,
      },
      {
        id: existingNight?.id,
        day_type: dayType,
        shift_bucket: 'night',
        min_staff: next.nightMin,
        target_staff: nightTarget,
      },
      {
        id: existingTotal?.id,
        day_type: dayType,
        shift_bucket: 'total',
        min_staff: next.amMin + next.pmMin + next.nightMin,
        target_staff: amTarget + pmTarget + nightTarget,
      },
    );
  }

  return payload;
}

/**
 * Appends synced `total` rows to the 9 `am`/`pm`/`night` items edited in Rules & Policies.
 */
export function buildSyncedThresholdPayloadWithTotals(
  items: readonly {
    id?: number;
    day_type: DayType;
    shift_bucket: 'am' | 'pm' | 'night';
    min_staff: number;
    target_staff: number;
  }[],
  existingRows: readonly Pick<StaffingThresholdRowLike, 'id' | 'day_type' | 'shift_bucket'>[],
): SyncedStaffingThresholdInput[] {
  const payload: SyncedStaffingThresholdInput[] = items.map((item) => ({ ...item }));

  for (const dayType of DAY_TYPES) {
    const am = items.find((i) => i.day_type === dayType && i.shift_bucket === 'am');
    const pm = items.find((i) => i.day_type === dayType && i.shift_bucket === 'pm');
    const night = items.find((i) => i.day_type === dayType && i.shift_bucket === 'night');
    const existingTotal = existingRows.find(
      (r) => r.day_type === dayType && r.shift_bucket === 'total',
    );

    payload.push({
      id: existingTotal?.id,
      day_type: dayType,
      shift_bucket: 'total',
      min_staff: (am?.min_staff ?? 0) + (pm?.min_staff ?? 0) + (night?.min_staff ?? 0),
      target_staff: (am?.target_staff ?? 0) + (pm?.target_staff ?? 0) + (night?.target_staff ?? 0),
    });
  }

  return payload;
}
