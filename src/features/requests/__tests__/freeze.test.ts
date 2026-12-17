import { describe, expect, it } from 'vitest';
import {
  doesFreezeRuleMatchShift,
  formatFreezeDateRange,
  formatFreezeScopeLabel,
  getActiveFreezesForDate,
  getActiveFreezesInMonth,
  getBlockingFreezeForShift,
  getFreezePeriodStatus,
  isDateFullyFrozen,
  normalizeShiftCodes,
  type RequestFreezePeriod,
} from '../domain/freeze';

const ALL_FREEZE: RequestFreezePeriod = {
  id: 1,
  label: 'Raya Aidilfitri Blackout',
  start_date: '2027-03-10',
  end_date: '2027-03-14',
  scope: 'all',
  shift_codes: [],
  reason: 'Festive staffing protection',
  is_active: true,
};

const OFF_GROUP_FREEZE: RequestFreezePeriod = {
  id: 2,
  label: 'Audit Day Leave Lock',
  start_date: '2027-03-20',
  end_date: '2027-03-20',
  scope: 'off_group',
  shift_codes: [],
  reason: null,
  is_active: true,
};

const SPECIFIC_FREEZE: RequestFreezePeriod = {
  id: 3,
  label: 'Specific Night Lock',
  start_date: '2027-03-25',
  end_date: '2027-03-26',
  scope: 'specific',
  shift_codes: ['ON1', 'PM'],
  reason: 'Course coverage',
  is_active: true,
};

const PAUSED_FREEZE: RequestFreezePeriod = {
  id: 4,
  label: 'Paused Rule',
  start_date: '2027-03-10',
  end_date: '2027-03-30',
  scope: 'all',
  shift_codes: [],
  reason: null,
  is_active: false,
};

const SAMPLE_FREEZES: RequestFreezePeriod[] = [
  ALL_FREEZE,
  OFF_GROUP_FREEZE,
  SPECIFIC_FREEZE,
  PAUSED_FREEZE,
];

describe('Request Freeze Domain Helpers', () => {
  it('normalizes shift codes by trimming, uppercasing, and deduplicating', () => {
    expect(normalizeShiftCodes([' off ', 'AL', 'off', '', 'pm'])).toEqual(['OFF', 'AL', 'PM']);
  });

  it('matches shift codes accurately across all, off_group, and specific scopes', () => {
    expect(doesFreezeRuleMatchShift(ALL_FREEZE, 'AM')).toBe(true);
    expect(doesFreezeRuleMatchShift(ALL_FREEZE, 'OFF')).toBe(true);

    expect(doesFreezeRuleMatchShift(OFF_GROUP_FREEZE, 'OFF')).toBe(true);
    expect(doesFreezeRuleMatchShift(OFF_GROUP_FREEZE, 'AL')).toBe(true);
    expect(doesFreezeRuleMatchShift(OFF_GROUP_FREEZE, 'COURSE')).toBe(true);
    expect(doesFreezeRuleMatchShift(OFF_GROUP_FREEZE, 'AM')).toBe(false);
    expect(doesFreezeRuleMatchShift(OFF_GROUP_FREEZE, 'ON1')).toBe(false);

    expect(doesFreezeRuleMatchShift(SPECIFIC_FREEZE, 'on1')).toBe(true);
    expect(doesFreezeRuleMatchShift(SPECIFIC_FREEZE, 'PM')).toBe(true);
    expect(doesFreezeRuleMatchShift(SPECIFIC_FREEZE, 'AM')).toBe(false);
  });

  it('ignores paused/inactive freeze periods when resolving active freezes for a date', () => {
    const activeOn12 = getActiveFreezesForDate(SAMPLE_FREEZES, '2027-03-12');
    expect(activeOn12.map((r) => r.id)).toEqual([1]);
    expect(isDateFullyFrozen(SAMPLE_FREEZES, '2027-03-12')).toBe(true);

    const activeOn20 = getActiveFreezesForDate(SAMPLE_FREEZES, '2027-03-20');
    expect(activeOn20.map((r) => r.id)).toEqual([2]);
    expect(isDateFullyFrozen(SAMPLE_FREEZES, '2027-03-20')).toBe(false);
  });

  it('returns the blocking freeze rule only when date and shift code match', () => {
    expect(getBlockingFreezeForShift(SAMPLE_FREEZES, '2027-03-10', 'AM')?.id).toBe(1);
    expect(getBlockingFreezeForShift(SAMPLE_FREEZES, '2027-03-20', 'OFF')?.id).toBe(2);
    expect(getBlockingFreezeForShift(SAMPLE_FREEZES, '2027-03-20', 'AM')).toBeNull();
    expect(getBlockingFreezeForShift(SAMPLE_FREEZES, '2027-03-25', 'ON1')?.id).toBe(3);
    expect(getBlockingFreezeForShift(SAMPLE_FREEZES, '2027-03-25', 'OFF')).toBeNull();
    expect(getBlockingFreezeForShift(SAMPLE_FREEZES, '2027-03-28', 'OFF')).toBeNull();
  });

  it('finds active freezes overlapping a target YYYY-MM month', () => {
    expect(getActiveFreezesInMonth(SAMPLE_FREEZES, '2027-03').map((r) => r.id)).toEqual([1, 2, 3]);
    expect(getActiveFreezesInMonth(SAMPLE_FREEZES, '2027-04')).toEqual([]);
  });

  it('formats scope labels, single/range dates, and status badges', () => {
    expect(formatFreezeScopeLabel(ALL_FREEZE)).toBe('All Requests (Full Blackout)');
    expect(formatFreezeScopeLabel(OFF_GROUP_FREEZE)).toBe('OFF / Leave Group Only');
    expect(formatFreezeScopeLabel(SPECIFIC_FREEZE)).toBe('Specific: ON1, PM');

    expect(formatFreezeDateRange('2027-03-20', '2027-03-20')).toContain('20 Mar 2027');
    expect(formatFreezeDateRange('2027-03-10', '2027-03-14')).toContain('(5 days)');

    expect(getFreezePeriodStatus(PAUSED_FREEZE, '2027-03-15')).toBe('paused');
    expect(getFreezePeriodStatus(ALL_FREEZE, '2027-03-01')).toBe('upcoming');
    expect(getFreezePeriodStatus(ALL_FREEZE, '2027-03-12')).toBe('active');
    expect(getFreezePeriodStatus(ALL_FREEZE, '2027-03-15')).toBe('expired');
  });
});
