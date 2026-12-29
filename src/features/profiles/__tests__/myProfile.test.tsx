import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { MyProfileRoute } from '../MyProfileRoute';
import { AuthContext, type AuthBoundaryState } from '@/platform/auth/authContext';
import type { MyProfileData } from '../useMyProfile';

const mockMutateAsync = vi.fn().mockResolvedValue({});

function makeMockProfile(overrides: Partial<MyProfileData> = {}): MyProfileData {
  return {
    staff_id: 1,
    full_name: 'Dr Afif Test',
    email: 'afif@example.com',
    phone: '+60123456789',
    registration_number: 'MMC 88888 | APC 2027-44102',
    staff_number: 'A05412',
    ic_number: '940512-10-5421',
    telegram_chat_id: '99887766',
    telegram_username: '@dr_afif',
    telegram_linked_at: '2026-11-03T09:00:00Z',
    telegram_alerts_enabled: true,
    verification_status: 'verified',
    verified_at: '2026-11-03T09:00:00Z',
    directory: {
      staff_code: 'MO-ADMIN',
      roster_name: 'Dr Afif',
      display_name: 'Dr Afif Test',
      staff_group: 'Emergency Physician',
      employment_status: 'active',
      active: true,
    },
    ...overrides,
  };
}

let currentMockProfile: MyProfileData = makeMockProfile();

vi.mock('../useMyProfile', () => ({
  useMyProfileQuery: () => ({
    data: currentMockProfile,
    isLoading: false,
    error: null,
    refetch: vi.fn(),
    isFetching: false,
  }),
  useUpdateMyProfileMutation: () => ({
    mutateAsync: mockMutateAsync,
    isPending: false,
  }),
  useCreateTelegramLinkMutation: () => ({
    mutateAsync: vi.fn().mockResolvedValue({
      token: 'test-token',
      url: 'https://t.me/edroster_bot?start=test-token',
    }),
    isPending: false,
  }),
  useUnlinkTelegramMutation: () => ({
    mutateAsync: vi.fn().mockResolvedValue(true),
    isPending: false,
  }),
  TELEGRAM_BOT_USERNAME: 'edroster_bot',
}));

function renderProfile(initialEntry?: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const authState: AuthBoundaryState = {
    status: 'authenticated',
    user: {
      authUserId: 'test-user-id',
      email: 'afif@example.com',
      role: 'staff',
      staffId: 1,
      staffCode: 'MO-ADMIN',
      displayName: 'Dr Afif Test',
      rosterName: 'Dr Afif',
    },
    unapprovedReason: null,
    unapprovedEmail: null,
    errorMessage: null,
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    retryBootstrap: vi.fn(),
  };

  if (initialEntry) {
    return render(
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider value={authState}>
          <MemoryRouter initialEntries={[initialEntry]}>
            <Routes>
              <Route path="/profile/me" element={<MyProfileRoute />} />
              <Route path="/" element={<div>Dashboard Home</div>} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );
  }

  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={authState}>
        <MyProfileRoute />
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe('MyProfileRoute', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mockMutateAsync.mockClear();
    currentMockProfile = makeMockProfile();
  });

  it('defaults to All Fields when profile is 100% complete and submits full updates', async () => {
    renderProfile();

    expect(screen.getByText('My Profile')).toBeInTheDocument();
    expect(screen.getByText('MO-ADMIN')).toBeInTheDocument();
    expect(screen.getByText('Emergency Physician')).toBeInTheDocument();
    expect(screen.getByText(/7 of 7 completed · 100%/i)).toBeInTheDocument();

    const fullNameInput = screen.getByLabelText(/full registered name/i);
    expect(fullNameInput).toHaveValue('Dr Afif Test');

    const phoneInput = screen.getByLabelText(/contact phone number/i);
    expect(phoneInput).toHaveValue('012-345 6789');
    fireEvent.change(phoneInput, { target: { value: '+60199999999' } });
    expect(phoneInput).toHaveValue('019-999 9999');

    const staffNumberInput = screen.getByLabelText(/staff number/i);
    expect(staffNumberInput).toHaveValue('A05412');
    fireEvent.change(staffNumberInput, { target: { value: 'A09999' } });

    const saveButton = screen.getByRole('button', { name: /save profile details/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        full_name: 'Dr Afif Test',
        phone: '019-999 9999',
        registration_number: 'MMC 88888 | APC 2027-44102',
        staff_number: 'A09999',
        ic_number: '940512-10-5421',
      });
    });

    expect(window.localStorage.getItem('resq.profile.v1.staffNumber.1')).toBe('A09999');
  });

  it('preserves trailing | TG tag in registration_number when saving in All Fields', async () => {
    currentMockProfile = makeMockProfile({
      registration_number: 'MMC 88888 | TG',
      telegram_chat_id: '99887766',
    });
    renderProfile();

    fireEvent.click(screen.getByRole('button', { name: /all fields/i }));

    const mmcInput = screen.getByLabelText(/malaysian medical council/i);
    expect(mmcInput).toHaveValue('MMC 88888');
    fireEvent.change(mmcInput, { target: { value: 'MMC 99887' } });

    const saveButton = screen.getByRole('button', { name: /save profile details/i });
    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        full_name: 'Dr Afif Test',
        phone: '012-345 6789',
        registration_number: 'MMC 99887 | TG',
        staff_number: 'A05412',
        ic_number: '940512-10-5421',
      });
    });
  });

  it('opens in Guided Setup on the first incomplete step and saves one step at a time', async () => {
    currentMockProfile = makeMockProfile({
      staff_number: null,
      ic_number: null,
      telegram_chat_id: null,
    });

    renderProfile();

    expect(screen.getByText(/Step 1 of 4/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Identity & Staff ID/i })).toBeInTheDocument();

    const staffNumberInput = screen.getByLabelText(/staff number/i);
    fireEvent.change(staffNumberInput, { target: { value: 'A07777' } });

    fireEvent.click(screen.getByRole('button', { name: /save & continue/i }));

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        full_name: 'Dr Afif Test',
        staff_number: 'A07777',
      });
    });

    // Advances to Step 2 automatically
    expect(await screen.findByText(/Step 2 of 4/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Personal & Contact/i })).toBeInTheDocument();
  });

  it('allows skipping a step without saving and preserves typed values when switching to All Fields', () => {
    currentMockProfile = makeMockProfile({
      staff_number: null,
      ic_number: null,
      telegram_chat_id: null,
    });

    renderProfile();

    const staffNumberInput = screen.getByLabelText(/staff number/i);
    fireEvent.change(staffNumberInput, { target: { value: 'A05555' } });

    fireEvent.click(screen.getByRole('button', { name: /skip for now/i }));
    expect(mockMutateAsync).not.toHaveBeenCalled();
    expect(screen.getByText(/Step 2 of 4/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /all fields/i }));
    expect(screen.getByLabelText(/staff number/i)).toHaveValue('A05555');
  });

  it('supports deep-linking directly to a specific onboarding step via ?step=contact and formats 11-digit phones', async () => {
    renderProfile('/profile/me?step=contact');

    expect(screen.getByText(/Step 2 of 4/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Personal & Contact/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/I\.C\. Number/i)).toBeInTheDocument();

    const phoneInput = screen.getByLabelText(/contact phone number/i);
    fireEvent.change(phoneInput, { target: { value: '01112345678' } });
    expect(phoneInput).toHaveValue('011-1234 5678');

    fireEvent.click(screen.getByRole('button', { name: /save & continue/i }));

    await waitFor(() => {
      expect(mockMutateAsync).toHaveBeenCalledWith({
        ic_number: '940512-10-5421',
        phone: '011-1234 5678',
      });
    });
  });
});
