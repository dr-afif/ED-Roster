import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CourseRecordsSection } from '../CourseRecordsSection';

const mockSaveMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockBatchSaveMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockUploadAttachmentMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockLinkAttachmentMutateAsync = vi.fn().mockResolvedValue(undefined);
const mockDeleteAttachmentMutateAsync = vi.fn().mockResolvedValue(undefined);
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
  isEpUser: () => false,
}));

vi.mock('@/shared/ui', () => ({
  useToast: () => mockShowToast,
  SkeletonCardList: () => <div>Loading courses...</div>,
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

const mockHookReturn = {
  isLoading: false,
  error: null,
  availableYears: ['2025', '2026', '2027'],
  activeMoStaffList: [
    { id: 1, name: 'Dr. Owner', rosterName: 'Owner', staffCode: 'MO-01', active: true },
    { id: 2, name: 'Dr. Siti', rosterName: 'Siti', staffCode: 'MO-02', active: true },
  ],
  effectiveCourseDays: [
    {
      staffId: 1,
      staffName: 'Dr. Owner',
      rosterName: 'Owner',
      staffCode: 'MO-01',
      courseDate: '2026-06-26',
      shiftCode: 'COURSE',
      rosterNote: null,
      isAmended: false,
    },
    {
      staffId: 1,
      staffName: 'Dr. Owner',
      rosterName: 'Owner',
      staffCode: 'MO-01',
      courseDate: '2026-06-27',
      shiftCode: 'COURSE',
      rosterNote: null,
      isAmended: false,
    },
    {
      staffId: 2,
      staffName: 'Dr. Siti',
      rosterName: 'Siti',
      staffCode: 'MO-02',
      courseDate: '2026-04-12',
      shiftCode: 'COURSE',
      rosterNote: null,
      isAmended: false,
    },
  ],
  metadataMap: new Map([
    [
      '1_2026-06-26',
      {
        staffId: 1,
        courseDate: '2026-06-26',
        courseTitle: 'ATLS Provider',
        comments: 'HSAAS',
        attendanceRole: 'participant',
        courseScope: 'internal',
        updatedAt: null,
      },
    ],
    [
      '1_2026-06-27',
      {
        staffId: 1,
        courseDate: '2026-06-27',
        courseTitle: 'ATLS Provider',
        comments: 'HSAAS',
        attendanceRole: 'participant',
        courseScope: 'internal',
        updatedAt: null,
      },
    ],
  ]),
  attachments: [
    {
      id: 99,
      staffId: 2,
      courseDate: '2026-04-12',
      attachmentType: 'certificate' as const,
      sourceType: 'link' as const,
      fileName: 'Siti POCUS Cert',
      mimeType: null,
      sizeBytes: null,
      driveFileId: null,
      driveParentId: null,
      externalUrl: 'https://example.com/cert.pdf',
      sha256: null,
      createdAt: '2026-04-13T00:00:00Z',
    },
  ],
  saveSessionDetailsMutation: {
    mutateAsync: mockSaveMutateAsync,
    isPending: false,
  },
  batchSaveDetailsMutation: {
    mutateAsync: mockBatchSaveMutateAsync,
    isPending: false,
  },
  uploadAttachmentMutation: {
    mutateAsync: mockUploadAttachmentMutateAsync,
    isPending: false,
  },
  linkAttachmentMutation: {
    mutateAsync: mockLinkAttachmentMutateAsync,
    isPending: false,
  },
  deleteAttachmentMutation: {
    mutateAsync: mockDeleteAttachmentMutateAsync,
    isPending: false,
  },
};

vi.mock('../useCourseRecords', () => ({
  fetchCourseAttachmentPreviewBlob: vi.fn(),
  useCourseRecords: (
    _year: string,
    options: { canViewDepartment: boolean; userStaffId: number | null | undefined },
  ) => {
    if (options.canViewDepartment) {
      return mockHookReturn;
    }
    return {
      ...mockHookReturn,
      effectiveCourseDays: mockHookReturn.effectiveCourseDays.filter(
        (d) => d.staffId === options.userStaffId,
      ),
      attachments: mockHookReturn.attachments.filter((a) => a.staffId === options.userStaffId),
    };
  },
}));

describe('CourseRecordsSection', () => {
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

  it('shows department view with all MOs for admins and allows inline editing & saving', async () => {
    render(<CourseRecordsSection />);

    expect(screen.getByText('Department')).toBeInTheDocument();
    expect(screen.getByText('Personal')).toBeInTheDocument();
    expect(screen.getAllByText('Siti').length).toBeGreaterThan(0);

    const titleInputs = screen.getAllByLabelText(/Course title for Siti on 2026-04-12/i);
    const firstInput = titleInputs[0];
    expect(firstInput).toBeDefined();
    if (!firstInput) return;

    fireEvent.change(firstInput, { target: { value: 'POCUS Workshop' } });

    const roleGroup = screen.getAllByRole('group', {
      name: /Attendance role for Siti on 2026-04-12/i,
    })[0];
    const scopeGroup = screen.getAllByRole('group', {
      name: /Course type for Siti on 2026-04-12/i,
    })[0];
    expect(roleGroup).toBeDefined();
    expect(scopeGroup).toBeDefined();
    if (!roleGroup || !scopeGroup) return;

    const ajkBtn = roleGroup.querySelector('button');
    const scopeBtns = scopeGroup.querySelectorAll('button');
    const externalBtn = scopeBtns[1];
    expect(ajkBtn).toBeTruthy();
    expect(externalBtn).toBeTruthy();
    if (!ajkBtn || !externalBtn) return;

    fireEvent.click(ajkBtn);
    fireEvent.click(externalBtn);

    const saveButtons = screen.getAllByRole('button', { name: /Save/i });
    const rowSaveBtn = saveButtons.find((btn) => btn.textContent?.trim() === 'Save');
    expect(rowSaveBtn).toBeDefined();
    if (!rowSaveBtn) return;

    fireEvent.click(rowSaveBtn);

    await waitFor(() => {
      expect(mockSaveMutateAsync).toHaveBeenCalledWith({
        staffId: 2,
        dates: ['2026-04-12'],
        courseTitle: 'POCUS Workshop',
        comments: '',
        attendanceRole: 'ajk',
        courseScope: 'external',
      });
    });
  });

  it('filters to logged courses when clicking the Details Logged KPI card', () => {
    render(<CourseRecordsSection />);

    // Both Owner (logged) and Siti (pending) are initially visible
    expect(
      screen.getAllByLabelText(/Course title for Owner on 2026-06-26/i).length,
    ).toBeGreaterThan(0);
    expect(screen.getAllByLabelText(/Course title for Siti on 2026-04-12/i).length).toBeGreaterThan(
      0,
    );

    const loggedCard = screen.getByRole('button', { name: /Details Logged/i });
    fireEvent.click(loggedCard);

    expect(
      screen.getAllByLabelText(/Course title for Owner on 2026-06-26/i).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByLabelText(/Course title for Siti on 2026-04-12/i)).not.toBeInTheDocument();

    // Clicking again clears the filter
    fireEvent.click(loggedCard);
    expect(screen.getAllByLabelText(/Course title for Siti on 2026-04-12/i).length).toBeGreaterThan(
      0,
    );
  });

  it('restricts regular MO users to only their own attended courses', () => {
    mockAuthState.user = {
      authUserId: 'mo-uuid',
      email: 'siti@example.com',
      role: 'staff',
      staffId: 2,
      staffCode: 'MO-02',
      displayName: 'Dr. Siti',
      rosterName: 'Siti',
      staffGroup: 'Medical Officer',
    };

    render(<CourseRecordsSection />);

    expect(screen.queryByText('Department')).not.toBeInTheDocument();
    expect(screen.getAllByLabelText(/Course title for Siti on 2026-04-12/i).length).toBeGreaterThan(
      0,
    );
    expect(screen.queryByLabelText(/Course title for Owner/i)).not.toBeInTheDocument();
  });

  it('splits a grouped multi-day course into individual day rows when Split days is clicked', () => {
    render(<CourseRecordsSection />);

    const splitButtons = screen.getAllByRole('button', { name: /Split days/i });
    expect(splitButtons.length).toBeGreaterThan(0);
    const firstSplit = splitButtons[0];
    if (!firstSplit) return;

    fireEvent.click(firstSplit);

    expect(
      screen.getAllByLabelText(/Course title for Owner on 2026-06-26/i).length,
    ).toBeGreaterThan(0);
    expect(
      screen.getAllByLabelText(/Course title for Owner on 2026-06-27/i).length,
    ).toBeGreaterThan(0);
  });

  it('opens attachments modal to link a Drive file and opens preview modal from attachment chip', async () => {
    render(<CourseRecordsSection />);

    // Click existing Cert chip for Siti to open Preview modal
    const certChip = screen.getAllByTitle('Preview Siti POCUS Cert')[0];
    expect(certChip).toBeDefined();
    if (!certChip) return;
    fireEvent.click(certChip);

    expect(screen.getByRole('dialog', { name: 'Siti POCUS Cert' })).toBeInTheDocument();

    // Open attachments manager for Owner on 2026-06-26
    const manageBtn = screen.getAllByLabelText(/Manage attachments for Owner on 2026-06-26/i)[0];
    expect(manageBtn).toBeDefined();
    if (!manageBtn) return;
    fireEvent.click(manageBtn);

    const dialog = screen.getByRole('dialog', { name: 'Course Attachments' });
    expect(dialog).toBeInTheDocument();

    const linkTab = screen.getByRole('button', { name: /Link Drive File/i });
    fireEvent.click(linkTab);

    const urlInput = screen.getByPlaceholderText(/Paste Google Drive or document link/i);
    fireEvent.change(urlInput, {
      target: { value: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view' },
    });

    const attachLinkBtn = screen.getByRole('button', { name: /Attach Link/i });
    fireEvent.click(attachLinkBtn);

    await waitFor(() => {
      expect(mockLinkAttachmentMutateAsync).toHaveBeenCalledWith({
        staffId: 1,
        courseDate: '2026-06-26',
        attachmentType: 'certificate',
        url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view',
        fileName: undefined,
      });
    });
  });
});
