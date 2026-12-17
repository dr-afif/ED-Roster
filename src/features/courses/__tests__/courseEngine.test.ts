import { describe, expect, it } from 'vitest';
import {
  buildCourseCsv,
  buildMoCourseSummaries,
  extractEffectiveCourseDays,
  extractGoogleDriveFileId,
  getSessionAttachments,
  groupCourseSessions,
  isCourseShiftCode,
} from '../courseEngine';
import type {
  CourseMetadataRecord,
  CourseStaffIdentity,
  RawAmendmentCourseLine,
  RawPlannedCourseRow,
} from '../types';

const STAFF_LIST: CourseStaffIdentity[] = [
  { id: 1, name: 'Dr. Alice', rosterName: 'Alice', staffCode: 'MO-01', active: true },
  { id: 2, name: 'Dr. Bob', rosterName: 'Bob', staffCode: 'MO-02', active: true },
];

const STAFF_MAP = new Map<number, CourseStaffIdentity>(STAFF_LIST.map((s) => [s.id, s]));

describe('courseEngine', () => {
  it('detects COURSE shift codes and excludes COURT or clinical shifts', () => {
    expect(isCourseShiftCode('COURSE')).toBe(true);
    expect(isCourseShiftCode('course(s)')).toBe(true);
    expect(isCourseShiftCode('COURSE-X')).toBe(true);
    expect(isCourseShiftCode('COURT')).toBe(false);
    expect(isCourseShiftCode('AM')).toBe(false);
    expect(isCourseShiftCode('GHKA')).toBe(false);
    expect(isCourseShiftCode(null)).toBe(false);
  });

  it('extracts effective COURSE days with latest publication filtering, active amendments, and staff isolation', () => {
    const latestPubs = new Map<number, string>([[10, 'pub-2']]);
    const plannedRows: RawPlannedCourseRow[] = [
      // Stale publication (ignored)
      {
        periodId: 10,
        publicationId: 'pub-1',
        staffId: 1,
        dutyDate: '2026-02-01',
        shiftCode: 'COURSE',
        cellNote: null,
      },
      // Latest publication
      {
        periodId: 10,
        publicationId: 'pub-2',
        staffId: 1,
        dutyDate: '2026-02-10',
        shiftCode: 'COURSE',
        cellNote: 'ATLS',
      },
      {
        periodId: 10,
        publicationId: 'pub-2',
        staffId: 2,
        dutyDate: '2026-02-11',
        shiftCode: 'COURSE',
        cellNote: null,
      },
    ];

    const activeAmendments: RawAmendmentCourseLine[] = [
      // Amendment moves staff 1 off COURSE on 2026-02-10
      {
        id: 1,
        eventId: 100,
        periodId: 10,
        staffId: 1,
        dutyDate: '2026-02-10',
        fromShiftCode: 'COURSE',
        toShiftCode: 'AM',
        notes: 'Cancelled',
      },
      // Amendment adds COURSE for staff 1 on 2026-03-05
      {
        id: 2,
        eventId: 101,
        periodId: 10,
        staffId: 1,
        dutyDate: '2026-03-05',
        fromShiftCode: 'OFF',
        toShiftCode: 'COURSE',
        notes: 'POCUS',
      },
    ];

    const deptDays = extractEffectiveCourseDays({
      plannedRows,
      latestPublicationByPeriod: latestPubs,
      activeAmendmentLines: activeAmendments,
      staffMap: STAFF_MAP,
      year: '2026',
    });

    expect(deptDays).toHaveLength(2);
    expect(deptDays.map((d) => `${d.staffId}:${d.courseDate}:${d.isAmended}`)).toEqual([
      '2:2026-02-11:false',
      '1:2026-03-05:true',
    ]);

    const aliceOnly = extractEffectiveCourseDays({
      plannedRows,
      latestPublicationByPeriod: latestPubs,
      activeAmendmentLines: activeAmendments,
      staffMap: STAFF_MAP,
      year: '2026',
      restrictToStaffId: 1,
    });
    expect(aliceOnly).toHaveLength(1);
    expect(aliceOnly[0]?.staffId).toBe(1);
    expect(aliceOnly[0]?.courseDate).toBe('2026-03-05');
  });

  it('groups consecutive multi-day courses and supports manual splitting', () => {
    const days = [
      {
        staffId: 1,
        staffName: 'Dr. Alice',
        rosterName: 'Alice',
        staffCode: 'MO-01',
        courseDate: '2026-06-26',
        shiftCode: 'COURSE',
        rosterNote: null,
        isAmended: false,
      },
      {
        staffId: 1,
        staffName: 'Dr. Alice',
        rosterName: 'Alice',
        staffCode: 'MO-01',
        courseDate: '2026-06-27',
        shiftCode: 'COURSE',
        rosterNote: null,
        isAmended: false,
      },
      {
        staffId: 1,
        staffName: 'Dr. Alice',
        rosterName: 'Alice',
        staffCode: 'MO-01',
        courseDate: '2026-06-28',
        shiftCode: 'COURSE',
        rosterNote: null,
        isAmended: false,
      },
    ];

    const metadata = new Map<string, CourseMetadataRecord>([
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
      [
        '1_2026-06-28',
        {
          staffId: 1,
          courseDate: '2026-06-28',
          courseTitle: 'ATLS Provider',
          comments: 'HSAAS',
          attendanceRole: 'participant',
          courseScope: 'internal',
          updatedAt: null,
        },
      ],
    ]);

    const grouped = groupCourseSessions(days, metadata);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.dayCount).toBe(3);
    expect(grouped[0]?.startDate).toBe('2026-06-26');
    expect(grouped[0]?.endDate).toBe('2026-06-28');
    expect(grouped[0]?.attendanceRole).toBe('participant');
    expect(grouped[0]?.courseScope).toBe('internal');
    expect(grouped[0]?.canSplit).toBe(true);

    const split = groupCourseSessions(days, metadata, new Set(['1_2026-06-26']));
    expect(split).toHaveLength(3);
    expect(split[0]?.isSplitFromMultiDay).toBe(true);
  });

  it('builds MO summaries and formula-safe CSV output', () => {
    const sessions = groupCourseSessions(
      [
        {
          staffId: 1,
          staffName: 'Dr. Alice',
          rosterName: 'Alice',
          staffCode: 'MO-01',
          courseDate: '2026-02-10',
          shiftCode: 'COURSE',
          rosterNote: null,
          isAmended: false,
        },
      ],
      new Map([
        [
          '1_2026-02-10',
          {
            staffId: 1,
            courseDate: '2026-02-10',
            courseTitle: '=CMD("test")',
            comments: 'Hall A, Level 2',
            attendanceRole: 'ajk',
            courseScope: 'external',
            updatedAt: null,
          },
        ],
      ]),
    );

    const summaries = buildMoCourseSummaries(sessions, STAFF_LIST);
    expect(summaries[0]?.staffId).toBe(1);
    expect(summaries[0]?.totalDays).toBe(1);
    expect(summaries[1]?.totalDays).toBe(0);

    const csv = buildCourseCsv(sessions, true);
    expect(csv).toContain('\'=CMD(""test"")');
    expect(csv).toContain('"Hall A, Level 2"');
    expect(csv).toContain(',AJK,External,');
  });

  it('extracts Google Drive file IDs and matches session attachments across multi-day courses', () => {
    expect(
      extractGoogleDriveFileId(
        'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/view?usp=sharing',
      ),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');
    expect(
      extractGoogleDriveFileId('https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQrStUvWxYz'),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');
    expect(
      extractGoogleDriveFileId(
        'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz/edit',
      ),
    ).toBe('1AbCdEfGhIjKlMnOpQrStUvWxYz');
    expect(extractGoogleDriveFileId('https://example.com/file.pdf')).toBeNull();

    const matched = getSessionAttachments({ staffId: 1, dates: ['2026-06-26', '2026-06-27'] }, [
      {
        id: 10,
        staffId: 1,
        courseDate: '2026-06-26',
        attachmentType: 'certificate',
        sourceType: 'upload',
        fileName: 'cert.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        driveFileId: 'drive1234567890',
        driveParentId: 'parent1',
        externalUrl: 'https://drive.google.com/file/d/drive1234567890/view',
        sha256: null,
        createdAt: '2026-06-26T00:00:00Z',
      },
      {
        id: 11,
        staffId: 2,
        courseDate: '2026-06-26',
        attachmentType: 'letter',
        sourceType: 'link',
        fileName: 'other.pdf',
        mimeType: null,
        sizeBytes: null,
        driveFileId: null,
        driveParentId: null,
        externalUrl: 'https://example.com/other.pdf',
        sha256: null,
        createdAt: '2026-06-26T00:00:00Z',
      },
    ]);
    expect(matched).toHaveLength(1);
    expect(matched[0]?.id).toBe(10);
  });
});
