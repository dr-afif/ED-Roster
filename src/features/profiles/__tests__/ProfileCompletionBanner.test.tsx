import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProfileCompletionBanner } from '../ProfileCompletionBanner';
import { computeProfileCompletion } from '../profileCompletion';
import type { MyProfileData } from '../useMyProfile';

function makeProfile(overrides: Partial<MyProfileData> = {}): MyProfileData {
  return {
    staff_id: 1,
    full_name: 'Dr Afif',
    email: 'afif@example.com',
    phone: '+60123456789',
    registration_number: 'MMC 88888 | APC 2027-44102',
    staff_number: 'A05412',
    ic_number: '940512-10-5421',
    telegram_chat_id: '123456789',
    telegram_username: '@dr_afif',
    telegram_linked_at: '2026-11-03T09:00:00Z',
    telegram_alerts_enabled: true,
    verification_status: 'verified',
    verified_at: '2026-11-03T09:00:00Z',
    directory: {
      staff_code: 'MO-01',
      roster_name: 'Dr Afif',
      display_name: 'Dr Afif',
      staff_group: 'Medical Officer',
      employment_status: 'active',
      active: true,
    },
    ...overrides,
  };
}

describe('ProfileCompletionBanner', () => {
  it('renders nothing when profile is 100% complete', () => {
    const completion = computeProfileCompletion(makeProfile());
    const { container } = render(
      <MemoryRouter>
        <ProfileCompletionBanner completion={completion} variant="desktop" />
      </MemoryRouter>,
    );
    expect(container.firstChild).toBeNull();
  });

  it('renders progress, missing item links, and Continue Setup CTA on desktop', () => {
    const completion = computeProfileCompletion(
      makeProfile({
        ic_number: null,
        registration_number: 'MMC 88888',
        telegram_chat_id: null,
      }),
    );

    render(
      <MemoryRouter>
        <ProfileCompletionBanner completion={completion} variant="desktop" />
      </MemoryRouter>,
    );

    expect(screen.getByText('Finish Setting Up Your Profile')).toBeInTheDocument();
    expect(screen.getByText('4/7 done · 57%')).toBeInTheDocument();

    const progressbar = screen.getByRole('progressbar', { name: /profile completion progress/i });
    expect(progressbar).toHaveAttribute('aria-valuenow', '57');

    const cta = screen.getByRole('link', { name: /continue setup/i });
    expect(cta).toHaveAttribute('href', '/profile/me?step=contact');

    expect(screen.getByRole('link', { name: /I\.C\. Number/i })).toHaveAttribute(
      'href',
      '/profile/me?step=contact',
    );
    expect(screen.getByRole('link', { name: /APC Number/i })).toHaveAttribute(
      'href',
      '/profile/me?step=credentials',
    );
    expect(screen.getByRole('link', { name: /Telegram Alerts/i })).toHaveAttribute(
      'href',
      '/profile/me?step=telegram',
    );
  });

  it('renders compact mobile variant with next step summary', () => {
    const completion = computeProfileCompletion(
      makeProfile({
        staff_number: null,
        ic_number: null,
      }),
    );

    render(
      <MemoryRouter>
        <ProfileCompletionBanner completion={completion} variant="mobile" />
      </MemoryRouter>,
    );

    expect(screen.getByText('5/7 · 71%')).toBeInTheDocument();
    expect(screen.getByText(/Next: Identity & Staff ID \(2 left\)/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /continue setup/i })).toHaveAttribute(
      'href',
      '/profile/me?step=identity',
    );
  });
});
