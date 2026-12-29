import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RosterPeriodRoute } from '../routes/RosterPeriodRoute';
import { AuthContext, type AuthBoundaryState } from '@/platform/auth/authContext';

const mockUpsertMutate = vi.fn();
const mockDeleteMutate = vi.fn();
const mockBatchSaveDraftMutate = vi.fn();
const mockRefetchStaffList = vi.fn();
let extraDraftAssignments: Array<{
  id: number;
  period_id: number;
  staff_id: number;
  duty_date: string;
  shift_code: string;
  row_revision: number;
}> = [];
let extraShiftRequests: Array<{
  id: number;
  period_id: number;
  staff_id: number;
  date: string;
  request: string;
}> = [];

vi.mock('../data/rosterQueries', () => ({
  usePeriodShiftRequestsQuery: () => ({ data: extraShiftRequests, isLoading: false }),
  usePreviousPeriodRosterQuery: () => ({
    data: { periodStart: '', periodEnd: '', periodId: null, assignments: [] },
    isLoading: false,
  }),
  usePriorPeriodsHistoryQuery: () => ({
    data: [],
    isLoading: false,
  }),
  useGoffLedgerQuery: () => ({ data: [], isLoading: false }),
  useGhkaOpeningBalancesQuery: () => ({ data: [], isLoading: false }),
  usePublishedPhAssignmentsQuery: () => ({ data: [], isLoading: false }),
  useUpdateRosterPeriodMemoMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useUpsertGoffOpeningBalanceMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteGoffOpeningBalanceMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useRosterPeriodQuery: () => ({
    data: {
      id: 1,
      period_start: '2027-01-01',
      period_end: '2027-01-31',
      status: 'draft',
      revision: 3,
      active_rule_version_id: 1,
    },
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useAllRosterPeriodsQuery: () => ({
    data: [
      {
        id: 1,
        period_start: '2027-01-01',
        period_end: '2027-01-31',
        status: 'draft',
        revision: 3,
        legacy_read_only: false,
      },
    ],
    isLoading: false,
  }),
  useRosterStaffQuery: () => ({
    data: [
      {
        id: 1,
        staffCode: 'MO-01',
        rosterName: 'Dr Afif',
        displayName: 'Dr Muhammad Afif',
        staffGroup: 'medical_officer',
        active: true,
      },
      {
        id: 2,
        staffCode: 'MO-02',
        rosterName: 'Dr Siti',
        displayName: 'Dr Siti Aminah',
        staffGroup: 'medical_officer',
        active: true,
      },
    ],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useShiftDefinitionsQuery: () => ({
    data: [
      {
        code: 'AM',
        label: 'Morning Shift',
        short_label: 'AM',
        color_token: 'am',
        sort_order: 10,
        is_active: true,
      },
      {
        code: 'PM',
        label: 'Evening Shift',
        short_label: 'PM',
        color_token: 'pm',
        sort_order: 20,
        is_active: true,
      },
      {
        code: 'ON',
        label: 'Night Duty',
        short_label: 'ON',
        color_token: 'on',
        sort_order: 30,
        is_active: true,
      },
      {
        code: 'PN',
        label: 'Post Night',
        short_label: 'PN',
        color_token: 'pn',
        sort_order: 40,
        is_active: true,
      },
      {
        code: 'OFF',
        label: 'Weekly OFF',
        short_label: 'OFF',
        color_token: 'off',
        sort_order: 50,
        is_active: true,
      },
      {
        code: 'AL',
        label: 'Annual Leave',
        short_label: 'AL',
        color_token: 'al',
        sort_order: 60,
        is_active: true,
      },
    ],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useShiftSemanticsQuery: () => ({
    data: [
      {
        shift_code: 'AM',
        semantic_class: 'worked',
        provides_coverage: true,
        night_policy_b_qualifying: false,
        displaces_off_earns_goff: false,
      },
      {
        shift_code: 'PM',
        semantic_class: 'worked',
        provides_coverage: true,
        night_policy_b_qualifying: false,
        displaces_off_earns_goff: false,
      },
      {
        shift_code: 'ON',
        semantic_class: 'worked',
        provides_coverage: true,
        night_policy_b_qualifying: true,
        displaces_off_earns_goff: false,
      },
      {
        shift_code: 'PN',
        semantic_class: 'transparent',
        provides_coverage: false,
        night_policy_b_qualifying: true,
        displaces_off_earns_goff: false,
      },
      {
        shift_code: 'OFF',
        semantic_class: 'reset',
        provides_coverage: false,
        night_policy_b_qualifying: false,
        displaces_off_earns_goff: false,
      },
      {
        shift_code: 'AL',
        semantic_class: 'reset',
        provides_coverage: false,
        night_policy_b_qualifying: false,
        displaces_off_earns_goff: false,
      },
    ],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useRuleVersionQuery: () => ({
    data: {
      id: 1,
      version: 1,
      rule_set_id: 'ed_default',
      status: 'active',
      effective_from: '2026-01-01',
      config: {
        schema_version: 1,
        weekly_off_policy: 'policy_b',
        max_consecutive_days: 6,
        consecutive_warning_threshold: 7,
        night_qualifying_codes: ['ON', 'PN'],
        request_daily_off_limit: 3,
        request_monthly_limit: 10,
        request_weekend_limit: 4,
        min_rest_hours_after_night: 24,
      },
    },
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useUpdateRuleVersionMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateStaffingThresholdsMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useStaffingThresholdsQuery: () => ({
    data: [
      {
        id: 1,
        rule_version_id: 1,
        day_type: 'weekday',
        shift_bucket: 'am',
        min_staff: 1,
        target_staff: 2,
      },
      {
        id: 2,
        rule_version_id: 1,
        day_type: 'weekday',
        shift_bucket: 'pm',
        min_staff: 1,
        target_staff: 2,
      },
    ],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useDraftAssignmentsQuery: () => ({
    data: [
      {
        id: 101,
        period_id: 1,
        staff_id: 1,
        duty_date: '2027-01-04',
        shift_code: 'AM',
        row_revision: 1,
      },
      {
        id: 102,
        period_id: 1,
        staff_id: 2,
        duty_date: '2027-01-04',
        shift_code: 'PM',
        row_revision: 1,
      },
      ...extraDraftAssignments,
    ],
    isLoading: false,
    isFetching: false,
    error: null,
  }),
  usePublicHolidaysQuery: () => ({
    data: [{ holiday_date: '2027-01-01', name: "New Year's Day" }],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useUpsertDraftAssignmentMutation: () => ({
    mutate: mockUpsertMutate,
    isPending: false,
  }),
  useDeleteDraftAssignmentMutation: () => ({
    mutate: mockDeleteMutate,
    isPending: false,
  }),
  useBatchSaveDraftAssignmentsMutation: () => ({
    mutate: mockBatchSaveDraftMutate,
    isPending: false,
  }),
  usePlannedAssignmentsQuery: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useAmendmentEventsQuery: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  usePublishRosterMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useSubmitAmendmentMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useReverseAmendmentMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useCloseRosterMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useReopenRosterMutation: () => ({
    mutateAsync: vi.fn(),
    isPending: false,
  }),
  useRosterEpAssignmentsQuery: () => ({
    data: [],
    isLoading: false,
    isFetching: false,
    refetch: mockRefetchStaffList,
    error: null,
  }),
  useUpsertEpAssignmentMutation: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
  useBatchUpsertEpAssignmentsMutation: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}));

vi.mock('../data/snapshotQueries', () => ({
  useRosterSnapshotsQuery: () => ({ data: [], isLoading: false }),
  useRosterSnapshotDeliveriesQuery: () => ({ data: [], isLoading: false }),
  useArchiveRosterSnapshotMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSendToTelegramMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

function renderRosterWorkspace(userRole: 'owner' | 'staff' = 'owner') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const authState: AuthBoundaryState = {
    status: 'authenticated',
    user: {
      authUserId: 'test-user-uuid',
      email: 'dr.afif@example.com',
      role: userRole,
      staffId: 1,
      staffCode: 'MO-01',
      displayName: 'Dr Muhammad Afif',
      rosterName: 'Dr Afif',
    },
    unapprovedReason: null,
    unapprovedEmail: null,
    errorMessage: null,
    retryBootstrap: vi.fn(),
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
  };

  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={authState}>
        <MemoryRouter initialEntries={['/rosters/2027/01']}>
          <Routes>
            <Route path="rosters/:yyyy/:mm" element={<RosterPeriodRoute />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('RosterPeriodRoute (Draft Workspace & Rules Engine UI)', () => {
  it('renders January 2027 header, status badge, and policy info', () => {
    renderRosterWorkspace('owner');

    expect(screen.getByRole('heading', { level: 1, name: /January 2027 Roster/i })).toBeDefined();
    expect(screen.getByText(/31 Days · Planning/i)).toBeDefined();
    expect(screen.getByText(/Read-Only Protection Active/i)).toBeDefined();
    expect(screen.getByText('Dr Afif')).toBeDefined();
    expect(screen.getByText('Dr Siti')).toBeDefined();
  });

  it('enforces Read-Only Protection Lock until owner clicks Edit Roster', () => {
    renderRosterWorkspace('owner');

    const amCell = screen.getByTitle(/Dr Afif on 2027-01-04: AM/i);
    fireEvent.click(amCell);

    // Locked by default: ShiftPickerModal does not open
    expect(screen.queryByRole('dialog')).toBeNull();

    // Unlock editing
    const editBtn = screen.getByRole('button', { name: /Edit Roster/i });
    fireEvent.click(editBtn);

    expect(screen.getByText(/Edit Mode:/i)).toBeDefined();
    expect(screen.getByRole('button', { name: /Done Editing/i })).toBeDefined();
  });

  it('renders rules guidance panel with live issues', () => {
    renderRosterWorkspace('owner');

    expect(screen.getByText(/Rules Engine Guidance/i)).toBeDefined();
  });

  it('opens ShiftPickerModal when clicking a cell as owner and assigns a shift', () => {
    renderRosterWorkspace('owner');

    // Unlock Read-Only Protection first
    fireEvent.click(screen.getByRole('button', { name: /Edit Roster/i }));

    // Find the cell with 'AM'
    const amCell = screen.getByTitle(/Dr Afif on 2027-01-04: AM/i);
    fireEvent.click(amCell);

    // Modal opens
    const dialog = screen.getByRole('dialog');
    expect(dialog).toBeDefined();
    expect(screen.getByRole('heading', { level: 2, name: /Assign Shift/i })).toBeDefined();
    expect(screen.getByText(/Dr Afif \(MO-01\) · 2027-01-04/i)).toBeDefined();

    // Click 'PM' tile inside modal and save
    const pmButton = within(dialog).getByRole('button', { name: /^PM/i });
    fireEvent.click(pmButton);
    fireEvent.click(within(dialog).getByRole('button', { name: /Save Shift/i }));

    expect(mockUpsertMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        staffId: 1,
        dutyDate: '2027-01-04',
        shiftCode: 'PM (X)',
      }),
    );
  });

  it('does not render a manual Publish Roster button in planning mode as roster auto-enforces upon month arrival', () => {
    renderRosterWorkspace('owner');

    const publishBtn = screen.queryByRole('button', { name: /Publish Roster/i });
    expect(publishBtn).toBeNull();
  });

  it('supports keyboard shortcuts and Shift+Arrow multi-cell fill in Fast Edit mode without network calls until Save Changes', () => {
    mockUpsertMutate.mockClear();
    mockDeleteMutate.mockClear();
    mockBatchSaveDraftMutate.mockClear();

    renderRosterWorkspace('owner');

    fireEvent.click(screen.getByRole('button', { name: /Edit Roster/i }));
    fireEvent.click(screen.getByRole('button', { name: /Fast Edit/i }));

    expect(screen.getByText(/Fast Editing Mode Active \(Table\)/i)).toBeInTheDocument();

    const cell = document.querySelector('td[data-cell-key="1:2027-01-01"]');
    if (!cell) throw new Error('Expected cell 1:2027-01-01');
    fireEvent.click(cell);

    // Extend selection 1 column right with Shift + ArrowRight and press 'a' for AM
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(window, { key: 'a' });

    // Nothing sent over the network yet
    expect(mockUpsertMutate).not.toHaveBeenCalled();
    expect(mockBatchSaveDraftMutate).not.toHaveBeenCalled();
    expect(screen.getByText(/2 unsaved changes/i)).toBeInTheDocument();

    // Clicking Save Changes dispatches the batch save (auto-EX adds (X) on non-night week)
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));
    expect(mockBatchSaveDraftMutate).toHaveBeenCalledWith(
      {
        upserts: [
          { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM (X)' },
          { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'AM (X)' },
        ],
        deletes: [],
      },
      expect.any(Object),
    );
  });

  it('refetches staffList once when activeAssignments contains a staffId missing from cached staffList', () => {
    mockRefetchStaffList.mockClear();
    extraDraftAssignments = [
      {
        id: 103,
        period_id: 1,
        staff_id: 22,
        duty_date: '2027-01-05',
        shift_code: 'AM (X)',
        row_revision: 1,
      },
    ];

    try {
      const { rerender } = renderRosterWorkspace('owner');
      expect(mockRefetchStaffList).toHaveBeenCalledTimes(1);

      // Re-render with the same missing staffId should not trigger a second refetch loop
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <AuthContext.Provider
            value={{
              status: 'authenticated',
              user: {
                authUserId: 'auth-owner',
                email: 'owner@example.com',
                role: 'owner',
                staffId: 1,
                staffCode: 'MO-01',
                displayName: 'Dr Muhammad Afif',
                rosterName: 'Dr Afif',
              },
              unapprovedReason: null,
              unapprovedEmail: null,
              errorMessage: null,
              retryBootstrap: vi.fn(),
              signInWithGoogle: vi.fn(),
              signOut: vi.fn(),
            }}
          >
            <MemoryRouter initialEntries={['/rosters/2027/01']}>
              <Routes>
                <Route path="/rosters/:yyyy/:mm" element={<RosterPeriodRoute />} />
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </QueryClientProvider>,
      );
      expect(mockRefetchStaffList).toHaveBeenCalledTimes(1);
    } finally {
      extraDraftAssignments = [];
    }
  });

  it('renders Refresh button and triggers query invalidation without errors', async () => {
    renderRosterWorkspace('owner');
    const refreshBtn = screen.getByRole('button', { name: /Refresh roster data/i });
    expect(refreshBtn).toBeInTheDocument();
    fireEvent.click(refreshBtn);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Refresh roster data/i })).toBeEnabled();
    });
  });

  it('supports step-by-step Undo and Redo across Fast Edit steps without discarding earlier edits', () => {
    renderRosterWorkspace('owner');

    fireEvent.click(screen.getByRole('button', { name: /Edit Roster/i }));
    fireEvent.click(screen.getByRole('button', { name: /Fast Edit/i }));

    // Step 1: assign AM to 1:2027-01-01
    const cell1 = document.querySelector('td[data-cell-key="1:2027-01-01"]') as HTMLElement;
    fireEvent.click(cell1);
    fireEvent.keyDown(window, { key: 'a' });
    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).toHaveTextContent('AM');

    // Step 2: move right and assign PM to 1:2027-01-02
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'p' });
    expect(document.querySelector('td[data-cell-key="1:2027-01-02"]')).toHaveTextContent('PM');

    // First Undo reverts ONLY Step 2 (1:2027-01-02), preserving Step 1 (1:2027-01-01 AM)
    fireEvent.click(screen.getByRole('button', { name: /Undo last edit/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-01-02"]')).not.toHaveTextContent('PM');
    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).toHaveTextContent('AM');

    // Second Undo reverts Step 1 (1:2027-01-01)
    fireEvent.click(screen.getByRole('button', { name: /Undo last edit/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).not.toHaveTextContent('AM');

    // Redo restores Step 1 (1:2027-01-01 AM)
    fireEvent.click(screen.getByRole('button', { name: /Redo edit/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).toHaveTextContent('AM');
  });

  it('auto-assigns EX on AM/PM in non-night weeks and strips EX live when a night shift is added', () => {
    renderRosterWorkspace('owner');

    fireEvent.click(screen.getByRole('button', { name: /Edit Roster/i }));
    fireEvent.click(screen.getByRole('button', { name: /Fast Edit/i }));

    // 2027-01-01..03 has no night shifts -> assigning AM on 01-01 and PM on 01-02 adds EX badge
    fireEvent.click(document.querySelector('td[data-cell-key="1:2027-01-01"]') as HTMLElement);
    fireEvent.keyDown(window, { key: 'a' });
    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).toHaveTextContent('EX');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'p' });
    expect(document.querySelector('td[data-cell-key="1:2027-01-02"]')).toHaveTextContent('EX');

    // Assigning ON1 on 2027-01-03 (same Mon–Sun week) automatically strips EX from 01-01 & 01-02
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: '1' });
    expect(document.querySelector('td[data-cell-key="1:2027-01-03"]')).toHaveTextContent('ON1');
    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).not.toHaveTextContent('EX');
    expect(document.querySelector('td[data-cell-key="1:2027-01-02"]')).not.toHaveTextContent('EX');

    // 1 Undo removes ON1 AND restores EX on 01-01 & 01-02 in one step
    fireEvent.click(screen.getByRole('button', { name: /Undo last edit/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-01-03"]')).not.toHaveTextContent('ON1');
    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).toHaveTextContent('EX');
    expect(document.querySelector('td[data-cell-key="1:2027-01-02"]')).toHaveTextContent('EX');
  });

  it('honors an unconfirmed pending MO request immediately when assigning the same shift code', () => {
    mockBatchSaveDraftMutate.mockClear();
    mockUpsertMutate.mockClear();
    extraShiftRequests = [
      { id: 9001, period_id: 1, staff_id: 1, date: '2027-01-01', request: 'OFF' },
      { id: 9002, period_id: 1, staff_id: 2, date: '2027-01-02', request: 'OFF' },
    ];

    try {
      renderRosterWorkspace('owner');

      // Initially, pending MO requests render as unconfirmed (auto-applied preview, not honored)
      const cell1 = document.querySelector('td[data-cell-key="1:2027-01-01"]') as HTMLElement;
      expect(cell1).toHaveTextContent('OFF');
      expect(cell1.querySelector('div[title]')?.getAttribute('title')).toContain(
        'Requested OFF (Auto-applied)',
      );
      expect(cell1.querySelector('span[class*="bg-[#16A34A]"]')).toBeNull();

      // Normal mode ShiftPickerModal: saving the same requested shift (OFF) persists it instead of skipping
      fireEvent.click(screen.getByRole('button', { name: /Edit Roster/i }));
      const cell2 = document.querySelector('td[data-cell-key="2:2027-01-02"]') as HTMLElement;
      fireEvent.click(cell2);
      const dialog = screen.getByRole('dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /^OFF/i }));
      fireEvent.click(within(dialog).getByRole('button', { name: /Save Shift/i }));

      expect(mockUpsertMutate).toHaveBeenCalledWith(
        expect.objectContaining({
          staffId: 2,
          dutyDate: '2027-01-02',
          shiftCode: 'OFF',
        }),
      );
      mockUpsertMutate.mockClear();

      // Fast Edit: pressing 'o' (OFF) on an unconfirmed OFF request turns it honored (solid) and queues 1 unsaved change
      fireEvent.click(screen.getByRole('button', { name: /Fast Edit/i }));
      fireEvent.click(cell1);
      fireEvent.keyDown(window, { key: 'o' });

      expect(cell1.querySelector('div[title]')?.getAttribute('title')).toContain(
        'Request Honored: OFF',
      );
      expect(cell1.querySelector('span[class*="bg-[#16A34A]"]')).not.toBeNull();
      expect(screen.getByText(/1 unsaved change/i)).toBeDefined();

      // Undo reverts back to unconfirmed request preview
      fireEvent.click(screen.getByRole('button', { name: /Undo last edit/i }));
      expect(cell1.querySelector('div[title]')?.getAttribute('title')).toContain(
        'Requested OFF (Auto-applied)',
      );
      expect(cell1.querySelector('span[class*="bg-[#16A34A]"]')).toBeNull();
      expect(cell1).toHaveTextContent('OFF');

      // Re-assigning OFF turns it honored again and Save Changes persists it
      fireEvent.click(cell1);
      fireEvent.keyDown(window, { key: 'o' });
      expect(cell1.querySelector('div[title]')?.getAttribute('title')).toContain(
        'Request Honored: OFF',
      );
      expect(cell1.querySelector('span[class*="bg-[#16A34A]"]')).not.toBeNull();

      fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));
      expect(mockBatchSaveDraftMutate).toHaveBeenCalledWith(
        {
          upserts: [{ staffId: 1, dutyDate: '2027-01-01', shiftCode: 'OFF' }],
          deletes: [],
        },
        expect.any(Object),
      );
    } finally {
      extraShiftRequests = [];
    }
  });
});
