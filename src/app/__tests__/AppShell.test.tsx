import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { App, EnvironmentErrorScreen } from '@/app/App';
import { createTestAppRouter } from '@/app/router';
import type { AuthBoundaryState } from '@/platform/auth';
import {
  createBrowserSupabaseClient,
  EnvironmentConfigurationError,
  validateSupabaseEnv,
  type SupabaseRuntimeBundle,
} from '@/platform/supabase';

function createSyntheticStagingBundle(): SupabaseRuntimeBundle {
  const config = validateSupabaseEnv({
    VITE_SUPABASE_URL: 'https://syntheticstaging.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_ui_test_key_123456',
    BASE_URL: '/ED-Roster/',
    MODE: 'test',
    VITE_APP_ENV: 'staging',
  });

  return {
    client: createBrowserSupabaseClient(config),
    metadata: {
      appEnv: config.appEnv,
      projectRef: config.projectRef,
      supabaseOrigin: config.supabaseOrigin,
      basePath: config.basePath,
      isProduction: config.isProduction,
    },
  };
}

const SYNTHETIC_STAGING_BUNDLE = createSyntheticStagingBundle();

const TEST_OWNER_AUTH_STATE: AuthBoundaryState = {
  status: 'authenticated',
  user: {
    authUserId: '00000000-0000-0000-0000-000000000001',
    email: 'test.admin@hospital.internal',
    role: 'owner',
    staffId: null,
    staffCode: null,
    displayName: 'Roster Administrator',
    rosterName: null,
  },
  unapprovedReason: null,
  unapprovedEmail: null,
  errorMessage: null,
  signInWithGoogle: vi.fn(),
  signOut: vi.fn(),
  retryBootstrap: vi.fn(),
};

describe('AppShell & Placeholder Routes', () => {
  it('renders accessible shell, non-production indicator, and navigates across placeholder routes', async () => {
    const user = userEvent.setup();
    const router = createTestAppRouter(['/']);

    render(
      <App
        runtimeBundle={SYNTHETIC_STAGING_BUNDLE}
        router={router}
        authState={TEST_OWNER_AUTH_STATE}
      />,
    );

    expect(
      screen.getByRole('heading', { level: 1, name: /Operations Overview/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Non-prod · staging/i)).toBeInTheDocument();
    const desktopSidebar = screen.getByLabelText(/Primary desktop navigation/i);
    expect(within(desktopSidebar).getByText('Roster Administrator')).toBeInTheDocument();

    // Skip link moves focus directly to #main-content without breaking router state.
    const skipLink = screen.getByRole('link', { name: /Skip to main content/i });
    await user.click(skipLink);
    expect(document.getElementById('main-content')).toHaveFocus();
    expect(router.state.location.pathname).toBe('/');

    // Navigate to current month Roster.
    await user.click(screen.getByRole('link', { name: /Open .* Roster Shell/i }));
    expect(
      await screen.findByRole('heading', { level: 1, name: /Roster/i }, { timeout: 15000 }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Table View/i })).toBeInTheDocument();

    // Navigate via desktop sidebar to Owner Admin -> Rules & Policies.
    await user.click(within(desktopSidebar).getByRole('link', { name: /Rules & Policies/i }));
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: /Roster Rules & Thresholds/i },
        { timeout: 15000 },
      ),
    ).toBeInTheDocument();
    expect(screen.getByText(/Owner Administration Boundary/i)).toBeInTheDocument();
  }, 35000);

  it('caps mobile bottom navigation at 5 controls and opens/closes the accessible More dialog', async () => {
    const user = userEvent.setup();
    const router = createTestAppRouter(['/requests']);

    render(
      <App
        runtimeBundle={SYNTHETIC_STAGING_BUNDLE}
        router={router}
        authState={TEST_OWNER_AUTH_STATE}
      />,
    );

    const mobileNav = screen.getByRole('navigation', { name: /Primary mobile navigation/i });
    const mobileLinks = within(mobileNav).getAllByRole('link');
    const moreButton = within(mobileNav).getByRole('button', { name: /More/i });

    expect(mobileLinks).toHaveLength(4);
    expect(moreButton).toHaveAttribute('aria-expanded', 'false');

    await user.click(moreButton);
    const dialog = screen.getByRole('dialog', { name: /More Destinations/i });
    expect(dialog).toBeInTheDocument();

    // Escape closes the dialog cleanly.
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: /More Destinations/i })).not.toBeInTheDocument();

    // Reopen and navigate to Documents Catalog.
    await user.click(moreButton);
    const reopenedDialog = screen.getByRole('dialog', { name: /More Destinations/i });
    await user.click(within(reopenedDialog).getByRole('link', { name: /Documents/i }));
    expect(
      await screen.findByRole(
        'heading',
        { level: 1, name: /Documents Catalog/i },
        { timeout: 15000 },
      ),
    ).toBeInTheDocument();
  });

  it('renders recovery states for invalid roster month URLs and unknown routes', async () => {
    const invalidMonthRouter = createTestAppRouter(['/rosters/2027/13']);
    const { unmount } = render(
      <App
        runtimeBundle={SYNTHETIC_STAGING_BUNDLE}
        router={invalidMonthRouter}
        authState={TEST_OWNER_AUTH_STATE}
      />,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: /Invalid Roster Period URL/i }),
    ).toBeInTheDocument();
    unmount();

    const notFoundRouter = createTestAppRouter(['/unknown/path']);
    render(
      <App
        runtimeBundle={SYNTHETIC_STAGING_BUNDLE}
        router={notFoundRouter}
        authState={TEST_OWNER_AUTH_STATE}
      />,
    );
    expect(
      await screen.findByRole('heading', { level: 1, name: /Page Not Found/i }),
    ).toBeInTheDocument();
  });

  it('renders an accessible diagnostic alert when environment configuration fails', () => {
    const error = new EnvironmentConfigurationError(['VITE_SUPABASE_URL is missing or empty.']);
    render(<EnvironmentErrorScreen error={error} />);

    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent(/Environment Configuration Required/i);
    expect(alert).toHaveTextContent(/VITE_SUPABASE_URL is missing or empty/i);
  });

  it('constrains main content width with min-w-0 and avoids squished header/nav icons when desktop sidebar is collapsed', async () => {
    const user = userEvent.setup();
    const router = createTestAppRouter(['/']);

    render(
      <App
        runtimeBundle={SYNTHETIC_STAGING_BUNDLE}
        router={router}
        authState={TEST_OWNER_AUTH_STATE}
      />,
    );

    const mainContent = document.getElementById('main-content');
    expect(mainContent).toHaveClass('min-w-0', 'flex-1');

    const desktopSidebar = screen.getByLabelText(/Primary desktop navigation/i);
    expect(desktopSidebar).toHaveClass('lg:w-[224px]');

    const collapseButton = within(desktopSidebar).getByRole('button', {
      name: /Collapse navigation sidebar/i,
    });
    await user.click(collapseButton);

    expect(desktopSidebar).toHaveClass('lg:w-20');
    const crestImg = within(desktopSidebar).getByAltText('Emergency Dept HSAAS crest');
    expect(crestImg).toHaveClass('h-9', 'w-9', 'shrink-0');
    expect(crestImg.closest('a')?.parentElement).toHaveClass('flex-col');

    const rosterLink = within(desktopSidebar).getByRole('link', { name: /Roster/i });
    expect(rosterLink).toHaveClass('h-10', 'w-10', 'justify-center');
    expect(rosterLink).not.toHaveClass('px-3');

    const expandButton = within(desktopSidebar).getByRole('button', {
      name: /Expand navigation sidebar/i,
    });
    await user.click(expandButton);
    expect(desktopSidebar).toHaveClass('lg:w-[224px]');
  });

  it('renders a version badge at the top of the page linking to App Info', async () => {
    const user = userEvent.setup();
    const router = createTestAppRouter(['/']);

    render(
      <App
        runtimeBundle={SYNTHETIC_STAGING_BUNDLE}
        router={router}
        authState={TEST_OWNER_AUTH_STATE}
      />,
    );

    const badge = screen.getByTestId('app-version-badge');
    expect(badge).toBeInTheDocument();
    expect(badge).toHaveTextContent(/^v\d+\.\d+\.\d+/);
    expect(badge).toHaveAttribute('href', '/about');

    await user.click(badge);
    expect(
      await screen.findByRole('heading', { level: 1, name: /App Info/i }, { timeout: 15000 }),
    ).toBeInTheDocument();
  });
});
