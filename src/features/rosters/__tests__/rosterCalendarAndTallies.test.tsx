import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { render, screen, fireEvent } from '@testing-library/react';
import { RosterCalendarView } from '../components/RosterCalendarView';
import { RosterGrid } from '../components/RosterGrid';
import { RosterTallyTables } from '../components/RosterTallyTables';
import {
  computeLiveGhkaByStaff,
  mergePublishedAssignmentsWithAmendments,
} from '../domain/ghkaLive';
import { sortStaffByWorkMode, type RosterIssue, type StaffRosterIdentity } from '../domain/types';

describe('RosterCalendarView (Duty Timetable & EP Coverage)', () => {
  const periodDates = ['2027-01-01', '2027-01-02', '2027-01-03'];
  const staffList = [
    {
      id: 1,
      staffCode: 'MO-01',
      rosterName: 'Dr Afif',
      displayName: 'Dr Muhammad Afif',
      staffGroup: 'Emergency Physician',
      active: true,
    },
    {
      id: 2,
      staffCode: 'MO-02',
      rosterName: 'Dr Siti',
      displayName: 'Dr Siti Aminah',
      staffGroup: 'Medical Officer',
      active: true,
    },
    {
      id: 3,
      staffCode: 'MO-03',
      rosterName: 'Dr Tan',
      displayName: 'Dr Tan Wei',
      staffGroup: 'Medical Officer',
      active: true,
    },
  ];

  const assignments = [
    { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'AM' },
    { staffId: 3, dutyDate: '2027-01-01', shiftCode: 'PM' },
    { staffId: 2, dutyDate: '2027-01-02', shiftCode: 'ND' },
  ];

  const epAssignments = [
    {
      id: 1,
      period_id: 1,
      duty_date: '2027-01-01',
      slot_type: 'EP_OFFICE_HOUR' as const,
      physician_names: 'Dr Afif',
      updated_at: '2027-01-01T00:00:00Z',
      updated_by: null,
    },
    {
      id: 2,
      period_id: 1,
      duty_date: '2027-01-01',
      slot_type: 'EP_ONCALL' as const,
      physician_names: 'Dr Afif',
      updated_at: '2027-01-01T00:00:00Z',
      updated_by: null,
    },
  ];

  const holidays = [{ date: '2027-01-01', name: "New Year's Day" }];

  it('renders calendar headers and daily duty assignments', () => {
    render(
      <RosterCalendarView
        periodDates={periodDates}
        staffList={staffList}
        assignments={assignments}
        epAssignments={epAssignments}
        holidays={holidays}
        isEditable={false}
      />,
    );

    expect(screen.getByText('DATE')).toBeInTheDocument();
    expect(screen.getByText('DAY')).toBeInTheDocument();
    expect(screen.getByText('MEDICAL OFFICER')).toBeInTheDocument();
    expect(screen.getByText('EMERGENCY PHYSICIAN')).toBeInTheDocument();

    // Verify MO and EP assignments for Day 1 (uppercase short names rendered)
    expect(screen.getAllByText('Siti').length).toBeGreaterThan(0);
    expect(screen.getByText('Tan')).toBeInTheDocument();
    expect(screen.getAllByText('DR Afif').length).toBeGreaterThan(0);
    expect(screen.getByText("New Year's Day")).toBeInTheDocument();
  });

  it('requires entering Edit EP mode before showing toolbar or applying stamps', () => {
    const mockUpdate = vi.fn();
    const mockBatchUpdate = vi.fn();

    render(
      <RosterCalendarView
        periodDates={periodDates}
        staffList={staffList}
        assignments={assignments}
        epAssignments={epAssignments}
        holidays={holidays}
        isEditable={true}
        onUpdateEpAssignment={mockUpdate}
        onBatchUpdateEpAssignments={mockBatchUpdate}
      />,
    );

    // In default view mode, painter toolbar is NOT visible
    expect(screen.queryByText(/EP 1-Click Painter/i)).toBeNull();

    // Enter Edit EP Mode
    const editEpBtn = screen.getByRole('button', { name: /Edit EP/i });
    fireEvent.click(editEpBtn);

    expect(screen.getByText(/EP 1-Click Painter/i)).toBeInTheDocument();

    // Select Dr Afif stamp
    const epStampBtn = screen.getByRole('button', { name: /^Dr Afif$/i });
    fireEvent.click(epStampBtn);

    expect(screen.getByText(/Active: Dr Afif/i)).toBeInTheDocument();

    // Batch fill weekdays
    const fillWeekdaysBtn = screen.getByRole('button', { name: /Fill Weekdays \(OH\)/i });
    fireEvent.click(fillWeekdaysBtn);

    expect(mockBatchUpdate).toHaveBeenCalledTimes(1);

    // Done editing exits edit mode
    const doneBtn = screen.getByRole('button', { name: /Done EP/i });
    fireEvent.click(doneBtn);
    expect(screen.queryByText(/EP 1-Click Painter/i)).toBeNull();
  });

  it('auto-saves and deselects an active EP inline edit cell when clicking outside', () => {
    const mockUpdate = vi.fn();

    render(
      <RosterCalendarView
        periodDates={periodDates}
        staffList={staffList}
        assignments={assignments}
        epAssignments={epAssignments}
        holidays={holidays}
        isEditable={true}
        onUpdateEpAssignment={mockUpdate}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Edit EP/i }));

    // Open inline editor on the first EP Office Hour (AM) cell
    const ohCells = screen.getAllByTitle('Tap to add/remove EP Office Hour (AM)');
    const firstCell = ohCells[0];
    if (!firstCell) throw new Error('Expected at least one EP Office Hour cell');
    fireEvent.click(firstCell);

    const input = screen.getByPlaceholderText('Dr. ...');
    expect(input).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'Dr Nurul' } });

    // Click outside the active cell
    fireEvent.mouseDown(document.body);

    expect(mockUpdate).toHaveBeenCalledWith('2027-01-01', 'EP_OFFICE_HOUR', 'Dr Nurul');
    expect(screen.queryByPlaceholderText('Dr. ...')).toBeNull();
  });

  it('renders unified Printable Monthly Duty Roster Sheet without Daily Card Feed on mobile viewport', () => {
    const origInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 375 });
    try {
      render(
        <RosterCalendarView
          periodDates={periodDates}
          staffList={staffList}
          assignments={assignments}
          epAssignments={epAssignments}
          holidays={holidays}
          isEditable={false}
        />,
      );

      expect(screen.getByText('MEDICAL OFFICER')).toBeInTheDocument();
      expect(screen.queryByText(/Daily Card Feed/i)).toBeNull();
    } finally {
      Object.defineProperty(window, 'innerWidth', {
        writable: true,
        configurable: true,
        value: origInnerWidth,
      });
    }
  });
});

describe('RosterTallyTables (Daily Coverage & Member Tallies)', () => {
  const periodDates = ['2027-01-01', '2027-01-02', '2027-01-03'];
  const staffList = [
    {
      id: 1,
      staffCode: 'MO-01',
      rosterName: 'Dr Afif',
      displayName: 'Dr Muhammad Afif',
      staffGroup: 'Medical Officer',
      active: true,
    },
    {
      id: 2,
      staffCode: 'MO-02',
      rosterName: 'Dr Siti',
      displayName: 'Dr Siti Aminah',
      staffGroup: 'Medical Officer',
      active: true,
    },
  ];

  const assignments = [
    { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' },
    { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'AM' },
    { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'PM' },
    { staffId: 2, dutyDate: '2027-01-02', shiftCode: 'ND' },
    { staffId: 1, dutyDate: '2027-01-03', shiftCode: 'OFF' },
    { staffId: 2, dutyDate: '2027-01-03', shiftCode: 'AL' },
  ];

  it('renders Shift Distribution Tally and calculates shift counts', () => {
    render(
      <RosterTallyTables
        periodDates={periodDates}
        staffList={staffList}
        assignments={assignments}
      />,
    );

    expect(screen.getByText(/Shift Distribution Tally/i)).toBeInTheDocument();
    expect(screen.getByText(/AM Shift/i)).toBeInTheDocument();
    expect(screen.getByText(/PM Shift/i)).toBeInTheDocument();
    expect(screen.getByText(/Night Duty/i)).toBeInTheDocument();
    expect(screen.getByText(/Post Night \(PN\)/i)).toBeInTheDocument();
    expect(screen.getByText(/Total Leave/i)).toBeInTheDocument();
  });

  it('counts AMX toward AM, PMX toward PM, and separates PN from Night', () => {
    render(
      <RosterTallyTables
        periodDates={['2027-01-01']}
        staffList={[
          ...staffList,
          {
            id: 3,
            staffCode: 'MO-03',
            rosterName: 'Dr Lee',
            displayName: 'Dr Lee Wei',
            staffGroup: 'Medical Officer',
            active: true,
          },
          {
            id: 4,
            staffCode: 'MO-04',
            rosterName: 'Dr Tan',
            displayName: 'Dr Tan Mei',
            staffGroup: 'Medical Officer',
            active: true,
          },
        ]}
        assignments={[
          { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AMX' },
          { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'PMX' },
          { staffId: 3, dutyDate: '2027-01-01', shiftCode: 'ON1' },
          { staffId: 4, dutyDate: '2027-01-01', shiftCode: 'PN' },
        ]}
      />,
    );

    const amRow = screen.getByText(/AM Shift/i).closest('tr');
    const pmRow = screen.getByText(/PM Shift/i).closest('tr');
    const nightRow = screen.getByText(/Night Duty/i).closest('tr');
    const pnRow = screen.getByText(/Post Night \(PN\)/i).closest('tr');

    expect(amRow).toHaveTextContent('1⚠');
    expect(pmRow).toHaveTextContent('1⚠');
    expect(nightRow).toHaveTextContent('1⚠');
    expect(pnRow).toHaveTextContent('1');
  });

  it('counts unassigned requests in Shift Distribution Tally without double-counting assigned cells', () => {
    render(
      <RosterTallyTables
        periodDates={['2027-01-01']}
        staffList={staffList}
        assignments={[{ staffId: 1, dutyDate: '2027-01-01', shiftCode: 'PM' }]}
        requests={[
          { staff_id: 1, date: '2027-01-01', request: 'AM' },
          { staff_id: 2, date: '2027-01-01', request: 'AM' },
        ]}
      />,
    );

    const amRow = screen.getByText(/AM Shift/i).closest('tr');
    const pmRow = screen.getByText(/PM Shift/i).closest('tr');
    expect(amRow).toHaveTextContent('1⚠');
    expect(pmRow).toHaveTextContent('1⚠');
  });

  it('allows expanding Individual Member Shift Tally to inspect member workload', () => {
    render(
      <RosterTallyTables
        periodDates={periodDates}
        staffList={staffList}
        assignments={assignments}
      />,
    );

    const toggleBtn = screen.getByRole('button', { name: /Individual Member Shift Tally/i });
    fireEvent.click(toggleBtn);

    expect(screen.getByText('Doctor Name')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: /Total\s*Worked/i })).toBeInTheDocument();
    expect(screen.getByText('Dr Afif')).toBeInTheDocument();
    expect(screen.getByText('Dr Siti')).toBeInTheDocument();
  });

  it('shows remaining unassigned in-service days per member in Individual Member Shift Tally', () => {
    const partialStaff: StaffRosterIdentity[] = [
      {
        id: 1,
        staffCode: 'MO-01',
        rosterName: 'Dr Afif',
        displayName: 'Dr Muhammad Afif',
        staffGroup: 'Medical Officer',
        active: true,
      },
      {
        id: 2,
        staffCode: 'MO-02',
        rosterName: 'Dr Siti',
        displayName: 'Dr Siti Aminah',
        staffGroup: 'Medical Officer',
        active: true,
      },
      {
        id: 3,
        staffCode: 'MO-03',
        rosterName: 'Dr Tan',
        displayName: 'Dr Tan Wei',
        staffGroup: 'Medical Officer',
        active: true,
        startDate: '2027-01-02',
        endDate: '2027-01-03',
      },
    ];

    render(
      <RosterTallyTables
        periodDates={periodDates}
        staffList={partialStaff}
        assignments={[{ staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' }]}
        requests={[{ staff_id: 1, date: '2027-01-02', request: 'AL' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Individual Member Shift Tally/i }));

    const header = screen.getByRole('columnheader', { name: 'Unassigned' });
    const headers = Array.from(header.closest('tr')?.querySelectorAll('th') ?? []);
    const unassignedIdx = headers.indexOf(header as HTMLTableCellElement);
    expect(unassignedIdx).toBeGreaterThan(-1);

    const afifCells = screen.getByText('Dr Afif').closest('tr')?.querySelectorAll('td');
    const sitiCells = screen.getByText('Dr Siti').closest('tr')?.querySelectorAll('td');
    const tanCells = screen.getByText('Dr Tan').closest('tr')?.querySelectorAll('td');

    // 3-day period: 1 assignment + 1 unassigned request = 1 unassigned day left
    expect(afifCells?.[unassignedIdx]).toHaveTextContent('1');
    // 3-day period: 0 assignments/requests = 3 unassigned days
    expect(sitiCells?.[unassignedIdx]).toHaveTextContent('3');
    // 2 in-service days (Jan 2–3), 0 assignments = 2 unassigned days
    expect(tanCells?.[unassignedIdx]).toHaveTextContent('2');
  });

  it('shows per-member AL and GHKA tallies in Individual Member Shift Tally', () => {
    render(
      <RosterTallyTables
        periodDates={periodDates}
        staffList={staffList}
        assignments={[
          { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AL(S)' },
          { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'GHKA' },
          { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'MC' },
        ]}
        requests={[{ staff_id: 1, date: '2027-01-03', request: 'AL' }]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Individual Member Shift Tally/i }));

    const alHeader = screen.getByRole('columnheader', { name: 'AL' });
    const ghkaHeader = screen.getByRole('columnheader', { name: 'GHKA' });
    const leavesHeader = screen.getByRole('columnheader', { name: 'Leaves' });
    const headers = Array.from(alHeader.closest('tr')?.querySelectorAll('th') ?? []);
    const alIdx = headers.indexOf(alHeader as HTMLTableCellElement);
    const ghkaIdx = headers.indexOf(ghkaHeader as HTMLTableCellElement);
    const leavesIdx = headers.indexOf(leavesHeader as HTMLTableCellElement);

    const afifCells = screen.getByText('Dr Afif').closest('tr')?.querySelectorAll('td');
    const sitiCells = screen.getByText('Dr Siti').closest('tr')?.querySelectorAll('td');

    expect(afifCells?.[alIdx]).toHaveTextContent('2');
    expect(afifCells?.[ghkaIdx]).toHaveTextContent('1');
    expect(afifCells?.[leavesIdx]).toHaveTextContent('3');

    expect(sitiCells?.[alIdx]).toHaveTextContent('0');
    expect(sitiCells?.[ghkaIdx]).toHaveTextContent('0');
    expect(sitiCells?.[leavesIdx]).toHaveTextContent('1');
  });

  it('shows Weekends OFF days and full Sat+Sun weekends off in Individual Member Shift Tally', () => {
    // 2027-01-02 (Sat), 2027-01-03 (Sun), 2027-01-09 (Sat), 2027-01-10 (Sun)
    render(
      <RosterTallyTables
        periodDates={['2027-01-02', '2027-01-03', '2027-01-09', '2027-01-10']}
        staffList={staffList}
        assignments={[
          // Dr Afif: Sat+Sun Jan 2-3 OFF (1 full weekend) + Sat Jan 9 GOFF = 3d, 1 full
          { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'OFF' },
          { staffId: 1, dutyDate: '2027-01-03', shiftCode: 'OFF' },
          { staffId: 1, dutyDate: '2027-01-09', shiftCode: 'GOFF' },
          { staffId: 1, dutyDate: '2027-01-10', shiftCode: 'AM' },
          // Dr Siti: PN on Sat Jan 2 (does NOT count as weekend off), AM on rest = 0
          { staffId: 2, dutyDate: '2027-01-02', shiftCode: 'PN' },
          { staffId: 2, dutyDate: '2027-01-03', shiftCode: 'AM' },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Individual Member Shift Tally/i }));

    const wkndHeader = screen.getByRole('columnheader', { name: 'Wknd OFF' });
    const headers = Array.from(wkndHeader.closest('tr')?.querySelectorAll('th') ?? []);
    const wkndIdx = headers.indexOf(wkndHeader as HTMLTableCellElement);
    expect(wkndIdx).toBeGreaterThan(-1);

    const afifCells = screen.getByText('Dr Afif').closest('tr')?.querySelectorAll('td');
    const sitiCells = screen.getByText('Dr Siti').closest('tr')?.querySelectorAll('td');

    expect(afifCells?.[wkndIdx]).toHaveTextContent('3d');
    expect(afifCells?.[wkndIdx]).toHaveTextContent('1 full');
    expect(sitiCells?.[wkndIdx]).toHaveTextContent('0');
  });

  it('allows resetting a manually overridden GOFF Base back to auto rollover', () => {
    const onSaveGoffBaseline = vi.fn();
    const onResetGoffBaseline = vi.fn();
    const goffByStaff = new Map([
      [
        1,
        {
          baseline: 4,
          autoBaseline: 1,
          isManualBaseline: true,
          earnedThisMonth: 0,
          usedThisMonth: 1,
          balance: 3,
        },
      ],
      [
        2,
        {
          baseline: 2,
          autoBaseline: 2,
          isManualBaseline: false,
          earnedThisMonth: 0,
          usedThisMonth: 0,
          balance: 2,
        },
      ],
    ]);

    render(
      <RosterTallyTables
        periodDates={periodDates}
        staffList={staffList}
        assignments={[]}
        goffByStaff={goffByStaff}
        previousMonthLabel="December 2026"
        onSaveGoffBaseline={onSaveGoffBaseline}
        onResetGoffBaseline={onResetGoffBaseline}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Individual Member Shift Tally/i }));

    // Open inline editor for Dr Afif (manual override)
    fireEvent.click(
      screen.getByRole('button', {
        name: '4',
      }),
    );

    const resetBtn = screen.getByRole('button', { name: 'Reset GOFF baseline to auto' });
    fireEvent.click(resetBtn);
    expect(onResetGoffBaseline).toHaveBeenCalledWith(1);
  });

  it('shows GOFF earned/used dates in a popover on hover and pins/closes on tap/click', () => {
    const goffByStaff = new Map([
      [
        1,
        {
          baseline: 1,
          autoBaseline: 1,
          isManualBaseline: false,
          earnedThisMonth: 1,
          usedThisMonth: 1,
          balance: 1,
          earnedDetails: [
            {
              kind: 'earned' as const,
              amount: 1,
              dateLabel: '04-01-2027 – 10-01-2027',
              reason: 'Missing weekly OFF',
            },
          ],
          usedDetails: [
            {
              kind: 'used' as const,
              amount: 1,
              dateLabel: '15-01-2027',
              reason: 'GOFF shift',
            },
          ],
          carryForwardDetails: [
            {
              kind: 'earned' as const,
              amount: 1,
              dateLabel: '14-12-2026 – 20-12-2026',
              reason: 'Missing weekly OFF',
            },
          ],
        },
      ],
    ]);

    render(
      <RosterTallyTables
        periodDates={periodDates}
        staffList={staffList}
        assignments={[]}
        goffByStaff={goffByStaff}
        previousMonthLabel="December 2026"
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Individual Member Shift Tally/i }));

    const trigger = screen.getByRole('button', { name: 'GOFF breakdown for Dr Afif' });

    // Hover opens popover with exact dates
    fireEvent.mouseEnter(trigger);
    expect(screen.getByRole('dialog', { name: 'GOFF breakdown for Dr Afif' })).toBeInTheDocument();
    expect(screen.getByText('04-01-2027 – 10-01-2027')).toBeInTheDocument();
    expect(screen.getByText('15-01-2027')).toBeInTheDocument();
    expect(screen.getByText('14-12-2026 – 20-12-2026')).toBeInTheDocument();

    // Mouse leave closes hover popover
    fireEvent.mouseLeave(trigger);
    expect(
      screen.queryByRole('dialog', { name: 'GOFF breakdown for Dr Afif' }),
    ).not.toBeInTheDocument();

    // Click/tap pins popover (for mobile) with close button
    fireEvent.click(trigger);
    expect(screen.getByRole('dialog', { name: 'GOFF breakdown for Dr Afif' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close GOFF breakdown' }));
    expect(
      screen.queryByRole('dialog', { name: 'GOFF breakdown for Dr Afif' }),
    ).not.toBeInTheDocument();
  });

  it('uses syncedThresholds and persists edits via onSaveThresholds', () => {
    const onSaveThresholds = vi.fn();

    render(
      <MemoryRouter>
        <RosterTallyTables
          periodDates={['2027-01-01']}
          staffList={staffList}
          assignments={assignments}
          syncedThresholds={{
            amMin: 6,
            pmMin: 4,
            nightMin: 2,
            nightMax: 4,
            totalLeaveMax: 3,
          }}
          onSaveThresholds={onSaveThresholds}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText(/AM \(≥6\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Alert Thresholds/i }));
    const amInput = screen.getByLabelText(/AM Min/i);
    fireEvent.change(amInput, { target: { value: '7' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(onSaveThresholds).toHaveBeenCalledWith({
      amMin: 7,
      pmMin: 4,
      nightMin: 2,
      nightMax: 4,
      totalLeaveMax: 3,
    });
  });

  it('shows OH-Clinical OH shifts in MO AM column and excludes OH-Non-Clinical in RosterCalendarView', () => {
    const mixedStaff: StaffRosterIdentity[] = [
      {
        id: 10,
        staffCode: 'MO-10',
        displayName: 'Dr NonClin',
        rosterName: 'Dr NonClin',
        staffGroup: 'MO | Office Hour (Non-Clinical)',
        active: true,
      },
      {
        id: 11,
        staffCode: 'MO-11',
        displayName: 'Dr ClinOH',
        rosterName: 'Dr ClinOH',
        staffGroup: 'MO | Office Hour (Clinical)',
        active: true,
      },
      {
        id: 12,
        staffCode: 'MO-12',
        displayName: 'Dr ShiftMO',
        rosterName: 'Dr ShiftMO',
        staffGroup: 'MO | Shift',
        active: true,
      },
    ];

    const sorted = sortStaffByWorkMode(mixedStaff);
    expect(sorted.map((s) => s.id)).toEqual([12, 11, 10]);

    render(
      <RosterCalendarView
        periodDates={['2027-01-01']}
        staffList={sorted}
        assignments={[
          { staffId: 10, dutyDate: '2027-01-01', shiftCode: 'OH' },
          { staffId: 11, dutyDate: '2027-01-01', shiftCode: 'OH' },
        ]}
        epAssignments={[]}
        holidays={[]}
        isEditable={false}
      />,
    );

    expect(screen.getByText('ClinOH')).toBeInTheDocument();
    expect(screen.queryByText('NonClin')).toBeNull();
  });

  it('excludes post-night (PN) shifts from the NIGHT column in RosterCalendarView', () => {
    render(
      <RosterCalendarView
        periodDates={['2027-01-01']}
        staffList={[
          {
            id: 2,
            staffCode: 'MO-02',
            rosterName: 'Dr Siti',
            displayName: 'Dr Siti Aminah',
            staffGroup: 'MO | Shift',
            active: true,
          },
          {
            id: 3,
            staffCode: 'MO-03',
            rosterName: 'Dr Tan',
            displayName: 'Dr Tan Wei',
            staffGroup: 'MO | Shift',
            active: true,
          },
        ]}
        assignments={[
          { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'ON1' },
          { staffId: 3, dutyDate: '2027-01-01', shiftCode: 'PN' },
        ]}
        epAssignments={[]}
        holidays={[]}
        isEditable={false}
      />,
    );

    expect(screen.getByText('Siti')).toBeInTheDocument();
    expect(screen.queryByText('Tan')).toBeNull();
  });

  it('evaluates daily tally alerts using per-day-type staffingThresholds when provided', () => {
    // 2027-01-01 is Friday (weekday, AM min 2), 2027-01-02 is Saturday (weekend, AM min 1)
    render(
      <MemoryRouter>
        <RosterTallyTables
          periodDates={['2027-01-01', '2027-01-02']}
          staffList={[
            {
              id: 1,
              staffCode: 'MO-01',
              rosterName: 'Dr Afif',
              displayName: 'Dr Afif',
              staffGroup: 'MO | Shift',
              active: true,
            },
          ]}
          assignments={[
            { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' },
            { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'AM' },
          ]}
          staffingThresholds={[
            { dayType: 'weekday', shiftBucket: 'am', minStaff: 2, targetStaff: 3 },
            { dayType: 'weekend', shiftBucket: 'am', minStaff: 1, targetStaff: 2 },
          ]}
        />
      </MemoryRouter>,
    );

    // Weekday AM count 1 < 2 triggers alert, weekend AM count 1 >= 1 does not
    expect(screen.getByTitle('Alert: Below AM minimum of 2')).toBeInTheDocument();
    expect(screen.queryByTitle('Alert: Below AM minimum of 1')).toBeNull();
  });

  it('toggles Shift Distribution Tally sticky-bottom docking via Pin to Bottom / Unpin', () => {
    render(
      <MemoryRouter>
        <RosterTallyTables
          periodDates={periodDates}
          staffList={staffList}
          assignments={assignments}
        />
      </MemoryRouter>,
    );

    const pinBtn = screen.getByRole('button', { name: 'Pin to Bottom' });
    expect(pinBtn).toHaveAttribute('aria-pressed', 'false');
    expect(document.querySelector('[data-pinned-bottom="true"]')).toBeNull();

    fireEvent.click(pinBtn);

    const unpinBtn = screen.getByRole('button', { name: 'Unpin' });
    expect(unpinBtn).toHaveAttribute('aria-pressed', 'true');
    const pinnedCard = document.querySelector('[data-pinned-bottom="true"]');
    expect(pinnedCard).not.toBeNull();
    expect(pinnedCard?.className).toContain('fixed');

    fireEvent.click(unpinBtn);
    expect(screen.getByRole('button', { name: 'Pin to Bottom' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(document.querySelector('[data-pinned-bottom="true"]')).toBeNull();
  });
});

describe('RosterGrid (Per-Individual Tally & Guidance Popover)', () => {
  const periodDates = ['2027-01-01', '2027-01-02', '2027-01-03'];
  const staffList: StaffRosterIdentity[] = [
    {
      id: 1,
      staffCode: 'MO-01',
      rosterName: 'Dr Afif',
      displayName: 'Dr Muhammad Afif',
      staffGroup: 'Medical Officer',
      active: true,
    },
    {
      id: 2,
      staffCode: 'MO-02',
      rosterName: 'Dr Siti',
      displayName: 'Dr Siti Aminah',
      staffGroup: 'Medical Officer',
      active: true,
    },
  ];

  it('shows live shift tally, GOFF breakdown, and individual rules guidance on name hover and pins/jumps on click', () => {
    const onJumpToIssue = vi.fn();
    const issues: RosterIssue[] = [
      {
        id: 'err-afif-1',
        code: 'missing_weekly_off',
        severity: 'error',
        staffId: 1,
        staffName: 'Dr Afif',
        date: '2027-01-01',
        message: 'Dr Afif: Missing weekly OFF.',
      },
      {
        id: 'warn-siti-1',
        code: 'consecutive_work_exceeded',
        severity: 'warning',
        staffId: 2,
        staffName: 'Dr Siti',
        date: '2027-01-02',
        message: 'Dr Siti worked 7 consecutive shifts.',
      },
    ];
    const goffByStaff = new Map([
      [
        1,
        {
          baseline: 1,
          autoBaseline: 1,
          isManualBaseline: false,
          earnedThisMonth: 1,
          usedThisMonth: 0,
          balance: 2,
          earnedDetails: [
            {
              kind: 'earned' as const,
              amount: 1,
              dateLabel: '01-01-2027',
              reason: 'Displaced OFF → AM',
            },
          ],
          usedDetails: [],
        },
      ],
    ]);

    render(
      <RosterGrid
        periodDates={periodDates}
        staffList={staffList}
        assignments={[
          { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' },
          { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'OFF' },
          { staffId: 1, dutyDate: '2027-01-03', shiftCode: 'OFF' },
        ]}
        shiftDefinitions={[]}
        holidays={[]}
        isEditable
        isTableEditEnabled
        showMemberInsights
        goffByStaff={goffByStaff}
        memberIssues={issues}
        onJumpToIssue={onJumpToIssue}
        onSelectCell={vi.fn()}
      />,
    );

    const afifTrigger = screen.getByRole('button', {
      name: 'Inspect Dr Afif tally and guidance',
    });
    const sitiTrigger = screen.getByRole('button', {
      name: 'Inspect Dr Siti tally and guidance',
    });

    // Issue count badge appears inside each name button
    expect(afifTrigger).toHaveTextContent('1');
    expect(sitiTrigger).toHaveTextContent('1');

    // Hovering Dr Afif shows Dr Afif's tally, GOFF, and only Dr Afif's issue
    fireEvent.mouseEnter(afifTrigger);
    expect(screen.getByRole('dialog', { name: 'Dr Afif tally and guidance' })).toBeInTheDocument();
    expect(screen.getByText('2d · 1f')).toBeInTheDocument();
    expect(screen.getByText('01-01-2027')).toBeInTheDocument();
    expect(screen.getByText('Dr Afif: Missing weekly OFF.')).toBeInTheDocument();
    expect(screen.queryByText('Dr Siti worked 7 consecutive shifts.')).not.toBeInTheDocument();

    // Mouse leave closes hover popover
    fireEvent.mouseLeave(afifTrigger);
    expect(
      screen.queryByRole('dialog', { name: 'Dr Afif tally and guidance' }),
    ).not.toBeInTheDocument();

    // Click/tap pins popover with Jump -> button and Close button
    fireEvent.click(afifTrigger);
    const jumpBtn = screen.getByRole('button', { name: 'Jump →' });
    fireEvent.click(jumpBtn);
    expect(onJumpToIssue).toHaveBeenCalledWith(issues[0]);
    expect(
      screen.queryByRole('dialog', { name: 'Dr Afif tally and guidance' }),
    ).not.toBeInTheDocument();

    // Re-open and close via X button
    fireEvent.click(afifTrigger);
    fireEvent.click(screen.getByRole('button', { name: 'Close member insights' }));
    expect(
      screen.queryByRole('dialog', { name: 'Dr Afif tally and guidance' }),
    ).not.toBeInTheDocument();
  });

  it('computes live GHKA balance from opening balance, prior published rosters, and live edits, and renders it in the name popover', () => {
    const ghkaMap = computeLiveGhkaByStaff({
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      staffList,
      openingBalances: [{ staffId: 1, openingBalance: 1 }],
      publishedAssignments: [
        // Prior Dec 2026: worked Christmas Day (+1), took 1 GHKA (-1), and took HKA on Dec 11 (0)
        { staffId: 1, dutyDate: '2026-12-11', shiftCode: 'HKA' },
        { staffId: 1, dutyDate: '2026-12-25', shiftCode: 'AM (X)' },
        { staffId: 1, dutyDate: '2026-12-28', shiftCode: 'GHKA' },
        // Duplicate row for current period should be ignored in prior baseline
        { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' },
      ],
      currentAssignments: [
        // Current Jan 2027 live edits: worked New Year's Day (+1), took 2 GHKA (-2)
        { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM (X)' },
        { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'GHKA (S)' },
        { staffId: 1, dutyDate: '2027-01-03', shiftCode: 'GHKA' },
        // Dr Siti: only took 1 GHKA with 0 base -> -1 balance
        { staffId: 2, dutyDate: '2027-01-02', shiftCode: 'GHKA' },
      ],
      holidays: [
        { date: '2026-12-11', name: "Sultan of Selangor's Birthday" },
        { date: '2026-12-25', name: 'Christmas Day' },
        { date: '2027-01-01', name: "New Year's Day" },
      ],
    });

    const afifGhka = ghkaMap.get(1);
    expect(afifGhka?.baseBalance).toBe(1); // 1 opening + 1 Dec PH - 1 Dec GHKA
    expect(afifGhka?.earnedThisMonth).toBe(1);
    expect(afifGhka?.usedThisMonth).toBe(2);
    expect(afifGhka?.balance).toBe(-1); // 1 - 2 (Jan PH credit only usable in future months)
    expect(afifGhka?.earnedDetails).toEqual([
      {
        kind: 'earned',
        amount: 1,
        dateLabel: '01-01-2027',
        reason: "New Year's Day (AM (X))",
      },
    ]);
    expect(afifGhka?.usedDetails).toHaveLength(2);
    expect(ghkaMap.get(2)?.balance).toBe(-1);

    render(
      <RosterGrid
        periodDates={periodDates}
        staffList={staffList}
        assignments={[
          { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM (X)' },
          { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'GHKA (S)' },
          { staffId: 1, dutyDate: '2027-01-03', shiftCode: 'GHKA' },
        ]}
        shiftDefinitions={[]}
        holidays={[{ date: '2027-01-01', name: "New Year's Day" }]}
        isEditable
        isTableEditEnabled
        showMemberInsights
        ghkaByStaff={ghkaMap}
        onSelectCell={vi.fn()}
      />,
    );

    fireEvent.mouseEnter(
      screen.getByRole('button', { name: 'Inspect Dr Afif tally and guidance' }),
    );
    expect(screen.getByText(/GHKA Base:/i)).toBeInTheDocument();
    expect(screen.getByText(/For future months/i)).toBeInTheDocument();
    expect(screen.getByText("New Year's Day (AM (X))")).toBeInTheDocument();
    expect(screen.getByText('01-01-2027')).toBeInTheDocument();
    expect(screen.getByText('GHKA (S) shift')).toBeInTheDocument();
  });

  it('merges active post-publication amendments and ignores reversed events or stale publications for GHKA', () => {
    const merged = mergePublishedAssignmentsWithAmendments({
      plannedRows: [
        // Stale publication row should be ignored in favor of pub-2
        {
          staff_id: 1,
          duty_date: '2026-12-25',
          shift_code: 'AM',
          period_id: 10,
          publication_id: 'pub-1',
        },
        // Latest publication (pub-2): Dec 25 was HKA, Dec 28 was GHKA
        {
          staff_id: 1,
          duty_date: '2026-12-25',
          shift_code: 'HKA',
          period_id: 10,
          publication_id: 'pub-2',
        },
        {
          staff_id: 1,
          duty_date: '2026-12-28',
          shift_code: 'GHKA',
          period_id: 10,
          publication_id: 'pub-2',
        },
        {
          staff_id: 2,
          duty_date: '2026-12-29',
          shift_code: 'OFF',
          period_id: 10,
          publication_id: 'pub-2',
        },
      ],
      latestPublicationIdByPeriod: new Map([[10, 'pub-2']]),
      activeEventIds: new Set([1, 2]), // Event 3 is reversed and must be ignored
      amendmentLines: [
        // Active event 1: Dr Afif called in on Christmas Day (HKA -> AM) => earns +1 PH credit
        { event_id: 1, period_id: 10, staff_id: 1, duty_date: '2026-12-25', to_shift_code: 'AM' },
        // Active event 2: Dr Afif's Dec 28 GHKA changed to AM => refunds +1 GHKA; Dr Siti takes GHKA => -1
        { event_id: 2, period_id: 10, staff_id: 1, duty_date: '2026-12-28', to_shift_code: 'AM' },
        { event_id: 2, period_id: 10, staff_id: 2, duty_date: '2026-12-29', to_shift_code: 'GHKA' },
        // Reversed event 3: must NOT apply
        { event_id: 3, period_id: 10, staff_id: 1, duty_date: '2026-12-25', to_shift_code: 'HKA' },
      ],
    });

    const janGhka = computeLiveGhkaByStaff({
      periodStart: '2027-01-01',
      periodEnd: '2027-01-31',
      staffList,
      publishedAssignments: merged.map((r) => ({
        staffId: r.staff_id,
        dutyDate: r.duty_date,
        shiftCode: r.shift_code,
      })),
      currentAssignments: [],
      holidays: [{ date: '2026-12-25', name: 'Christmas Day' }],
    });

    // Dr Afif: Dec 25 AM (+1 PH) and Dec 28 AM (0 GHKA) => Jan GHKA Base = +1
    expect(janGhka.get(1)?.baseBalance).toBe(1);
    // Dr Siti: Dec 29 GHKA (-1) => Jan GHKA Base = -1
    expect(janGhka.get(2)?.baseBalance).toBe(-1);
  });
});
