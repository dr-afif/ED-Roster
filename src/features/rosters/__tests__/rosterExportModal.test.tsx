import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RosterExportModal } from '../components/RosterExportModal';
import * as livePdfExport from '../domain/livePdfExport';
import { buildPrintDocument } from '../domain/livePdfExport';

describe('RosterExportModal & livePdfExport', () => {
  const dummyStaff = [
    {
      id: 1,
      staffCode: 'MO-01',
      displayName: 'Dr Afif',
      rosterName: 'Dr Afif',
      role: 'owner' as const,
      isRosterEligible: true,
      active: true,
      seniorityRank: 1,
      staffGroup: 'mo' as const,
    },
    {
      id: 2,
      staffCode: 'MO-02',
      displayName: 'Dr Siti',
      rosterName: 'Dr Siti',
      role: 'member' as const,
      isRosterEligible: true,
      active: true,
      seniorityRank: 2,
      staffGroup: 'mo' as const,
    },
  ];

  const dummyAssignments = [
    { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AM' },
    { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'PM' },
  ];

  const dummyShifts = [
    {
      code: 'AM',
      label: 'Morning Shift',
      short_label: 'AM',
      color_token: 'emerald',
      sort_order: 1,
      is_active: true,
      start_time: '08:00',
      end_time: '16:00',
      duration_hours: 8,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
    {
      code: 'PM',
      label: 'Evening Shift',
      short_label: 'PM',
      color_token: 'amber',
      sort_order: 2,
      is_active: true,
      start_time: '16:00',
      end_time: '23:00',
      duration_hours: 7,
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    },
  ];

  it('renders modal with layout selectors, header fields, and signatures', () => {
    const handleClose = vi.fn();
    render(
      <RosterExportModal
        isOpen={true}
        onClose={handleClose}
        periodYear="2027"
        periodMonth="01"
        periodStart="2027-01-01"
        periodRevision={0}
        staffList={dummyStaff}
        assignments={dummyAssignments}
        shiftDefinitions={dummyShifts}
      />,
    );

    expect(screen.getByRole('heading', { name: /Roster PDF Export & Print/i })).toBeDefined();
    expect(screen.getByText('MO Roster')).toBeDefined();
    expect(screen.getByText('EP & MO Roster')).toBeDefined();
    expect(screen.getByText('EP')).toBeDefined();
    expect(screen.getByText('EP+')).toBeDefined();
    expect(screen.getByText(/Official Sign-Off Panels/i)).toBeDefined();
    expect(screen.getByLabelText('Prepared By').tagName).toBe('SELECT');
    expect(screen.getByLabelText('Checked By').tagName).toBe('SELECT');
    expect(screen.getByLabelText('Approved By').tagName).toBe('SELECT');
    expect(screen.getByRole('button', { name: /Print \/ Live Layout/i })).toBeDefined();
    expect(screen.getByRole('button', { name: /Download \.pdf/i })).toBeDefined();
  });

  it('switches document layouts when clicking layout cards', async () => {
    const user = userEvent.setup();
    render(
      <RosterExportModal
        isOpen={true}
        onClose={vi.fn()}
        periodYear="2027"
        periodMonth="01"
        periodStart="2027-01-01"
        periodRevision={0}
        staffList={dummyStaff}
        assignments={dummyAssignments}
        shiftDefinitions={dummyShifts}
      />,
    );

    await user.click(screen.getByText('EP & MO Roster'));
    await user.click(screen.getByText('EP+'));

    // Verify modal remains open and responsive
    expect(screen.getByRole('button', { name: /Print \/ Live Layout/i })).toBeDefined();
  });

  it('generates HTML print document with department header and signature blocks', () => {
    const html = buildPrintDocument({
      mainTitle: 'HOSPITAL SULTAN ABDUL AZIZ SHAH (HSAAS)',
      rosterType: 'MO ROSTER',
      monthYear: 'JANUARY 2027',
      version: 'FINAL',
      preparedBy: 'Dr Muhammad Afif',
      checkedBy: 'Emergency Physician IC',
      approvedBy: 'Head of Department',
      spreadsheetDays: [
        { dateStr: '2027-01-01', dayNum: 1, dayName: 'FRI', holidayName: "New Year's Day" },
      ],
      spreadsheetDoctors: [
        {
          name: 'Dr Afif',
          shifts: { '2027-01-01': { value: 'AM(S)', isStandby: true, isExtended: true } },
        },
      ],
    });

    expect(html).toContain('HOSPITAL SULTAN ABDUL AZIZ SHAH (HSAAS)');
    expect(html).toContain('MO ROSTER');
    expect(html).toContain('JANUARY 2027 FINAL');
    expect(html).toContain('Dr Muhammad Afif');
    expect(html).toContain('Emergency Physician IC');
    expect(html).toContain('Head of Department');
    expect(html).toContain('New Year&#39;s Day');
    expect(html).toContain('shift-cell-am');
    expect(html).toContain('Math.min(widthScale, heightScale)');
    expect(html).not.toContain('Math.min(widthScale, heightScale, 1)');
    expect(html).toContain('height: 8.5mm;');
    expect(html).toContain('width: 28mm;');
    expect(html).toContain('<span class="shift-val">AM</span>');
    expect(html).not.toContain('class="pdf-badge');
    expect(html).not.toContain('AM(S)');
  });

  it('uses staff full displayName and strips standby/extended modifiers in MO Roster table export', async () => {
    const user = userEvent.setup();
    const exportSpy = vi
      .spyOn(livePdfExport, 'openLiveRosterPdfExport')
      .mockImplementation(() => {});

    try {
      const fullNameStaff = dummyStaff.map((s, idx) =>
        idx === 0 ? { ...s, displayName: 'Dr Muhammad Afif bin Ahmad', rosterName: 'Dr Afif' } : s,
      );

      render(
        <RosterExportModal
          isOpen={true}
          onClose={vi.fn()}
          periodYear="2027"
          periodMonth="01"
          periodStart="2027-01-01"
          periodRevision={0}
          staffList={fullNameStaff}
          assignments={[
            { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'AMX' },
            { staffId: 1, dutyDate: '2027-01-02', shiftCode: 'OFF(S)' },
            { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'PM-X' },
          ]}
          shiftDefinitions={dummyShifts}
        />,
      );

      await user.click(screen.getByRole('button', { name: /Print \/ Live Layout/i }));

      expect(exportSpy).toHaveBeenCalledTimes(1);
      const arg = exportSpy.mock.calls[0]?.[0];
      expect(arg?.rosterType).toBe('MO ROSTER');
      expect(arg?.spreadsheetDoctors?.[0]?.name).toBe('Dr Muhammad Afif bin Ahmad');
      expect(arg?.spreadsheetDoctors?.[0]?.shifts?.['2027-01-01']?.value).toBe('AM');
      expect(arg?.spreadsheetDoctors?.[0]?.shifts?.['2027-01-02']?.value).toBe('OFF');
      expect(arg?.spreadsheetDoctors?.[1]?.shifts?.['2027-01-01']?.value).toBe('PM');
    } finally {
      exportSpy.mockRestore();
    }
  });

  it('hides MO-only Roster layout when allowMoOnlyLayout is false (EP users)', () => {
    render(
      <RosterExportModal
        isOpen={true}
        onClose={vi.fn()}
        periodYear="2027"
        periodMonth="01"
        periodStart="2027-01-01"
        periodRevision={0}
        staffList={dummyStaff}
        assignments={dummyAssignments}
        shiftDefinitions={dummyShifts}
        allowMoOnlyLayout={false}
      />,
    );

    expect(screen.queryByText('MO Roster')).toBeNull();
    expect(screen.queryByText(/Official Sign-Off Panels/i)).toBeNull();
    expect(screen.queryByLabelText('Prepared By')).toBeNull();
    expect(screen.getByText('EP & MO Roster')).toBeDefined();
    expect(screen.getByText('EP')).toBeDefined();
    expect(screen.getByText('EP+')).toBeDefined();
  });

  it('resolves assigned staff names from allStaffList in MO & EP ROSTER export instead of Dr <id>', async () => {
    const user = userEvent.setup();
    const exportSpy = vi
      .spyOn(livePdfExport, 'openLiveRosterPdfExport')
      .mockImplementation(() => {});

    try {
      render(
        <RosterExportModal
          isOpen={true}
          onClose={vi.fn()}
          periodYear="2026"
          periodMonth="12"
          periodStart="2026-12-01"
          periodRevision={1}
          staffList={dummyStaff}
          allStaffList={[
            ...dummyStaff,
            {
              id: 22,
              staffCode: 'MO-13',
              displayName: 'HARINDER',
              rosterName: 'Harinder',
              staffGroup: 'MO | Shift',
              active: true,
              mobileNumber: null,
            },
          ]}
          assignments={[{ staffId: 22, dutyDate: '2026-12-01', shiftCode: 'AM (X)' }]}
          shiftDefinitions={dummyShifts}
        />,
      );

      await user.click(screen.getByText('EP & MO Roster'));
      await user.click(screen.getByRole('button', { name: /Print \/ Live Layout/i }));

      expect(exportSpy).toHaveBeenCalledTimes(1);
      const arg = exportSpy.mock.calls[0]?.[0];
      expect(arg?.rosterType).toBe('MO & EP ROSTER');
      expect(arg?.rows?.[0]?.moAm).toContain('Harinder');
      expect(arg?.rows?.[0]?.moAm).not.toContain('Dr 22');
    } finally {
      exportSpy.mockRestore();
    }
  });

  it('excludes post-night (PN) shifts from moNight in MO & EP ROSTER export while keeping ON1', async () => {
    const user = userEvent.setup();
    const exportSpy = vi
      .spyOn(livePdfExport, 'openLiveRosterPdfExport')
      .mockImplementation(() => {});

    try {
      render(
        <RosterExportModal
          isOpen={true}
          onClose={vi.fn()}
          periodYear="2027"
          periodMonth="01"
          periodStart="2027-01-01"
          periodRevision={1}
          staffList={dummyStaff}
          assignments={[
            { staffId: 1, dutyDate: '2027-01-01', shiftCode: 'ON1' },
            { staffId: 2, dutyDate: '2027-01-01', shiftCode: 'PN' },
          ]}
          shiftDefinitions={dummyShifts}
        />,
      );

      await user.click(screen.getByText('EP & MO Roster'));
      await user.click(screen.getByRole('button', { name: /Print \/ Live Layout/i }));

      expect(exportSpy).toHaveBeenCalledTimes(1);
      const arg = exportSpy.mock.calls[0]?.[0];
      expect(arg?.rosterType).toBe('MO & EP ROSTER');
      expect(arg?.rows?.[0]?.moNight).toContain('Dr Afif');
      expect(arg?.rows?.[0]?.moNight).not.toContain('Dr Siti');
    } finally {
      exportSpy.mockRestore();
    }
  });
});
