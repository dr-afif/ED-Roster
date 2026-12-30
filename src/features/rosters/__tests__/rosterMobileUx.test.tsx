import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext, type AuthBoundaryState } from '@/platform/auth/authContext';
import { RosterCalendarView } from '../components/RosterCalendarView';
import { RosterPeriodRoute } from '../routes/RosterPeriodRoute';
import type { AmendmentEvent } from '../domain/types';

const mockSubmitAmendment = vi.fn().mockResolvedValue(99);

const mockActiveEvents: AmendmentEvent[] = [
  {
    id: 1,
    periodId: 1,
    category: 'absence_plus_replacement',
    reason: 'Medical Leave covered by Dr Siti',
    status: 'active',
    createdAt: '2027-01-10T08:00:00Z',
    lines: [
      {
        staffId: 1,
        dutyDate: '2027-01-12',
        lineAction: 'absence',
        fromShiftCode: 'AM',
        toShiftCode: 'MC',
        notes: 'MC day 1',
      },
    ],
  },
];

vi.mock('../data/snapshotQueries', () => ({
  useRosterSnapshotsQuery: () => ({ data: [], isLoading: false }),
  useRosterSnapshotDeliveriesQuery: () => ({ data: [], isLoading: false }),
  useArchiveRosterSnapshotMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSendToTelegramMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('../data/rosterQueries', () => ({
  usePeriodShiftRequestsQuery: () => ({
    data: [
      {
        staff_id: 1,
        date: '2027-01-12',
        request: 'AM',
        note: 'Need morning clinic handover',
      },
    ],
    isLoading: false,
  }),
  usePreviousPeriodRosterQuery: () => ({
    data: { periodStart: '', periodEnd: '', periodId: null, assignments: [] },
    isLoading: false,
  }),
  usePriorPeriodsHistoryQuery: () => ({ data: [], isLoading: false }),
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
      status: 'published',
      revision: 5,
      active_rule_version_id: 1,
    },
    isLoading: false,
    error: null,
  }),
  useAllRosterPeriodsQuery: () => ({
    data: [
      {
        id: 1,
        period_start: '2027-01-01',
        period_end: '2027-01-31',
        status: 'published',
        revision: 5,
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
        code: 'OFF',
        label: 'Off',
        short_label: 'OFF',
        color_token: 'off',
        sort_order: 30,
        is_active: true,
      },
    ],
    isLoading: false,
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
        shift_code: 'OFF',
        semantic_class: 'reset',
        provides_coverage: false,
        night_policy_b_qualifying: false,
        displaces_off_earns_goff: false,
      },
    ],
    isLoading: false,
    error: null,
  }),
  useRuleVersionQuery: () => ({
    data: {
      id: 1,
      version: 1,
      status: 'active',
      config: {
        schema_version: 1,
        weekly_off_policy: 'policy_b',
        max_consecutive_days: 6,
        consecutive_warning_threshold: 7,
      },
    },
    isLoading: false,
    error: null,
  }),
  useUpdateRuleVersionMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useUpdateStaffingThresholdsMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useStaffingThresholdsQuery: () => ({ data: [], isLoading: false, error: null }),
  useDraftAssignmentsQuery: () => ({ data: [], isLoading: false, isFetching: false, error: null }),
  usePlannedAssignmentsQuery: () => ({
    data: [
      {
        id: 1,
        publication_id: 'pub-1',
        period_id: 1,
        staff_id: 1,
        duty_date: '2027-01-12',
        shift_code: 'AM',
        cell_note: null,
        created_at: '2027-01-01',
      },
      {
        id: 2,
        publication_id: 'pub-1',
        period_id: 1,
        staff_id: 2,
        duty_date: '2027-01-12',
        shift_code: 'OFF',
        cell_note: null,
        created_at: '2027-01-01',
      },
    ],
    isLoading: false,
    error: null,
  }),
  useAmendmentEventsQuery: () => ({ data: mockActiveEvents, isLoading: false, error: null }),
  usePublicHolidaysQuery: () => ({ data: [], isLoading: false, error: null }),
  useUpsertDraftAssignmentMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useDeleteDraftAssignmentMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useBatchSaveDraftAssignmentsMutation: () => ({ mutate: vi.fn(), isPending: false }),
  usePublishRosterMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useSubmitAmendmentMutation: () => ({ mutateAsync: mockSubmitAmendment, isPending: false }),
  useReverseAmendmentMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useCloseRosterMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useReopenRosterMutation: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useRosterEpAssignmentsQuery: () => ({ data: [], isLoading: false, error: null }),
  useUpsertEpAssignmentMutation: () => ({ mutate: vi.fn(), isPending: false }),
  useBatchUpsertEpAssignmentsMutation: () => ({ mutate: vi.fn(), isPending: false }),
}));

function renderMobileRoster(userRole: 'owner' | 'staff' = 'owner') {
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

describe('RosterPeriodRoute mobile UX optimizations', () => {
  const originalMatchMedia = window.matchMedia;
  const originalInnerWidth = window.innerWidth;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2027-01-12T10:00:00Z'));

    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 375 });
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: (query: string) => ({
        matches: query.includes('max-width: 1023px') || query.includes('max-width: 767px'),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: originalInnerWidth,
    });
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it('renders compact mobile header controls, collapsible legend popover, and Owner actions bottom sheet', () => {
    renderMobileRoster('owner');

    // Compact header buttons
    expect(screen.getByRole('button', { name: 'Previous Month' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next Month' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Update roster' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Full View / Rotate' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Roster' })).toBeInTheDocument();

    // Legend popover is collapsed by default and toggles cleanly
    expect(screen.queryByRole('region', { name: 'Roster legend' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Toggle roster legend' }));
    expect(screen.getByRole('region', { name: 'Roster legend' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close legend' }));
    expect(screen.queryByRole('region', { name: 'Roster legend' })).toBeNull();

    // Owner More Actions bottom sheet exposes missing mobile lifecycle & ops actions
    fireEvent.click(screen.getByRole('button', { name: 'More roster actions' }));
    const sheet = screen.getByRole('dialog', { name: 'Roster actions' });
    expect(within(sheet).getByRole('button', { name: /Current Active/i })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /Original Planned/i })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /Changes & Audit/i })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /Export PDF/i })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /Broadcast Telegram/i })).toBeInTheDocument();
    expect(within(sheet).getByRole('button', { name: /Close Period/i })).toBeInTheDocument();
  });

  it('mounts bottom-docked mobile edit tray without desktop Fast Edit banner', () => {
    renderMobileRoster('owner');

    expect(screen.queryByTestId('mobile-edit-tray')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Edit Roster' }));

    const tray = screen.getByTestId('mobile-edit-tray');
    expect(tray).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: /Normal/i })).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: /Standby \(S\)/i })).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: /Extended \(EX\)/i })).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: 'Undo last edit' })).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: 'Redo edit' })).toBeInTheDocument();
    expect(within(tray).getByRole('button', { name: 'Done Editing' })).toBeInTheDocument();

    // Desktop keyboard-only Fast Edit banner must not appear on mobile
    expect(screen.queryByText(/Fast Editing Mode Active \(Table\)/i)).toBeNull();

    // Exiting edit mode closes the tray
    fireEvent.click(within(tray).getByRole('button', { name: 'Done Editing' }));
    expect(screen.queryByTestId('mobile-edit-tray')).toBeNull();
  });

  it('supports Today jump and My Row filtering on mobile Table View', () => {
    const scrollToSpy = vi.fn();
    Element.prototype.scrollTo = scrollToSpy;

    renderMobileRoster('staff');

    // Both staff rows appear initially inside the table
    const table = screen.getByRole('table');
    expect(within(table).getByText('Dr Afif')).toBeInTheDocument();
    expect(within(table).getByText('Dr Siti')).toBeInTheDocument();

    // Today button scrolls horizontally toward today's header
    fireEvent.click(screen.getByRole('button', { name: /Today/i }));
    expect(scrollToSpy).toHaveBeenCalled();

    // My Row chip filters table down to logged-in user row
    const myRowBtn = screen.getByRole('button', { name: /My Row/i });
    expect(myRowBtn).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(myRowBtn);
    expect(myRowBtn).toHaveAttribute('aria-pressed', 'true');
    expect(within(table).getByText('Dr Afif')).toBeInTheDocument();
    expect(within(table).queryByText('Dr Siti')).toBeNull();
  });

  it('supports mobile All | MO | EP column focus toggle and hides duplicate Export PDF on mobile', () => {
    render(
      <RosterCalendarView
        periodDates={['2027-01-01']}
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
        assignments={[{ staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' }]}
        epAssignments={[]}
        holidays={[]}
        isEditable={true}
        onOpenPdfExport={vi.fn()}
      />,
    );

    const exportPdfBtn = screen.getByRole('button', { name: /Export PDF/i });
    expect(exportPdfBtn.className).toContain('hidden');
    expect(exportPdfBtn.className).toContain('lg:inline-flex');

    const focusGroup = screen.getByRole('group', { name: 'Mobile column focus' });
    const moHeader = screen.getByText('MEDICAL OFFICER');
    const epHeader = screen.getByText('EMERGENCY PHYSICIAN');

    // Default All shows both groups
    expect(moHeader.className).not.toContain('hidden');
    expect(epHeader.className).not.toContain('hidden');

    // MO hides EP on mobile
    fireEvent.click(within(focusGroup).getByRole('button', { name: 'MO' }));
    expect(moHeader.className).not.toContain('hidden');
    expect(epHeader.className).toContain('hidden sm:table-cell');

    // EP hides MO on mobile
    fireEvent.click(within(focusGroup).getByRole('button', { name: 'EP' }));
    expect(moHeader.className).toContain('hidden sm:table-cell');
    expect(epHeader.className).not.toContain('hidden');

    // Switching to MO and clicking Edit EP auto-focuses EP
    fireEvent.click(within(focusGroup).getByRole('button', { name: 'MO' }));
    fireEvent.click(screen.getByRole('button', { name: /Edit EP/i }));
    expect(epHeader.className).not.toContain('hidden');
    expect(moHeader.className).toContain('hidden sm:table-cell');
  });

  it('opens bounded scrollable MO bottom sheet with Prev/Next staff navigation on mobile', () => {
    renderMobileRoster('owner');

    fireEvent.click(screen.getByRole('button', { name: 'Inspect Dr Afif tally and guidance' }));
    const sheet = screen.getByRole('dialog', { name: 'Dr Afif tally and guidance' });
    expect(sheet).toBeInTheDocument();
    expect(sheet.className).toContain('max-h-[82dvh]');

    // Cycle to next staff member
    fireEvent.click(within(sheet).getByRole('button', { name: 'Next staff member' }));
    expect(screen.getByRole('dialog', { name: 'Dr Siti tally and guidance' })).toBeInTheDocument();

    // Close sheet
    fireEvent.click(screen.getByRole('button', { name: 'Close member insights' }));
    expect(screen.queryByRole('dialog', { name: 'Dr Siti tally and guidance' })).toBeNull();
  });

  it('opens shift cell inspector in non-editing mode and allows Owner to view & save comments', async () => {
    mockSubmitAmendment.mockClear();
    renderMobileRoster('owner');

    const cell = document.querySelector<HTMLElement>('[data-cell-key="1:2027-01-12"]');
    expect(cell).not.toBeNull();
    if (!cell) return;
    fireEvent.click(cell);

    // Must not open ShiftPickerModal (role="dialog")
    expect(screen.queryByRole('dialog')).toBeNull();

    const inspector = screen.getByTestId('cell-inspector-popover');
    expect(inspector).toBeInTheDocument();
    expect(within(inspector).getByText('Need morning clinic handover')).toBeInTheDocument();
    expect(within(inspector).getByDisplayValue('MC day 1')).toBeInTheDocument();

    const textarea = within(inspector).getByLabelText(/Admin Note \/ Comment/i);
    fireEvent.change(textarea, { target: { value: 'Updated MC note from mobile' } });
    fireEvent.click(within(inspector).getByRole('button', { name: 'Save Note' }));

    expect(mockSubmitAmendment).toHaveBeenCalledWith({
      category: 'admin_correction',
      reason: 'Updated cell note',
      lines: [
        {
          staffId: 1,
          dutyDate: '2027-01-12',
          lineAction: 'modify',
          fromShiftCode: 'MC',
          toShiftCode: 'MC',
          notes: 'Updated MC note from mobile',
        },
      ],
    });
  });

  it('renders shift cell comments read-only for non-owner staff', () => {
    renderMobileRoster('staff');

    const cell = document.querySelector<HTMLElement>('[data-cell-key="1:2027-01-12"]');
    expect(cell).not.toBeNull();
    if (!cell) return;
    fireEvent.click(cell);

    const inspector = screen.getByTestId('cell-inspector-popover');
    expect(within(inspector).getByText('Need morning clinic handover')).toBeInTheDocument();
    expect(within(inspector).getByText('MC day 1')).toBeInTheDocument();
    expect(within(inspector).queryByRole('textbox')).toBeNull();
    expect(within(inspector).queryByRole('button', { name: 'Save Note' })).toBeNull();
  });

  it('uses bottom-docked EP painter tray and EP slot picker bottom sheet on mobile', () => {
    const mockUpdateEp = vi.fn();
    const mockBatchEp = vi.fn();

    render(
      <RosterCalendarView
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
          {
            id: 10,
            staffCode: 'EP-01',
            rosterName: 'Dr Hafizah',
            displayName: 'Dr Hafizah',
            staffGroup: 'EP | Physician',
            active: true,
          },
        ]}
        assignments={[{ staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' }]}
        epAssignments={[]}
        holidays={[]}
        isEditable={true}
        onUpdateEpAssignment={mockUpdateEp}
        onBatchUpdateEpAssignments={mockBatchEp}
      />,
    );

    const focusGroup = screen.getByRole('group', { name: 'Mobile column focus' });
    fireEvent.click(within(focusGroup).getByRole('button', { name: 'MO' }));

    // Clicking Edit EP auto-focuses EP and mounts bottom-docked EP painter tray
    fireEvent.click(screen.getByRole('button', { name: /Edit EP/i }));
    expect(screen.getByText('MEDICAL OFFICER').className).toContain('hidden sm:table-cell');
    const tray = screen.getByTestId('mobile-ep-edit-tray');
    expect(tray).toBeInTheDocument();

    // Tapping an EP cell without an active stamp opens the EP slot picker bottom sheet (no inline input)
    const ohCells = screen.getAllByTitle('Tap to add/remove EP Office Hour (AM)');
    expect(ohCells[0]).toBeDefined();
    if (ohCells[0]) fireEvent.click(ohCells[0]);

    const sheet = screen.getByTestId('mobile-ep-slot-sheet');
    expect(sheet).toBeInTheDocument();
    expect(screen.queryAllByPlaceholderText('Dr. ...')).toHaveLength(1);

    fireEvent.click(within(sheet).getByRole('button', { name: /DR Hafizah/i }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    expect(mockUpdateEp).toHaveBeenCalledWith('2027-01-01', 'EP_OFFICE_HOUR', 'Dr Hafizah');
    expect(screen.queryByTestId('mobile-ep-slot-sheet')).toBeNull();

    // Selecting an EP stamp in the tray reveals single-line batch fill buttons
    fireEvent.click(within(tray).getByRole('button', { name: /DR Hafizah/i }));
    expect(within(tray).getByRole('button', { name: /Fill Weekdays \(OH\)/i })).toBeInTheDocument();

    // Done EP closes tray and restores previous MO column focus
    fireEvent.click(within(tray).getByRole('button', { name: /Done EP/i }));
    expect(screen.queryByTestId('mobile-ep-edit-tray')).toBeNull();
    expect(screen.getByText('MEDICAL OFFICER').className).not.toContain('hidden');
  });
});
