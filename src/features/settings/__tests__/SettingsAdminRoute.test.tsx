import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthContext, type AuthBoundaryState } from '@/platform/auth/authContext';
import type { RequestFreezePeriod } from '@/features/requests/domain/freeze';
import { SettingsAdminRoute } from '../SettingsAdminRoute';

let mockFreezePeriods: RequestFreezePeriod[] = [];
const mockCreateMutateAsync = vi.fn().mockResolvedValue({});
const mockUpdateMutateAsync = vi.fn().mockResolvedValue({});
const mockDeleteMutateAsync = vi.fn().mockResolvedValue(1);

vi.mock('@/features/rosters/data/rosterQueries', () => ({
  useRuleVersionQuery: () => ({
    data: {
      id: 1,
      version: 1,
      effective_from: '2026-01-01',
      effective_to: null,
      config: {
        request_cutoff_day: 25,
        request_window_open: true,
        request_window_override_month: null,
      },
    },
    isLoading: false,
  }),
  useUpdateRuleVersionMutation: () => ({
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
  }),
}));

vi.mock('@/features/requests/useRequestFreezePeriods', () => ({
  useRequestFreezePeriodsQuery: () => ({
    data: mockFreezePeriods,
    isLoading: false,
    error: null,
  }),
  useCreateRequestFreezePeriodMutation: () => ({
    mutateAsync: mockCreateMutateAsync,
    isPending: false,
  }),
  useUpdateRequestFreezePeriodMutation: () => ({
    mutateAsync: mockUpdateMutateAsync,
    isPending: false,
  }),
  useDeleteRequestFreezePeriodMutation: () => ({
    mutateAsync: mockDeleteMutateAsync,
    isPending: false,
  }),
}));

vi.mock('@/features/requests/useRequests', () => ({
  useRequestShiftDefinitionsQuery: () => ({
    data: [
      { code: 'AM', is_active: true },
      { code: 'PM', is_active: true },
      { code: 'ON1', is_active: true },
      { code: 'OFF', is_active: true },
      { code: 'AL', is_active: true },
    ],
    isLoading: false,
  }),
}));

function renderSettingsRoute() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const authState: AuthBoundaryState = {
    status: 'authenticated',
    user: {
      authUserId: 'owner-uuid',
      email: 'owner@example.com',
      role: 'owner',
      staffId: 1,
      staffCode: 'MO-ADMIN',
      displayName: 'Department Owner',
      rosterName: 'Owner',
    },
    unapprovedReason: null,
    unapprovedEmail: null,
    errorMessage: null,
    retryBootstrap: vi.fn(),
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
  };

  return render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider value={authState}>
          <SettingsAdminRoute />
        </AuthContext.Provider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

describe('SettingsAdminRoute — Request Freeze & Blocked Dates', () => {
  beforeEach(() => {
    mockFreezePeriods = [
      {
        id: 10,
        label: 'Festive Freeze',
        start_date: '2027-03-10',
        end_date: '2027-03-14',
        scope: 'all',
        shift_codes: [],
        reason: 'Public holiday staffing',
        is_active: true,
      },
    ];
    mockCreateMutateAsync.mockClear();
    mockUpdateMutateAsync.mockClear();
    mockDeleteMutateAsync.mockClear();
  });

  it('renders existing freeze periods and toggles active/paused state', async () => {
    renderSettingsRoute();

    expect(screen.getByText('Request Freeze & Blocked Dates')).toBeInTheDocument();
    expect(screen.getByText('Festive Freeze')).toBeInTheDocument();
    expect(screen.getByText('All Requests (Full Blackout)')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: /Toggle Festive Freeze/i }));

    await waitFor(() => {
      expect(mockUpdateMutateAsync).toHaveBeenCalledWith({ id: 10, is_active: false });
    });
  });

  it('creates a date-range freeze period with specific shift codes', async () => {
    renderSettingsRoute();

    fireEvent.click(screen.getByRole('button', { name: /Add Freeze Period/i }));

    fireEvent.change(screen.getByLabelText(/Rule Label/i), {
      target: { value: 'Audit Week Lock' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Date Range/i }));

    fireEvent.change(screen.getByLabelText(/Start Date/i), {
      target: { value: '2027-04-01' },
    });
    fireEvent.change(screen.getByLabelText(/End Date/i), {
      target: { value: '2027-04-05' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Specific Shift Codes/i }));
    fireEvent.click(screen.getByRole('button', { name: /^ON1$/i }));

    fireEvent.click(screen.getByRole('button', { name: /Create Freeze Period/i }));

    await waitFor(() => {
      expect(mockCreateMutateAsync).toHaveBeenCalledWith({
        label: 'Audit Week Lock',
        start_date: '2027-04-01',
        end_date: '2027-04-05',
        scope: 'specific',
        shift_codes: ['OFF', 'AL', 'ON1'],
        reason: null,
        is_active: true,
      });
    });
  });

  it('edits and deletes an existing freeze period', async () => {
    renderSettingsRoute();

    fireEvent.click(screen.getByRole('button', { name: /Edit Festive Freeze/i }));
    fireEvent.change(screen.getByLabelText(/Rule Label/i), {
      target: { value: 'Updated Festive Freeze' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Freeze Changes/i }));

    await waitFor(() => {
      expect(mockUpdateMutateAsync).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 10,
          label: 'Updated Festive Freeze',
        }),
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Delete Festive Freeze/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm\?/i }));

    await waitFor(() => {
      expect(mockDeleteMutateAsync).toHaveBeenCalledWith(10);
    });
  });
});
