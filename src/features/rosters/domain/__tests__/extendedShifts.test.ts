import { describe, expect, it } from 'vitest';
import { applyExtendedModifier, computeAutoExtendedUpdates } from '../extendedShifts';
import { CANONICAL_SHIFT_SEMANTICS } from '../semantics';
import type { Assignment, StaffRosterIdentity } from '../types';

const SHIFT_MO: StaffRosterIdentity = {
  id: 1,
  staffCode: 'MO-01',
  rosterName: 'Dr Afif',
  displayName: 'Dr Afif',
  staffGroup: 'MO | Shift',
  active: true,
};

const OH_CLINICAL_MO: StaffRosterIdentity = {
  id: 2,
  staffCode: 'MO-02',
  rosterName: 'Dr Siti',
  displayName: 'Dr Siti',
  staffGroup: 'MO | Office Hour Clinical',
  active: true,
};

describe('Auto Extended (EX) Shift Helper', () => {
  it('adds and removes (X) on AM/PM while preserving (S) and leaving other shifts untouched', () => {
    expect(applyExtendedModifier('AM', true)).toBe('AM (X)');
    expect(applyExtendedModifier('PM (S)', true)).toBe('PM (S) (X)');
    expect(applyExtendedModifier('AM (S) (X)', false)).toBe('AM (S)');
    expect(applyExtendedModifier('PM (X)', false)).toBe('PM');
    expect(applyExtendedModifier('OFF', true)).toBe('OFF');
    expect(applyExtendedModifier('ON1', true)).toBe('ON1');
  });

  it('applies (X) to AM/PM in weeks without nights and strips (X) in weeks with nights', () => {
    // Week 1: 2027-01-04..10 (no night shifts) -> AM and PM (S) should gain (X)
    // Week 2: 2027-01-11..17 (has ON1) -> AM (X) and PM (S) (X) should lose (X)
    const map = new Map<string, string>([
      ['1:2027-01-04', 'AM'],
      ['1:2027-01-05', 'PM (S)'],
      ['1:2027-01-06', 'OFF'],
      ['1:2027-01-11', 'AM (X)'],
      ['1:2027-01-12', 'PM (S) (X)'],
      ['1:2027-01-13', 'ON1'],
      ['2:2027-01-04', 'AM'], // OH Clinical should be skipped
    ]);

    const updates = computeAutoExtendedUpdates({
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      staffList: [SHIFT_MO, OH_CLINICAL_MO],
      currentShiftMap: map,
      semantics: CANONICAL_SHIFT_SEMANTICS,
    });

    expect(updates.get('1:2027-01-04')).toBe('AM (X)');
    expect(updates.get('1:2027-01-05')).toBe('PM (S) (X)');
    expect(updates.has('1:2027-01-06')).toBe(false);
    expect(updates.get('1:2027-01-11')).toBe('AM');
    expect(updates.get('1:2027-01-12')).toBe('PM (S)');
    expect(updates.has('2:2027-01-04')).toBe(false);
  });

  it('checks previous month adjacentAssignments for boundary weeks and never mutates prior month', () => {
    // Boundary week: Mon 2026-12-28..Sun 2027-01-03
    // Previous month has ON1 on 2026-12-29 -> Jan 1..3 AM (X) should become AM
    const adjacent: Assignment[] = [{ staffId: 1, dutyDate: '2026-12-29', shiftCode: 'ON1' }];
    const map = new Map<string, string>([['1:2027-01-01', 'AM (X)']]);

    const updates = computeAutoExtendedUpdates({
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      staffList: [SHIFT_MO],
      currentShiftMap: map,
      adjacentAssignments: adjacent,
      touchedCells: [{ staffId: 1, dutyDate: '2027-01-01' }],
      semantics: CANONICAL_SHIFT_SEMANTICS,
    });

    expect(updates.get('1:2027-01-01')).toBe('AM');
    expect(updates.has('1:2026-12-29')).toBe(false);
  });

  it('scopes updates strictly to touchedCells weeks when provided', () => {
    const map = new Map<string, string>([
      ['1:2027-01-04', 'AM'], // Week 2
      ['1:2027-01-11', 'AM'], // Week 3
    ]);

    const updates = computeAutoExtendedUpdates({
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      staffList: [SHIFT_MO],
      currentShiftMap: map,
      touchedCells: [{ staffId: 1, dutyDate: '2027-01-04' }],
      semantics: CANONICAL_SHIFT_SEMANTICS,
    });

    expect(updates.get('1:2027-01-04')).toBe('AM (X)');
    expect(updates.has('1:2027-01-11')).toBe(false);
  });
});
