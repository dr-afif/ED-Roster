import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CmeRecordsSection } from '../CmeRecordsSection';

const mockUpdateMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockCreateMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockDeleteMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockSyncMutateAsync = vi.fn().mockResolvedValue({ imported: 3, updated: 1, skipped: 0 });
const mockUploadSlideMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockLinkSlideMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockRemoveSlideMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockShowToast = vi.fn();

const mockAuthState = {
  user: {
    authUserId: 'owner-uuid',
    email: 'owner@example.com',
    role: 'owner' as 'owner' | 'staff',
    staffId: 1,
    staffCode: 'MO-ADMIN',
    displayName: 'Dr. Owner',
    rosterName: 'Owner',
    staffGroup: 'SUPER-ADMIN | Office Hour (Non-Clinical)',
  },
};

vi.mock('@/platform/auth', () => ({
  useAuthBoundary: () => mockAuthState,
  isAdminPtpoUser: () => false,
}));

vi.mock('@/shared/ui', () => ({
  useToast: () => mockShowToast,
  SkeletonCardList: () => <div>Loading CME...</div>,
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

const mockSessions = [
  {
    id: 1,
    scheduleYear: 2026,
    presentationDate: '2026-06-15',
    proposedMonth: 6,
    realDate: '2026-06-15',
    staffId: 2,
    presenterName: 'Dr. Siti',
    cmeTitle: 'Stroke Thrombolysis',
    notes: 'ED Seminar Room',
    status: 'completed' as const,
    slideSource: 'upload' as const,
    slideFileName: '2026-06-15_Dr_Siti_Stroke.pdf',
    slideMimeType: 'application/pdf',
    slideSizeBytes: 204800,
    slideDriveFileId: '1AbCdEfGhIjKlMnOpQr',
    slideDriveParentId: '1oLPOSHiSUws3d1lqI3C9Vygn2Ul4YwCp',
    slideUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view',
    slideSha256: null,
    slideUploadedAt: '2026-06-15T08:00:00Z',
    sourceSystem: 'google_sheet' as const,
    updatedAt: '2026-06-15T08:00:00Z',
  },
  {
    id: 2,
    scheduleYear: 2026,
    presentationDate: '2026-04-02',
    proposedMonth: 4,
    realDate: null,
    staffId: 3,
    presenterName: 'Dr. Azrul',
    cmeTitle: 'Airway Pitfalls',
    notes: '',
    status: 'scheduled' as const,
    slideSource: null,
    slideFileName: null,
    slideMimeType: null,
    slideSizeBytes: null,
    slideDriveFileId: null,
    slideDriveParentId: null,
    slideUrl: null,
    slideSha256: null,
    slideUploadedAt: null,
    sourceSystem: 'app' as const,
    updatedAt: '2026-12-01T08:00:00Z',
  },
];

vi.mock('../useCmeSessions', () => ({
  fetchDriveSlideFiles: vi.fn().mockResolvedValue([]),
  fetchCmeSlidePreviewBlob: vi
    .fn()
    .mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' })),
  useCmeSessions: () => ({
    isLoading: false,
    error: null,
    sessions: mockSessions,
    availableYears: ['2025', '2026', '2027'],
    staffOptions: [
      { id: 2, name: 'Dr. Siti', rosterName: 'Siti', staffCode: 'MO-02' },
      { id: 3, name: 'Dr. Azrul', rosterName: 'Azrul', staffCode: 'MO-03' },
    ],
    createSessionMutation: { mutateAsync: mockCreateMutateAsync, isPending: false },
    updateSessionMutation: { mutateAsync: mockUpdateMutateAsync, isPending: false },
    deleteSessionMutation: { mutateAsync: mockDeleteMutateAsync, isPending: false },
    syncFromSheetMutation: { mutateAsync: mockSyncMutateAsync, isPending: false },
    uploadSlideMutation: { mutateAsync: mockUploadSlideMutateAsync, isPending: false },
    linkSlideMutation: { mutateAsync: mockLinkSlideMutateAsync, isPending: false },
    removeSlideMutation: { mutateAsync: mockRemoveSlideMutateAsync, isPending: false },
  }),
}));

describe('CmeRecordsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAuthState.user = {
      authUserId: 'owner-uuid',
      email: 'owner@example.com',
      role: 'owner',
      staffId: 1,
      staffCode: 'MO-ADMIN',
      displayName: 'Dr. Owner',
      rosterName: 'Owner',
      staffGroup: 'SUPER-ADMIN | Office Hour (Non-Clinical)',
    };
  });

  it('shows Sync Sheet & Add CME for admins and allows syncing', async () => {
    render(<CmeRecordsSection />);

    const syncBtn = screen.getByRole('button', { name: /Sync Sheet/i });
    expect(syncBtn).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add CME/i })).toBeInTheDocument();

    fireEvent.click(syncBtn);
    await waitFor(() => {
      expect(mockSyncMutateAsync).toHaveBeenCalledTimes(1);
    });
  });

  it('lets all MOs view full timetable & preview slides, while restricting edits to own sessions', async () => {
    mockAuthState.user = {
      authUserId: 'siti-uuid',
      email: 'siti@example.com',
      role: 'staff',
      staffId: 2,
      staffCode: 'MO-02',
      displayName: 'Dr. Siti',
      rosterName: 'Siti',
      staffGroup: 'Medical Officer',
    };

    render(<CmeRecordsSection />);

    // Admin actions hidden for regular MO
    expect(screen.queryByRole('button', { name: /Sync Sheet/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add CME/i })).not.toBeInTheDocument();

    // Both presenters visible in timetable
    expect(screen.getAllByText('Dr. Siti').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Dr. Azrul').length).toBeGreaterThan(0);

    // Can edit own title (Dr. Siti) and manage own slides, but NOT Dr. Azrul's
    expect(screen.getByLabelText(/CME title for Dr. Siti on 2026-06-15/i)).toBeInTheDocument();
    expect(
      screen.queryByLabelText(/CME title for Dr. Azrul on 2026-04-02/i),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText(/Manage slides for Dr. Siti on 2026-06-15/i)).toBeInTheDocument();
    expect(
      screen.queryByLabelText(/Manage slides for Dr. Azrul on 2026-04-02/i),
    ).not.toBeInTheDocument();

    // Missed proposed date without realDate stays visible under Upcoming filter
    expect(screen.getAllByText('Missed Proposed Date').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: /Upcoming/i }));
    expect(screen.getAllByText('Showing 1 of 2').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Airway Pitfalls').length).toBeGreaterThan(0);
    expect(
      screen.queryByLabelText(/CME title for Dr. Siti on 2026-06-15/i),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Upcoming/i }));

    // Can preview Dr. Siti's slides
    const previewBtn = screen.getAllByRole('button', { name: /^Preview/i })[0];
    expect(previewBtn).toBeDefined();
    if (!previewBtn) return;
    fireEvent.click(previewBtn);

    expect(
      screen.getByRole('dialog', { name: '2026-06-15_Dr_Siti_Stroke.pdf' }),
    ).toBeInTheDocument();
  });

  it('supports Overdue filter chip, Mark Presented quick action, and unsaved title batch bar', async () => {
    render(<CmeRecordsSection />);

    // Both Presented CME (top) and Not Yet Presented (bottom) sections render in order
    const [firstPresented] = screen.getAllByText(/Presented CME ·/i);
    const [firstPending] = screen.getAllByText(/Not Yet Presented ·/i);
    expect(firstPresented).toBeDefined();
    expect(firstPending).toBeDefined();
    if (firstPresented && firstPending) {
      expect(
        firstPresented.compareDocumentPosition(firstPending) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    // Overdue chip filters to missed proposed date session (Dr. Azrul)
    const overdueBtn = screen.getByRole('button', { name: /Overdue \(1\)/i });
    fireEvent.click(overdueBtn);
    expect(screen.getAllByText('Showing 1 of 2').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Airway Pitfalls').length).toBeGreaterThan(0);

    // Clear filters brings back both sessions
    fireEvent.click(screen.getByRole('button', { name: /Clear filters/i }));
    expect(screen.getAllByText(/Showing 2 of 2/i).length).toBeGreaterThan(0);

    // Editing inline title displays unsaved edits banner and saves cleanly
    const titleInput = screen.getByLabelText(/CME title for Dr. Azrul on 2026-04-02/i);
    fireEvent.change(titleInput, { target: { value: 'Airway Pitfalls Updated' } });
    expect(screen.getByText(/1 unsaved CME title edit/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Save All/i }));
    await waitFor(() => {
      expect(mockUpdateMutateAsync).toHaveBeenCalledWith({
        id: 2,
        cmeTitle: 'Airway Pitfalls Updated',
      });
    });

    // Mark Presented opens Edit CME Session modal pre-filled with today's Real Date & completed status
    const markPresentedBtns = screen.getAllByRole('button', { name: /Mark Presented/i });
    expect(markPresentedBtns.length).toBeGreaterThan(0);
    const firstMarkBtn = markPresentedBtns[0];
    if (!firstMarkBtn) return;
    fireEvent.click(firstMarkBtn);

    const dialog = screen.getByRole('dialog', { name: /Edit CME Session/i });
    expect(dialog).toBeInTheDocument();
    const realDateInput = screen.getByLabelText(
      /Real Date \(Actual Presented\)/i,
    ) as HTMLInputElement;
    expect(realDateInput.value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const statusSelect = screen.getByLabelText(/^Status$/i) as HTMLSelectElement;
    expect(statusSelect.value).toBe('completed');
  });
});
