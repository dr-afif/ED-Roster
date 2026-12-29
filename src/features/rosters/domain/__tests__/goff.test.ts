import { describe, expect, it } from 'vitest';
import {
  calculateStaffGoffBalance,
  computePeriodGoffPosition,
  computePriorPeriodGoffActivity,
  detectOffDisplacementGoffAccruals,
  GOFF_ROLLOVER_START_DATE,
  summarizeAllStaffGoffBalances,
} from '../goff';
import { CANONICAL_SHIFT_SEMANTICS } from '../semantics';
import type {
  Assignment,
  GoffLedgerEntry,
  StaffRosterIdentity,
  VersionedRuleConfiguration,
} from '../types';

describe('Compensatory Rest (GOFF) Domain Module', () => {
  it('calculates staff GOFF balance correctly with additions and deductions', () => {
    const entries: GoffLedgerEntry[] = [
      {
        id: 1,
        staffId: 101,
        transactionType: 'opening_balance',
        amount: 2,
        reason: 'Carried forward from 2026',
        effectiveDate: '2027-01-01',
        createdAt: '2027-01-01T00:00:00Z',
      },
      {
        id: 2,
        staffId: 101,
        transactionType: 'earned',
        amount: 1,
        reason: 'Displaced OFF on 2027-01-15 for emergency coverage',
        effectiveDate: '2027-01-15',
        createdAt: '2027-01-15T18:00:00Z',
      },
      {
        id: 3,
        staffId: 101,
        transactionType: 'used',
        amount: 1,
        reason: 'Taken as GOFF on 2027-01-20',
        effectiveDate: '2027-01-20',
        createdAt: '2027-01-20T00:00:00Z',
      },
      {
        id: 4,
        staffId: 102,
        transactionType: 'opening_balance',
        amount: 5,
        reason: 'Carried forward',
        effectiveDate: '2027-01-01',
        createdAt: '2027-01-01T00:00:00Z',
      },
    ];

    const balance101 = calculateStaffGoffBalance(entries, 101);
    expect(balance101.opening).toBe(2);
    expect(balance101.earned).toBe(1);
    expect(balance101.used).toBe(1);
    expect(balance101.netBalance).toBe(2); // 2 + 1 - 1 = 2

    const balance102 = calculateStaffGoffBalance(entries, 102);
    expect(balance102.netBalance).toBe(5);

    const balance103 = calculateStaffGoffBalance(entries, 103);
    expect(balance103.netBalance).toBe(0);
  });

  it('summarizes all staff balances into a lookup map', () => {
    const entries: GoffLedgerEntry[] = [
      {
        id: 1,
        staffId: 101,
        transactionType: 'opening_balance',
        amount: 3,
        reason: 'Opening',
        effectiveDate: '2027-01-01',
        createdAt: '2027-01-01T00:00:00Z',
      },
      {
        id: 2,
        staffId: 102,
        transactionType: 'opening_balance',
        amount: 1,
        reason: 'Opening',
        effectiveDate: '2027-01-01',
        createdAt: '2027-01-01T00:00:00Z',
      },
    ];

    const summary = summarizeAllStaffGoffBalances(entries);
    expect(summary.get(101)?.netBalance).toBe(3);
    expect(summary.get(102)?.netBalance).toBe(1);
  });

  it('detects OFF displacement earning GOFF when doctor is called into duty', () => {
    const planned: Assignment[] = [
      { staffId: 101, dutyDate: '2027-01-15', shiftCode: 'OFF' },
      { staffId: 102, dutyDate: '2027-01-15', shiftCode: 'AM' },
      { staffId: 103, dutyDate: '2027-01-15', shiftCode: 'OFF' },
    ];

    // In current, staff 101 replaces someone and works ON (coverage)
    // Staff 102 is changed to PM (coverage -> coverage, does not displace off)
    // Staff 103 takes AL (OFF -> AL, does not earn GOFF)
    const current: Assignment[] = [
      { staffId: 101, dutyDate: '2027-01-15', shiftCode: 'ON' },
      { staffId: 102, dutyDate: '2027-01-15', shiftCode: 'PM' },
      { staffId: 103, dutyDate: '2027-01-15', shiftCode: 'AL' },
    ];

    const accruals = detectOffDisplacementGoffAccruals(planned, current, CANONICAL_SHIFT_SEMANTICS);
    expect(accruals).toHaveLength(1);
    const firstAccrual = accruals[0];
    expect(firstAccrual?.staffId).toBe(101);
    expect(firstAccrual?.originalShiftCode).toBe('OFF');
    expect(firstAccrual?.newShiftCode).toBe('ON');
  });

  it('detects OFF displacement with modifiers (OFF (S) -> AM (X)) and MEDSB', () => {
    const planned: Assignment[] = [
      { staffId: 101, dutyDate: '2027-01-15', shiftCode: 'OFF (S)' },
      { staffId: 102, dutyDate: '2027-01-16', shiftCode: 'OFF' },
    ];
    const current: Assignment[] = [
      { staffId: 101, dutyDate: '2027-01-15', shiftCode: 'AM (X)' },
      { staffId: 102, dutyDate: '2027-01-16', shiftCode: 'MEDSB' },
    ];

    const accruals = detectOffDisplacementGoffAccruals(planned, current, CANONICAL_SHIFT_SEMANTICS);
    expect(accruals).toHaveLength(2);
  });

  it('computes period GOFF position including earned, used, adjustment, expired, and displacement accruals', () => {
    const entries: GoffLedgerEntry[] = [
      {
        id: 1,
        staffId: 101,
        periodId: 1,
        transactionType: 'opening_balance',
        amount: 2,
        reason: 'Opening',
        effectiveDate: '2026-11-01',
        createdAt: '2026-11-01T00:00:00Z',
      },
      {
        id: 2,
        staffId: 101,
        periodId: 1,
        transactionType: 'earned',
        amount: 1,
        reason: 'Nov accrual',
        effectiveDate: '2026-11-15',
        createdAt: '2026-11-15T00:00:00Z',
      },
      {
        id: 3,
        staffId: 101,
        periodId: 2,
        transactionType: 'adjustment',
        amount: 1,
        reason: 'Dec bonus',
        effectiveDate: '2026-12-02',
        createdAt: '2026-12-02T00:00:00Z',
      },
      {
        id: 4,
        staffId: 101,
        periodId: 2,
        transactionType: 'expired',
        amount: 1,
        reason: 'Expired credit',
        effectiveDate: '2026-12-10',
        createdAt: '2026-12-10T00:00:00Z',
      },
    ];

    const breakdown = computePeriodGoffPosition({
      staffId: 101,
      entries,
      periodId: 2,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      prevPeriodStart: '2026-11-01',
      prevAutoCarryForward: 5, // Nov ledger rows already exist, so Nov ledger net (3) is carried
      displacementEarns: 1,
    });

    expect(breakdown.baseline).toBe(3);
    expect(breakdown.isManualBaseline).toBe(false);
    expect(breakdown.ledgerEarned).toBe(1);
    expect(breakdown.ledgerUsed).toBe(1);
    expect(breakdown.displacementEarns).toBe(1);
    expect(breakdown.position).toEqual({
      staffId: 101,
      openingBalance: 3,
      earned: 2,
      used: 1,
      activeReservations: 0,
    });
  });

  it('rolls forward prior manual opening_balance minus prior roster GOFFs used (Dec manual 2, Dec used 1 -> Jan auto 1)', () => {
    const entries: GoffLedgerEntry[] = [
      {
        id: 1,
        staffId: 101,
        periodId: 10,
        transactionType: 'opening_balance',
        amount: 2,
        reason: 'Manual Dec baseline',
        effectiveDate: '2026-12-01',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    const jan = computePeriodGoffPosition({
      staffId: 101,
      entries,
      periodId: 11,
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      priorPeriodActivities: [
        {
          periodId: 10,
          periodStart: '2026-12-01',
          periodEnd: '2026-12-31',
          rosterEarned: 0,
          rosterUsed: 1,
        },
      ],
    });

    expect(jan.isManualBaseline).toBe(false);
    expect(jan.autoBaseline).toBe(1);
    expect(jan.baseline).toBe(1);
    expect(jan.position.openingBalance).toBe(1);
  });

  it('chains multi-month rollover from the latest manual anchor and without any manual anchor', () => {
    // Chain with Dec manual anchor = 2, Dec used 1 -> Jan starts 1, Jan earns 1 -> Feb starts 2
    const entriesWithAnchor: GoffLedgerEntry[] = [
      {
        id: 1,
        staffId: 101,
        periodId: 10,
        transactionType: 'opening_balance',
        amount: 2,
        reason: 'Manual Dec baseline',
        effectiveDate: '2026-12-01',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];
    const priorActivities = [
      {
        periodId: 10,
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        rosterEarned: 0,
        rosterUsed: 1,
      },
      {
        periodId: 11,
        periodStart: '2027-01-01',
        periodEnd: '2027-01-31',
        rosterEarned: 1,
        rosterUsed: 0,
      },
    ];

    const febAnchored = computePeriodGoffPosition({
      staffId: 101,
      entries: entriesWithAnchor,
      periodId: 12,
      periodStart: '2027-02-01',
      periodEnd: '2027-02-28',
      priorPeriodActivities: priorActivities,
    });
    expect(febAnchored.autoBaseline).toBe(2);
    expect(febAnchored.baseline).toBe(2);

    // Without any manual anchor: Dec (+2 earned, -1 used) -> Jan 1, Jan (+0 earned, -0 used) -> Feb 1
    const febNoAnchor = computePeriodGoffPosition({
      staffId: 101,
      entries: [],
      periodId: 12,
      periodStart: '2027-02-01',
      periodEnd: '2027-02-28',
      priorPeriodActivities: [
        {
          periodId: 10,
          periodStart: '2026-12-01',
          periodEnd: '2026-12-31',
          rosterEarned: 2,
          rosterUsed: 1,
        },
        {
          periodId: 11,
          periodStart: '2027-01-01',
          periodEnd: '2027-01-31',
          rosterEarned: 0,
          rosterUsed: 0,
        },
      ],
    });
    expect(febNoAnchor.autoBaseline).toBe(1);
    expect(febNoAnchor.baseline).toBe(1);
  });

  it('keeps accurate autoBaseline when current month is manually overridden and chains next month from the override', () => {
    const entries: GoffLedgerEntry[] = [
      {
        id: 1,
        staffId: 101,
        periodId: 10,
        transactionType: 'opening_balance',
        amount: 2,
        reason: 'Dec manual',
        effectiveDate: '2026-12-01',
        createdAt: '2026-12-01T00:00:00Z',
      },
      {
        id: 2,
        staffId: 101,
        periodId: 11,
        transactionType: 'opening_balance',
        amount: 4,
        reason: 'Jan manual override',
        effectiveDate: '2027-01-01',
        createdAt: '2027-01-01T00:00:00Z',
      },
    ];

    const activities = [
      {
        periodId: 10,
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        rosterEarned: 0,
        rosterUsed: 1,
      },
      {
        periodId: 11,
        periodStart: '2027-01-01',
        periodEnd: '2027-01-31',
        rosterEarned: 0,
        rosterUsed: 2,
      },
    ];

    const jan = computePeriodGoffPosition({
      staffId: 101,
      entries,
      periodId: 11,
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      priorPeriodActivities: activities,
    });
    expect(jan.isManualBaseline).toBe(true);
    expect(jan.baseline).toBe(4);
    expect(jan.autoBaseline).toBe(1);

    // Feb chains from Jan's manual 4 minus Jan's 2 used = 2 (ignoring Dec)
    const feb = computePeriodGoffPosition({
      staffId: 101,
      entries,
      periodId: 12,
      periodStart: '2027-02-01',
      periodEnd: '2027-02-28',
      priorPeriodActivities: activities,
    });
    expect(feb.isManualBaseline).toBe(false);
    expect(feb.autoBaseline).toBe(2);
    expect(feb.baseline).toBe(2);
  });

  it('computePriorPeriodGoffActivity skips phantom GOFFs on empty draft weeks and counts completed deficits, GOFFs used, and off-displacements', () => {
    const people: StaffRosterIdentity[] = [
      {
        id: 101,
        staffCode: 'MO-01',
        rosterName: 'Dr Afif',
        displayName: 'Dr Afif',
        staffGroup: 'medical_officer',
        active: true,
      },
      {
        id: 102,
        staffCode: 'MO-02',
        rosterName: 'Dr Siti',
        displayName: 'Dr Siti',
        staffGroup: 'medical_officer',
        active: true,
      },
    ];
    const config: VersionedRuleConfiguration = {
      schemaVersion: 1,
      weeklyOffPolicy: 'policy_b',
      maxConsecutiveDays: 6,
      consecutiveWarningThreshold: 7,
      nightQualifyingCodes: ['ON', 'ON1', 'ON2', 'PN', 'NIGHT', 'N'],
      nightSequencePatterns: [['ON1', 'ON2', 'PN']],
      requestDailyOffLimit: 3,
      requestMonthlyLimit: 10,
      requestWeekendLimit: 4,
      minRestHoursAfterNight: 24,
      staffingThresholds: [],
      semantics: CANONICAL_SHIFT_SEMANTICS,
    };

    // Week 2026-12-07..13: Dr Afif has 6 AM + 1 OFF (short 1 OFF, fully filled -> +1 earned), plus 1 GOFF later
    // Dr Siti has only 2 AM assigned in that week (5 blank -> 0 phantom earned), plus 1 OFF displaced to AM
    const planned: Assignment[] = [{ staffId: 102, dutyDate: '2026-12-15', shiftCode: 'OFF' }];
    const assignments: Assignment[] = [
      { staffId: 101, dutyDate: '2026-12-07', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-08', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-09', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-10', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-11', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-12', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-13', shiftCode: 'OFF' },
      { staffId: 101, dutyDate: '2026-12-14', shiftCode: 'GOFF' },
      { staffId: 102, dutyDate: '2026-12-07', shiftCode: 'AM' },
      { staffId: 102, dutyDate: '2026-12-08', shiftCode: 'AM' },
      { staffId: 102, dutyDate: '2026-12-15', shiftCode: 'AM' },
    ];

    const activity = computePriorPeriodGoffActivity({
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      people,
      assignments,
      plannedAssignments: planned,
      configuration: config,
    });

    expect(activity.get(101)).toMatchObject({ rosterEarned: 1, rosterUsed: 1 });
    expect(activity.get(101)?.earnedDetails).toEqual([
      {
        kind: 'earned',
        amount: 1,
        dateLabel: '07-12-2026 – 13-12-2026',
        reason: 'Missing weekly OFF',
      },
    ]);
    expect(activity.get(101)?.usedDetails).toEqual([
      {
        kind: 'used',
        amount: 1,
        dateLabel: '14-12-2026',
        reason: 'GOFF shift',
      },
    ]);
    expect(activity.get(102)).toMatchObject({ rosterEarned: 1, rosterUsed: 0 });
    expect(activity.get(102)?.earnedDetails).toEqual([
      {
        kind: 'earned',
        amount: 1,
        dateLabel: '15-12-2026',
        reason: 'Displaced OFF → AM',
      },
    ]);
  });

  it('disregards legacy months before Dec 2026 when rolloverStartDate is GOFF_ROLLOVER_START_DATE', () => {
    const entries: GoffLedgerEntry[] = [
      {
        id: 1,
        staffId: 101,
        periodId: 9,
        transactionType: 'opening_balance',
        amount: 9,
        reason: 'Legacy Nov baseline',
        effectiveDate: '2026-11-01',
        createdAt: '2026-11-01T00:00:00Z',
      },
      {
        id: 2,
        staffId: 101,
        periodId: 9,
        transactionType: 'earned',
        amount: 3,
        reason: 'Legacy Nov earned',
        effectiveDate: '2026-11-20',
        createdAt: '2026-11-20T00:00:00Z',
      },
      {
        id: 3,
        staffId: 101,
        periodId: 10,
        transactionType: 'opening_balance',
        amount: 2,
        reason: 'Manual Dec 2026 baseline',
        effectiveDate: '2026-12-01',
        createdAt: '2026-12-01T00:00:00Z',
      },
    ];

    const activities = [
      {
        periodId: 9,
        periodStart: '2026-11-01',
        periodEnd: '2026-11-30',
        rosterEarned: 5,
        rosterUsed: 0,
      },
      {
        periodId: 10,
        periodStart: '2026-12-01',
        periodEnd: '2026-12-31',
        rosterEarned: 0,
        rosterUsed: 1,
      },
    ];

    // Viewing Dec 2026: autoBaseline is 0 (Nov ignored), manual Dec baseline 2 is honored
    const dec = computePeriodGoffPosition({
      staffId: 101,
      entries,
      periodId: 10,
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      priorPeriodActivities: activities,
      rolloverStartDate: GOFF_ROLLOVER_START_DATE,
    });
    expect(dec.autoBaseline).toBe(0);
    expect(dec.isManualBaseline).toBe(true);
    expect(dec.baseline).toBe(2);

    // Viewing Jan 2027: rolls forward ONLY from Dec 2026 (2 - 1 = 1), ignoring Nov
    const jan = computePeriodGoffPosition({
      staffId: 101,
      entries,
      periodId: 11,
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      priorPeriodActivities: activities,
      rolloverStartDate: GOFF_ROLLOVER_START_DATE,
    });
    expect(jan.isManualBaseline).toBe(false);
    expect(jan.autoBaseline).toBe(1);
    expect(jan.baseline).toBe(1);

    // Staff 102 has legacy Nov activity (5 earned) and no manual Dec baseline: starts from 0 + Dec (1 - 0) = 1
    const janNoManualDec = computePeriodGoffPosition({
      staffId: 102,
      entries: [
        {
          id: 4,
          staffId: 102,
          periodId: 9,
          transactionType: 'opening_balance',
          amount: 4,
          reason: 'Legacy Nov',
          effectiveDate: '2026-11-01',
          createdAt: '2026-11-01T00:00:00Z',
        },
      ],
      periodId: 11,
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      priorPeriodActivities: [
        {
          periodId: 9,
          periodStart: '2026-11-01',
          periodEnd: '2026-11-30',
          rosterEarned: 5,
          rosterUsed: 0,
        },
        {
          periodId: 10,
          periodStart: '2026-12-01',
          periodEnd: '2026-12-31',
          rosterEarned: 1,
          rosterUsed: 0,
        },
      ],
      rolloverStartDate: GOFF_ROLLOVER_START_DATE,
    });
    expect(janNoManualDec.autoBaseline).toBe(1);
    expect(janNoManualDec.baseline).toBe(1);
  });

  it('computePriorPeriodGoffActivity does not double-count a displaced planned OFF as both displacement and missing weekly OFF', () => {
    const people: StaffRosterIdentity[] = [
      {
        id: 101,
        staffCode: 'MO-01',
        rosterName: 'Afiq',
        displayName: 'Dr Afiq',
        staffGroup: 'medical_officer',
        active: true,
      },
    ];
    const config: VersionedRuleConfiguration = {
      schemaVersion: 1,
      weeklyOffPolicy: 'policy_b',
      maxConsecutiveDays: 6,
      consecutiveWarningThreshold: 7,
      nightQualifyingCodes: ['ON', 'ON1', 'ON2', 'PN', 'NIGHT', 'N'],
      nightSequencePatterns: [['ON1', 'ON2', 'PN']],
      requestDailyOffLimit: 3,
      requestMonthlyLimit: 10,
      requestWeekendLimit: 4,
      minRestHoursAfterNight: 24,
      staffingThresholds: [],
      semantics: CANONICAL_SHIFT_SEMANTICS,
    };

    const planned: Assignment[] = [
      { staffId: 101, dutyDate: '2026-12-21', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-22', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-23', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-24', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-25', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-26', shiftCode: 'OFF (S)' },
      { staffId: 101, dutyDate: '2026-12-27', shiftCode: 'OFF' },
      { staffId: 101, dutyDate: '2026-12-28', shiftCode: 'GOFF' },
    ];
    const current: Assignment[] = planned.map((a) =>
      a.dutyDate === '2026-12-26' ? { ...a, shiftCode: 'PM (X)' } : a,
    );

    const activity = computePriorPeriodGoffActivity({
      periodStart: '2026-12-01',
      periodEnd: '2026-12-31',
      people,
      assignments: current,
      plannedAssignments: planned,
      configuration: config,
    });

    expect(activity.get(101)?.rosterEarned).toBe(1);
    expect(activity.get(101)?.rosterUsed).toBe(1);
    expect(activity.get(101)?.earnedDetails).toEqual([
      {
        kind: 'earned',
        amount: 1,
        dateLabel: '26-12-2026',
        reason: 'Displaced OFF (S) → PM (X)',
      },
    ]);
  });

  it('ignores displaced AL/MC/HKA/GOFF and only accrues displacement GOFF when weekly OFF entitlement is actually short', () => {
    const people: StaffRosterIdentity[] = [
      {
        id: 101,
        staffCode: 'MO-01',
        rosterName: 'Harinder',
        displayName: 'Dr Harinder',
        staffGroup: 'medical_officer',
        active: true,
      },
      {
        id: 102,
        staffCode: 'MO-02',
        rosterName: 'Afif',
        displayName: 'Dr Afif',
        staffGroup: 'medical_officer',
        active: true,
      },
      {
        id: 103,
        staffCode: 'MO-03',
        rosterName: 'Afiq',
        displayName: 'Dr Afiq',
        staffGroup: 'medical_officer',
        active: true,
      },
    ];
    const config: VersionedRuleConfiguration = {
      schemaVersion: 1,
      weeklyOffPolicy: 'policy_b',
      maxConsecutiveDays: 6,
      consecutiveWarningThreshold: 7,
      nightQualifyingCodes: ['ON', 'ON1', 'ON2', 'PN', 'NIGHT', 'N'],
      nightSequencePatterns: [['ON1', 'ON2', 'PN']],
      requestDailyOffLimit: 3,
      requestMonthlyLimit: 10,
      requestWeekendLimit: 4,
      minRestHoursAfterNight: 24,
      staffingThresholds: [],
      semantics: CANONICAL_SHIFT_SEMANTICS,
    };

    // Afif (102): AL -> OH, MC -> AM, HKA -> PM, GOFF -> AM must NEVER accrue displacement GOFF
    const leavePlanned: Assignment[] = [
      { staffId: 102, dutyDate: '2026-12-17', shiftCode: 'AL' },
      { staffId: 102, dutyDate: '2026-12-18', shiftCode: 'MC' },
      { staffId: 102, dutyDate: '2026-12-19', shiftCode: 'HKA' },
      { staffId: 102, dutyDate: '2026-12-20', shiftCode: 'GOFF' },
    ];
    const leaveCurrent: Assignment[] = [
      { staffId: 102, dutyDate: '2026-12-17', shiftCode: 'OH' },
      { staffId: 102, dutyDate: '2026-12-18', shiftCode: 'AM' },
      { staffId: 102, dutyDate: '2026-12-19', shiftCode: 'PM' },
      { staffId: 102, dutyDate: '2026-12-20', shiftCode: 'AM' },
    ];
    expect(
      detectOffDisplacementGoffAccruals(leavePlanned, leaveCurrent, CANONICAL_SHIFT_SEMANTICS),
    ).toEqual([]);

    // Harinder (101): Week 07-12..13-12 had 12-12 OFF -> PM (X), but replaced earlier in same week (2 OFFs total -> compliant)
    const harinderPlanned: Assignment[] = [
      { staffId: 101, dutyDate: '2026-12-07', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-08', shiftCode: 'OFF' },
      { staffId: 101, dutyDate: '2026-12-09', shiftCode: 'OFF' },
      { staffId: 101, dutyDate: '2026-12-10', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-11', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-12', shiftCode: 'OFF' },
      { staffId: 101, dutyDate: '2026-12-13', shiftCode: 'AM' },
    ];
    const harinderCurrent: Assignment[] = harinderPlanned.map((a) =>
      a.dutyDate === '2026-12-12' ? { ...a, shiftCode: 'PM (X)' } : a,
    );
    expect(
      detectOffDisplacementGoffAccruals(
        harinderPlanned,
        harinderCurrent,
        CANONICAL_SHIFT_SEMANTICS,
        {
          periodStart: '2026-12-07',
          periodEnd: '2026-12-13',
          people,
          configuration: config,
        },
      ),
    ).toEqual([]);

    // Surplus normal OFF in a later week also cancels displacement GOFF
    const surplusLaterPlanned: Assignment[] = [
      ...harinderPlanned.map((a) => (a.dutyDate === '2026-12-09' ? { ...a, shiftCode: 'AM' } : a)),
      { staffId: 101, dutyDate: '2026-12-14', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-15', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-16', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-17', shiftCode: 'AM' },
      { staffId: 101, dutyDate: '2026-12-18', shiftCode: 'OFF' },
      { staffId: 101, dutyDate: '2026-12-19', shiftCode: 'OFF' },
      { staffId: 101, dutyDate: '2026-12-20', shiftCode: 'OFF' },
    ];
    const surplusLaterCurrent: Assignment[] = surplusLaterPlanned.map((a) =>
      a.dutyDate === '2026-12-12' ? { ...a, shiftCode: 'PM (X)' } : a,
    );
    expect(
      detectOffDisplacementGoffAccruals(
        surplusLaterPlanned,
        surplusLaterCurrent,
        CANONICAL_SHIFT_SEMANTICS,
        {
          periodStart: '2026-12-07',
          periodEnd: '2026-12-20',
          people,
          configuration: config,
        },
      ),
    ).toEqual([]);

    // Afiq (103): Week 21-12..27-12 had 26-12 OFF (S) -> PM (X) leaving only 1 OFF, repaid by GOFF on 28-12 -> still warrants +1
    const afiqPlanned: Assignment[] = [
      { staffId: 103, dutyDate: '2026-12-21', shiftCode: 'AM' },
      { staffId: 103, dutyDate: '2026-12-22', shiftCode: 'AM' },
      { staffId: 103, dutyDate: '2026-12-23', shiftCode: 'AM' },
      { staffId: 103, dutyDate: '2026-12-24', shiftCode: 'AM' },
      { staffId: 103, dutyDate: '2026-12-25', shiftCode: 'AM' },
      { staffId: 103, dutyDate: '2026-12-26', shiftCode: 'OFF (S)' },
      { staffId: 103, dutyDate: '2026-12-27', shiftCode: 'OFF' },
      { staffId: 103, dutyDate: '2026-12-28', shiftCode: 'GOFF' },
    ];
    const afiqCurrent: Assignment[] = afiqPlanned.map((a) =>
      a.dutyDate === '2026-12-26' ? { ...a, shiftCode: 'PM (X)' } : a,
    );
    const afiqAccruals = detectOffDisplacementGoffAccruals(
      afiqPlanned,
      afiqCurrent,
      CANONICAL_SHIFT_SEMANTICS,
      {
        periodStart: '2026-12-21',
        periodEnd: '2026-12-28',
        people,
        configuration: config,
      },
    );
    expect(afiqAccruals).toHaveLength(1);
    expect(afiqAccruals[0]?.dutyDate).toBe('2026-12-26');
  });
});
