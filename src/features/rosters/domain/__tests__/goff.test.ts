import { describe, expect, it } from 'vitest';
import {
  calculateStaffGoffBalance,
  computePeriodGoffPosition,
  detectOffDisplacementGoffAccruals,
  summarizeAllStaffGoffBalances,
} from '../goff';
import { CANONICAL_SHIFT_SEMANTICS } from '../semantics';
import type { Assignment, GoffLedgerEntry } from '../types';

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
});
