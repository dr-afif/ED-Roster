import { describe, expect, it } from 'vitest';
import { computeRosterTallies } from '../memberTallies';
import type { StaffRosterIdentity } from '../types';

describe('computeRosterTallies OH and workMode handling', () => {
  it('counts OH in memberTally.totalWorked for oh_non_clinical while excluding them from dailyTally clinical coverage', () => {
    const staffList: StaffRosterIdentity[] = [
      {
        id: 1,
        staffCode: 'MO-01',
        rosterName: 'Dr. Afif',
        displayName: 'Dr. Afif',
        staffGroup: 'SUPER-ADMIN | Office Hour (Non-Clinical)',
        active: true,
      },
    ];

    const { dailyTally, memberTally } = computeRosterTallies({
      periodDates: ['2026-12-01', '2026-12-02', '2026-12-03'],
      staffList,
      assignments: [
        { staffId: 1, dutyDate: '2026-12-01', shiftCode: 'OH' },
        { staffId: 1, dutyDate: '2026-12-02', shiftCode: 'AL' },
        { staffId: 1, dutyDate: '2026-12-03', shiftCode: 'OFF' },
      ],
    });

    expect(dailyTally.get('2026-12-01')).toEqual({
      am: 0,
      pm: 0,
      night: 0,
      pn: 0,
      leave: 0,
      empty: 0,
    });
    expect(dailyTally.get('2026-12-02')).toEqual({
      am: 0,
      pm: 0,
      night: 0,
      pn: 0,
      leave: 0,
      empty: 0,
    });

    const mem = memberTally.get(1);
    expect(mem).toMatchObject({
      am: 0,
      totalWorked: 1,
      al: 1,
      leave: 1,
      off: 1,
    });
  });

  it('counts OH as AM for oh_clinical in both dailyTally and memberTally', () => {
    const staffList: StaffRosterIdentity[] = [
      {
        id: 2,
        staffCode: 'MO-02',
        rosterName: 'Dr. ClinOH',
        displayName: 'Dr. ClinOH',
        staffGroup: 'MO | Office Hour (Clinical)',
        active: true,
      },
    ];

    const { dailyTally, memberTally } = computeRosterTallies({
      periodDates: ['2026-12-01'],
      staffList,
      assignments: [{ staffId: 2, dutyDate: '2026-12-01', shiftCode: 'OH' }],
    });

    expect(dailyTally.get('2026-12-01')).toMatchObject({ am: 1, leave: 0, empty: 0 });
    expect(memberTally.get(2)).toMatchObject({ am: 1, totalWorked: 1, leave: 0 });
  });

  it('keeps shift-MO OH out of dailyTally.am (counted in dailyTally.leave) while counting it in memberTally.totalWorked', () => {
    const staffList: StaffRosterIdentity[] = [
      {
        id: 3,
        staffCode: 'MO-03',
        rosterName: 'Dr. ShiftMO',
        displayName: 'Dr. ShiftMO',
        staffGroup: 'MO | Shift',
        active: true,
      },
    ];

    const { dailyTally, memberTally } = computeRosterTallies({
      periodDates: ['2026-12-01'],
      staffList,
      assignments: [{ staffId: 3, dutyDate: '2026-12-01', shiftCode: 'OH' }],
    });

    expect(dailyTally.get('2026-12-01')).toMatchObject({ am: 0, leave: 1, empty: 0 });
    expect(memberTally.get(3)).toMatchObject({ am: 0, totalWorked: 1, leave: 0 });
  });
});
