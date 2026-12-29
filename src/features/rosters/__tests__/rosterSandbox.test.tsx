import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext, type AuthBoundaryState } from '@/platform/auth/authContext';
import { RosterSandboxRoute } from '../routes/RosterSandboxRoute';

const mockFetchPeriodAssignmentsReadOnly = vi.fn().mockResolvedValue([
  { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' },
  { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'PM' },
]);

vi.mock('../data/rosterQueries', () => ({
  fetchPeriodAssignmentsReadOnly: (...args: unknown[]) =>
    mockFetchPeriodAssignmentsReadOnly(...args),
  useAllRosterPeriodsQuery: () => ({
    data: [
      {
        id: 1,
        period_start: '2027-01-01',
        period_end: '2027-01-31',
        status: 'draft',
        revision: 3,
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
  }),
  useShiftDefinitionsQuery: () => ({
    data: [
      {
        code: 'AM',
        label: 'Morning Shift',
        short_label: 'AM',
        color_token: 'am',
        is_active: true,
        sort_order: 10,
      },
      {
        code: 'PM',
        label: 'Evening Shift',
        short_label: 'PM',
        color_token: 'pm',
        is_active: true,
        sort_order: 20,
      },
      {
        code: 'ON1',
        label: 'Night 1',
        short_label: 'ON1',
        color_token: 'on',
        is_active: true,
        sort_order: 30,
      },
      {
        code: 'ON2',
        label: 'Night 2',
        short_label: 'ON2',
        color_token: 'on',
        is_active: true,
        sort_order: 35,
      },
      {
        code: 'PN',
        label: 'Post Night',
        short_label: 'PN',
        color_token: 'pn',
        is_active: true,
        sort_order: 40,
      },
      {
        code: 'OFF',
        label: 'Weekly OFF',
        short_label: 'OFF',
        color_token: 'off',
        is_active: true,
        sort_order: 50,
      },
    ],
    isLoading: false,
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
        shift_code: 'ON1',
        semantic_class: 'worked',
        provides_coverage: true,
        night_policy_b_qualifying: true,
        displaces_off_earns_goff: false,
      },
      {
        shift_code: 'ON2',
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
    ],
    isLoading: false,
  }),
  useRuleVersionQuery: () => ({
    data: {
      id: 1,
      version: 1,
      status: 'active',
      config: {
        weekly_off_policy: 'policy_b',
        max_consecutive_days: 6,
        tally_thresholds: { amMin: 1, pmMin: 1, nightMin: 1, nightMax: 2, totalLeaveMax: 3 },
      },
    },
    isLoading: false,
  }),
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
      {
        id: 3,
        rule_version_id: 1,
        day_type: 'weekday',
        shift_bucket: 'night',
        min_staff: 1,
        target_staff: 2,
      },
    ],
    isLoading: false,
  }),
  usePublicHolidaysQuery: () => ({ data: [], isLoading: false }),
}));

function renderSandbox(role: 'owner' | 'staff' = 'owner') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const authState: AuthBoundaryState = {
    status: 'authenticated',
    user: {
      authUserId: 'test-user',
      email: 'admin@example.com',
      role,
      staffId: 1,
      staffCode: 'MO-01',
      displayName: 'Dr Afif',
      rosterName: 'Dr Afif',
    },
    unapprovedReason: null,
    unapprovedEmail: null,
    errorMessage: null,
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    retryBootstrap: vi.fn(),
  };

  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={authState}>
        <MemoryRouter initialEntries={['/admin/sandbox']}>
          <Routes>
            <Route path="/admin/sandbox" element={<RosterSandboxRoute />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('RosterSandboxRoute (Owner Shift Sandbox)', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockFetchPeriodAssignmentsReadOnly.mockClear();
  });

  it('renders Shift Sandbox with grid, tally, and rules guidance', () => {
    renderSandbox('owner');
    expect(screen.getByRole('heading', { level: 1, name: /Shift Sandbox/i })).toBeInTheDocument();
    expect(screen.getByText(/SANDBOX MODE · Local Only/i)).toBeInTheDocument();
    expect(screen.getByText(/Shift Distribution Tally/i)).toBeInTheDocument();
    expect(screen.getByText(/Rules Engine Guidance/i)).toBeInTheDocument();
  });

  it('assigns shifts locally via modal, supports Undo/Redo, Trial MO, Standby/Extended, and Pattern Fill', () => {
    renderSandbox('owner');

    // Assign AM via ShiftPickerModal on 2027-02-01 for Dr Afif
    const cell = document.querySelector('td[data-cell-key="1:2027-02-01"]') as HTMLElement;
    expect(cell).toBeTruthy();
    fireEvent.click(cell);

    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /^AM/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Save Shift/i }));

    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).toHaveTextContent('AM');

    // Toggle Extended (EX)
    fireEvent.click(screen.getByRole('button', { name: /Extended Edit/i }));
    fireEvent.click(document.querySelector('td[data-cell-key="1:2027-02-01"]') as HTMLElement);
    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).toHaveTextContent('AM');

    // Undo restores AM (without X), second Undo clears it, Redo restores
    fireEvent.click(screen.getByRole('button', { name: /Undo sandbox edit/i }));
    fireEvent.click(screen.getByRole('button', { name: /Undo sandbox edit/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).not.toHaveTextContent('AM');
    fireEvent.click(screen.getByRole('button', { name: /Redo sandbox edit/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).toHaveTextContent('AM');

    // Add a Trial MO row
    fireEvent.click(screen.getByRole('button', { name: /\+ Trial MO/i }));
    expect(screen.getByText('Trial MO 1')).toBeInTheDocument();

    // Open Pattern Fill and apply 5AM 2OFF
    fireEvent.click(screen.getByRole('button', { name: /Pattern Fill/i }));
    fireEvent.click(screen.getByRole('button', { name: /5AM · 2OFF/i }));
    fireEvent.click(screen.getByRole('button', { name: /Apply Pattern/i }));

    expect(document.querySelector('td[data-cell-key="1:2027-02-06"]')).toHaveTextContent('OFF');

    // Clear All removes all shifts, and Undo restores them
    fireEvent.click(screen.getByRole('button', { name: /Clear all sandbox shifts/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-02-06"]')).not.toHaveTextContent('OFF');
    fireEvent.click(screen.getByRole('button', { name: /Undo sandbox edit/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-02-06"]')).toHaveTextContent('OFF');
  });

  it('supports Fast Edit keyboard shortcuts and Shift+ArrowRight range fill locally', () => {
    renderSandbox('owner');

    fireEvent.click(screen.getByRole('button', { name: /Fast Edit/i }));
    const cell = document.querySelector('td[data-cell-key="1:2027-02-01"]') as HTMLElement;
    fireEvent.click(cell);

    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(window, { key: 'p' });

    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).toHaveTextContent('PM');
    expect(document.querySelector('td[data-cell-key="1:2027-02-02"]')).toHaveTextContent('PM');

    fireEvent.keyDown(window, { key: 'Delete' });
    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).not.toHaveTextContent('PM');
  });

  it('clones a real month read-only into the sandbox', async () => {
    renderSandbox('owner');

    const select = screen.getByLabelText(/Clone real month into sandbox/i);
    fireEvent.change(select, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: /Clone Copy/i }));

    await waitFor(() => {
      expect(mockFetchPeriodAssignmentsReadOnly).toHaveBeenCalledWith(1, 'draft');
    });

    expect(document.querySelector('td[data-cell-key="1:2027-01-01"]')).toHaveTextContent('AM');
    expect(document.querySelector('td[data-cell-key="2:2027-01-01"]')).toHaveTextContent('PM');
  });

  it('creates a custom sandbox shift, evaluates it in tallies and rules, and deletes it cleanly', () => {
    renderSandbox('owner');

    fireEvent.click(screen.getByRole('button', { name: /\+ New Shift/i }));

    fireEvent.change(screen.getByLabelText(/Shift Code/i), { target: { value: 'MID' } });
    fireEvent.change(screen.getByLabelText(/Shift Name/i), { target: { value: 'Mid Shift' } });
    fireEvent.change(screen.getByLabelText(/Tally & Coverage Bucket/i), {
      target: { value: 'pm' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Add Shift to Sandbox/i }));

    // MID appears in the palette and is active for painting
    const midBtn = screen.getByRole('button', { name: /^MID$/i });
    expect(midBtn).toBeInTheDocument();

    // Paint MID onto 2027-02-01 for Dr Afif
    fireEvent.click(document.querySelector('td[data-cell-key="1:2027-02-01"]') as HTMLElement);
    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).toHaveTextContent('MID');

    // Rules Engine Guidance does NOT flag MID as unknown_shift_code
    expect(screen.queryByText(/unmapped shift code "MID"/i)).toBeNull();

    // Open New Shift modal and delete MID
    fireEvent.click(screen.getByRole('button', { name: /\+ New Shift/i }));
    fireEvent.click(screen.getByRole('button', { name: /Delete sandbox shift MID/i }));
    expect(document.querySelector('td[data-cell-key="1:2027-02-01"]')).not.toHaveTextContent('MID');
  });

  it('blocks non-owner staff via OwnerUxBoundary', () => {
    renderSandbox('staff');
    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Owner Administration Required — Shift Sandbox/i,
      }),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SANDBOX MODE/i)).toBeNull();
  });
});
