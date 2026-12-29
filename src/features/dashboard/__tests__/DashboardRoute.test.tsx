import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as SharedUi from '@/shared/ui';
import { DashboardRoute } from '../DashboardRoute';

const mockState = vi.hoisted(() => ({
  user: {
    staffId: 1,
    role: 'mo',
    rosterName: 'Dr. Afif',
    displayName: 'Dr. Afif',
  },
  periodRow: {
    id: 10,
    period_start: '2026-12-01',
    period_end: '2026-12-31',
    status: 'published',
    revision: 1,
  },
  teamMembers: [
    {
      id: 1,
      staff_code: 'MO-01',
      roster_name: 'Dr. Afif',
      display_name: 'Dr. Afif',
      staff_group: 'Shift MO',
      active: true,
    },
  ],
  plannedAssignments: [] as Array<{ staff_id: number; duty_date: string; shift_code: string }>,
  draftAssignments: [] as Array<{ staff_id: number; duty_date: string; shift_code: string }>,
  amendmentEvents: [] as Array<unknown>,
  requests: [] as Array<{
    staff_id?: number;
    name?: string;
    date: string;
    request: string;
    status: string;
  }>,
  shiftSemanticsRows: [] as Array<{
    shift_code: string;
    semantic_class: string;
    provides_coverage: boolean;
    night_policy_b_qualifying: boolean;
    displaces_off_earns_goff: boolean;
  }>,
}));

vi.mock('@/platform/auth', () => ({
  useAuthBoundary: () => ({ user: mockState.user }),
}));

vi.mock('@/features/public-holidays/usePublicHolidayTracker', () => ({
  usePublicHolidayTracker: () => ({ summaries: [] }),
}));

vi.mock('@/features/profiles', () => ({
  ProfileCompletionBanner: () => null,
  computeProfileCompletion: () => ({ isComplete: true }),
  readCachedStaffNumber: () => null,
  useMyProfileQuery: () => ({ data: null }),
}));

vi.mock('@/features/requests/useRequests', () => ({
  useAllRequestsQuery: () => ({ data: mockState.requests }),
  useTeamMembersQuery: () => ({ data: mockState.teamMembers, isLoading: false }),
}));

vi.mock('@/features/rosters/data/rosterQueries', () => ({
  useRosterPeriodQuery: () => ({ data: mockState.periodRow, isLoading: false }),
  useDraftAssignmentsQuery: () => ({ data: mockState.draftAssignments, isLoading: false }),
  usePlannedAssignmentsQuery: () => ({ data: mockState.plannedAssignments, isLoading: false }),
  useAmendmentEventsQuery: () => ({ data: mockState.amendmentEvents, isLoading: false }),
  useRosterEpAssignmentsQuery: () => ({ data: [] }),
  useRuleVersionQuery: () => ({ data: null }),
  useShiftSemanticsQuery: () => ({ data: mockState.shiftSemanticsRows }),
}));

vi.mock('@/shared/ui', async () => {
  const actual = await vi.importActual<typeof SharedUi>('@/shared/ui');
  return {
    ...actual,
    useAppUiState: () => ({
      updates: [],
      unreadUpdatesCount: 0,
      deptSettings: { isWindowOpen: true },
      requestWindowSummary: 'Request window open',
    }),
  };
});

function renderDashboard() {
  return render(
    <MemoryRouter>
      <DashboardRoute />
    </MemoryRouter>,
  );
}

describe('DashboardRoute <month> Shifts / Worked card', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));

    mockState.periodRow = {
      id: 10,
      period_start: '2026-12-01',
      period_end: '2026-12-31',
      status: 'published',
      revision: 1,
    };
    mockState.teamMembers = [
      {
        id: 1,
        staff_code: 'MO-01',
        roster_name: 'Dr. Afif',
        display_name: 'Dr. Afif',
        staff_group: 'Shift MO',
        active: true,
      },
    ];
    mockState.plannedAssignments = [];
    mockState.draftAssignments = [];
    mockState.amendmentEvents = [];
    mockState.requests = [];
    mockState.shiftSemanticsRows = [];
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('displays dynamic Dec month labels instead of hardcoded Jan / JAN', () => {
    mockState.plannedAssignments = [
      { staff_id: 1, duty_date: '2026-12-29', shift_code: 'AM' },
    ];
    renderDashboard();

    expect(screen.getAllByText('Dec Shifts').length).toBeGreaterThan(0);
    expect(screen.queryByText('Jan Shifts')).toBeNull();
    expect(screen.getAllByText(/Your Shift · TUE 29 DEC/i).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Your Shift · .* JAN/i)).toBeNull();
  });

  it('aligns worked count with computeMemberShiftTallies (includes modifiers, AMX/PMX/MEDSB, custom worked; excludes PN and leaves)', () => {
    mockState.shiftSemanticsRows = [
      {
        shift_code: 'CUSTOMW',
        semantic_class: 'worked',
        provides_coverage: true,
        night_policy_b_qualifying: false,
        displaces_off_earns_goff: false,
      },
    ];
    mockState.plannedAssignments = [
      { staff_id: 1, duty_date: '2026-12-01', shift_code: 'AM' },
      { staff_id: 1, duty_date: '2026-12-02', shift_code: 'PM' },
      { staff_id: 1, duty_date: '2026-12-03', shift_code: 'ON1' },
      { staff_id: 1, duty_date: '2026-12-04', shift_code: 'ON2' },
      { staff_id: 1, duty_date: '2026-12-05', shift_code: 'AMX' },
      { staff_id: 1, duty_date: '2026-12-06', shift_code: 'PMX' },
      { staff_id: 1, duty_date: '2026-12-07', shift_code: 'MEDSB' },
      { staff_id: 1, duty_date: '2026-12-08', shift_code: 'AM(S)' },
      { staff_id: 1, duty_date: '2026-12-09', shift_code: 'PM-X' },
      { staff_id: 1, duty_date: '2026-12-10', shift_code: 'CUSTOMW' },
      // Non-worked / reset codes that must be excluded
      { staff_id: 1, duty_date: '2026-12-11', shift_code: 'PN' },
      { staff_id: 1, duty_date: '2026-12-12', shift_code: 'OFF' },
      { staff_id: 1, duty_date: '2026-12-13', shift_code: 'GOFF' },
      { staff_id: 1, duty_date: '2026-12-14', shift_code: 'AL' },
      { staff_id: 1, duty_date: '2026-12-15', shift_code: 'GHKA' },
      { staff_id: 1, duty_date: '2026-12-16', shift_code: 'MC' },
    ];

    renderDashboard();

    const workedLabels = screen.getAllByText('Worked');
    expect(workedLabels.length).toBeGreaterThan(0);
    for (const label of workedLabels) {
      expect(label.parentElement).toHaveTextContent('10 Worked');
    }
  });

  it('counts OH as worked for Office Hour (Non-Clinical), Office Hour (Clinical), and Shift MOs', () => {
    mockState.plannedAssignments = [
      { staff_id: 1, duty_date: '2026-12-01', shift_code: 'OH' },
      { staff_id: 1, duty_date: '2026-12-02', shift_code: 'OH' },
      { staff_id: 1, duty_date: '2026-12-03', shift_code: 'AL' },
      { staff_id: 1, duty_date: '2026-12-04', shift_code: 'COURSE' },
      { staff_id: 1, duty_date: '2026-12-05', shift_code: 'OFF' },
    ];

    // 1. Office Hour (Non-Clinical) MO: 2 OH shifts count as 2 Worked
    mockState.teamMembers = [
      {
        id: 1,
        staff_code: 'MO-01',
        roster_name: 'Dr. Afif',
        display_name: 'Dr. Afif',
        staff_group: 'SUPER-ADMIN | Office Hour (Non-Clinical)',
        active: true,
      },
    ];
    const { unmount } = renderDashboard();
    expect(screen.getAllByText('Worked')[0]?.parentElement).toHaveTextContent('2 Worked');
    unmount();

    // 2. Office Hour (Clinical) MO: OH + AM count (2)
    mockState.plannedAssignments = [
      { staff_id: 1, duty_date: '2026-12-01', shift_code: 'OH' },
      { staff_id: 1, duty_date: '2026-12-02', shift_code: 'AM' },
    ];
    mockState.teamMembers = [
      {
        id: 1,
        staff_code: 'MO-01',
        roster_name: 'Dr. Afif',
        display_name: 'Dr. Afif',
        staff_group: 'Office Hour',
        active: true,
      },
    ];
    const { unmount: unmount2 } = renderDashboard();
    expect(screen.getAllByText('Worked')[0]?.parentElement).toHaveTextContent('2 Worked');
    unmount2();

    // 3. Shift MO: OH + AM count (2)
    mockState.teamMembers = [
      {
        id: 1,
        staff_code: 'MO-01',
        roster_name: 'Dr. Afif',
        display_name: 'Dr. Afif',
        staff_group: 'Shift MO',
        active: true,
      },
    ];
    renderDashboard();
    expect(screen.getAllByText('Worked')[0]?.parentElement).toHaveTextContent('2 Worked');
  });
});
