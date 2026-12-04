import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { PublicHolidayTrackerRoute } from '../PublicHolidayTrackerRoute';

const mockToggleMemoMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockShowToast = vi.fn();

vi.mock('@/platform/auth', () => ({
  useAuthBoundary: () => ({
    user: {
      authUserId: 'owner-uuid',
      email: 'afif@example.com',
      role: 'owner',
      staffId: 1,
      staffCode: 'MO-ADMIN',
      displayName: 'Dr. Muhammad Afif',
      rosterName: 'Dr. Afif',
    },
  }),
  isAdminPtpoUser: () => false,
  isEpUser: () => false,
}));

vi.mock('@/shared/ui', () => ({
  useToast: () => mockShowToast,
  getShiftToneClasses: () => 'bg-emerald-50 text-emerald-700',
  SkeletonPhTrackerView: () => <div>Loading...</div>,
  Modal: ({
    isOpen,
    children,
    title,
  }: {
    isOpen: boolean;
    children: React.ReactNode;
    title: string;
  }) =>
    isOpen ? (
      <div role="dialog" aria-label={title}>
        {children}
      </div>
    ) : null,
}));

vi.mock('../usePublicHolidayTracker', () => ({
  usePublicHolidayTracker: () => ({
    isLoading: false,
    staffList: [
      {
        id: 2,
        name: 'MUHAMMAD ADI PUTERA',
        rosterName: 'Adi',
        staffCode: 'MO-001',
        staffGroup: 'MO | Shift',
        active: true,
      },
      {
        id: 3,
        name: 'NUR SYUHADA',
        rosterName: 'Syuhada',
        staffCode: 'MO-005',
        staffGroup: 'MO | Shift',
        active: true,
      },
    ],
    activeStaffList: [
      {
        id: 2,
        name: 'MUHAMMAD ADI PUTERA',
        rosterName: 'Adi',
        staffCode: 'MO-001',
        staffGroup: 'MO | Shift',
        active: true,
      },
      {
        id: 3,
        name: 'NUR SYUHADA',
        rosterName: 'Syuhada',
        staffCode: 'MO-005',
        staffGroup: 'MO | Shift',
        active: true,
      },
    ],
    matched: [
      {
        staffId: 2,
        staffName: 'Adi',
        holidayDate: '2026-01-01',
        holidayName: "New Year's Day",
        workedShift: 'AM',
        status: 'USED',
        matchedGhkaDate: '2026-01-10',
        source: 'roster',
      },
      {
        staffId: 3,
        staffName: 'Syuhada',
        holidayDate: '2026-01-01',
        holidayName: "New Year's Day",
        workedShift: 'PM',
        status: 'UNCLAIMED',
        matchedGhkaDate: null,
        source: 'roster',
      },
    ],
    summaries: [
      {
        staffId: 2,
        staffName: 'Adi',
        openingBalance: 0,
        phWorked: 1,
        ghkaUsed: 1,
        outstanding: 0,
        excessGhkaUsed: 0,
      },
      {
        staffId: 3,
        staffName: 'Syuhada',
        openingBalance: 0,
        phWorked: 1,
        ghkaUsed: 0,
        outstanding: 1,
        excessGhkaUsed: 0,
      },
    ],
    warnings: [],
    matrixRows: [
      {
        date: '2026-01-01',
        name: "New Year's Day",
        doctors: {
          2: {
            classification: {
              earnsCredit: true,
              category: 'worked',
              normalizedShift: 'AM',
            },
            matchedRecord: {
              staffId: 2,
              staffName: 'Adi',
              holidayDate: '2026-01-01',
              holidayName: "New Year's Day",
              workedShift: 'AM',
              status: 'USED',
              matchedGhkaDate: '2026-01-10',
              source: 'roster',
            },
          },
          3: {
            classification: {
              earnsCredit: true,
              category: 'worked',
              normalizedShift: 'PM',
            },
            matchedRecord: {
              staffId: 3,
              staffName: 'Syuhada',
              holidayDate: '2026-01-01',
              holidayName: "New Year's Day",
              workedShift: 'PM',
              status: 'UNCLAIMED',
              matchedGhkaDate: null,
              source: 'roster',
            },
          },
        },
      },
      {
        date: '2026-02-01',
        name: 'Federal Territory Day',
        doctors: {
          2: {
            classification: {
              earnsCredit: false,
              category: 'official_ph_off',
              normalizedShift: 'HKA',
            },
          },
          3: {
            classification: {
              earnsCredit: false,
              category: 'mc',
              normalizedShift: 'MC',
            },
          },
        },
      },
    ],
    totals: {
      totalOpeningBalance: 0,
      totalWorked: 2,
      totalUsed: 1,
      totalOutstanding: 1,
    },
    memoSubmissionsMap: new Map<string, boolean>(),
    holidaysList: [
      { holidayDate: '2026-01-01', name: "New Year's Day", jurisdiction: 'federal_and_selangor' },
      {
        holidayDate: '2026-02-01',
        name: 'Federal Territory Day',
        jurisdiction: 'federal_and_selangor',
      },
    ],
    upsertOpeningBalanceMutation: { mutateAsync: vi.fn(), isPending: false },
    toggleMemoStatusMutation: { mutateAsync: mockToggleMemoMutateAsync, isPending: false },
    upsertHolidayMutation: { mutateAsync: vi.fn(), isPending: false },
    deleteHolidayMutation: { mutateAsync: vi.fn(), isPending: false },
  }),
}));

describe('PublicHolidayTrackerRoute mobile Annual Replacement Matrix', () => {
  it('renders 2-column mobile matrix matching MO view proportions for 1 MO at a time and switches between MOs', () => {
    render(<PublicHolidayTrackerRoute />);

    const mobileMatrix = screen.getByTestId('mobile-annual-matrix');
    const headers = within(mobileMatrix).getAllByRole('columnheader');
    expect(headers).toHaveLength(2);
    expect(headers[0]).not.toHaveClass('w-1/2');
    expect(headers[1]).toHaveClass('w-[136px]');
    expect(headers[0]).toHaveTextContent('Holiday');
    expect(headers[1]).toHaveTextContent('Adi');

    const holidayNameEl = within(mobileMatrix).getByText('Federal Territory Day');
    expect(holidayNameEl).toHaveClass('whitespace-normal', 'break-words');
    expect(holidayNameEl).not.toHaveClass('truncate');

    // First MO (Adi) records are shown
    expect(within(mobileMatrix).getByText('Worked AM')).toBeInTheDocument();
    expect(within(mobileMatrix).getByText('Claimed: 10 Jan')).toBeInTheDocument();
    expect(within(mobileMatrix).getByText('HKA')).toBeInTheDocument();
    expect(within(mobileMatrix).queryByText('Worked PM')).toBeNull();

    // Switch to second MO (Syuhada) via pill button
    fireEvent.click(within(mobileMatrix).getByRole('button', { name: /Syuhada/i }));
    expect(headers[1]).toHaveTextContent('Syuhada');
    expect(within(mobileMatrix).getByText('Worked PM')).toBeInTheDocument();
    expect(within(mobileMatrix).getByText('Unclaimed')).toBeInTheDocument();
    expect(within(mobileMatrix).getByText('MC')).toBeInTheDocument();
    expect(within(mobileMatrix).queryByText('Worked AM')).toBeNull();

    // Switch back to Adi via dropdown
    const select = within(mobileMatrix).getByLabelText('Select MO for mobile annual matrix');
    fireEvent.change(select, { target: { value: '2' } });
    expect(headers[1]).toHaveTextContent('Adi');
    expect(within(mobileMatrix).getByText('Worked AM')).toBeInTheDocument();

    // Step to next MO via Next button
    fireEvent.click(within(mobileMatrix).getByLabelText('Next MO'));
    expect(headers[1]).toHaveTextContent('Syuhada');
  });

  it('toggles memo submission when clicking a claimed cell in Memo Mode on mobile matrix', () => {
    mockToggleMemoMutateAsync.mockClear();
    render(<PublicHolidayTrackerRoute />);

    fireEvent.click(screen.getByRole('button', { name: /Memo Mode/i }));

    const mobileMatrix = screen.getByTestId('mobile-annual-matrix');
    fireEvent.click(within(mobileMatrix).getByText('Worked AM'));

    expect(mockToggleMemoMutateAsync).toHaveBeenCalledWith({
      staffId: 2,
      replacementDate: '2026-01-10',
      holidayDate: '2026-01-01',
      isSubmitted: true,
    });
  });

  it('wraps long holiday names without truncating in Personal View and uses compact MO column width', () => {
    render(<PublicHolidayTrackerRoute />);

    fireEvent.click(screen.getByRole('button', { name: /Personal/i }));

    const headers = screen.getAllByRole('columnheader');
    expect(headers).toHaveLength(2);
    expect(headers[1]).toHaveClass('w-[136px]');

    const holidayNameEl = screen.getByText('Federal Territory Day');
    expect(holidayNameEl).toHaveClass('whitespace-normal', 'break-words');
    expect(holidayNameEl).not.toHaveClass('truncate');
  });
});
