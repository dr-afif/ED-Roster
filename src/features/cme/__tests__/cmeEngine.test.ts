import { describe, expect, it } from 'vitest';
import {
  buildCmeCsv,
  computeCmeStats,
  extractDriveFileId,
  formatProposedDateLabel,
  getCmeGroupKey,
  isCmeCarriedForward,
  isCmeCompleted,
  isCmeMissedProposedDate,
  isCmeUpcoming,
  isPdfOrImageMime,
} from '../cmeEngine';
import type { CmeSessionRecord } from '../types';

const SAMPLE_SESSIONS: CmeSessionRecord[] = [
  {
    id: 1,
    scheduleYear: 2026,
    presentationDate: '2026-03-10',
    proposedMonth: 3,
    realDate: '2026-03-12',
    staffId: 2,
    presenterName: 'Dr. Bob',
    cmeTitle: 'Sepsis Bundle',
    notes: 'Seminar Room 1',
    status: 'completed',
    slideSource: 'upload',
    slideFileName: '2026-03-12_Dr_Bob_Sepsis_Bundle.pdf',
    slideMimeType: 'application/pdf',
    slideSizeBytes: 102400,
    slideDriveFileId: '1AbCdEfGhIjKlMnOpQr',
    slideDriveParentId: '1oLPOSHiSUws3d1lqI3C9Vygn2Ul4YwCp',
    slideUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view',
    slideSha256: null,
    slideUploadedAt: '2026-03-10T08:00:00Z',
    sourceSystem: 'google_sheet',
    updatedAt: '2026-03-10T08:00:00Z',
  },
  {
    id: 2,
    scheduleYear: 2026,
    presentationDate: '2026-04-02',
    proposedMonth: 4,
    realDate: null,
    staffId: 3,
    presenterName: 'Dr. Carol',
    cmeTitle: '=HYPERLINK("bad")',
    notes: 'ED Auditorium',
    status: 'scheduled',
    slideSource: null,
    slideFileName: null,
    slideMimeType: null,
    slideSizeBytes: null,
    slideDriveFileId: null,
    slideDriveParentId: null,
    slideUrl: null,
    slideSha256: null,
    slideUploadedAt: null,
    sourceSystem: 'app',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 3,
    scheduleYear: 2026,
    presentationDate: null,
    proposedMonth: 9,
    realDate: null,
    staffId: 4,
    presenterName: 'Dr. Dan',
    cmeTitle: 'Airway Pitfalls',
    notes: '',
    status: 'scheduled',
    slideSource: null,
    slideFileName: null,
    slideMimeType: null,
    slideSizeBytes: null,
    slideDriveFileId: null,
    slideDriveParentId: null,
    slideUrl: null,
    slideSha256: null,
    slideUploadedAt: null,
    sourceSystem: 'google_sheet',
    updatedAt: '2026-12-01T08:00:00Z',
  },
  {
    id: 4,
    scheduleYear: 2026,
    presentationDate: '2026-12-22',
    proposedMonth: 12,
    realDate: null,
    staffId: 5,
    presenterName: 'Dr. Eve',
    cmeTitle: 'Toxicology Update',
    notes: '',
    status: 'scheduled',
    slideSource: null,
    slideFileName: null,
    slideMimeType: null,
    slideSizeBytes: null,
    slideDriveFileId: null,
    slideDriveParentId: null,
    slideUrl: null,
    slideSha256: null,
    slideUploadedAt: null,
    sourceSystem: 'google_sheet',
    updatedAt: '2026-12-01T08:00:00Z',
  },
];

describe('cmeEngine', () => {
  it('extracts Google Drive and Slides file IDs from URLs', () => {
    expect(
      extractDriveFileId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view?usp=sharing'),
    ).toBe('1AbCdEfGhIjKlMnOpQr');
    expect(
      extractDriveFileId('https://docs.google.com/presentation/d/1AbCdEfGhIjKlMnOpQr/edit'),
    ).toBe('1AbCdEfGhIjKlMnOpQr');
    expect(extractDriveFileId('https://example.com/slides.pdf')).toBeNull();
  });

  it('detects PDF and image MIME types vs PowerPoint decks', () => {
    expect(isPdfOrImageMime('application/pdf', 'talk.pdf')).toBe(true);
    expect(isPdfOrImageMime('image/png', 'slide.png')).toBe(true);
    expect(
      isPdfOrImageMime(
        'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        'deck.pptx',
      ),
    ).toBe(false);
  });

  it('treats missed proposed dates & months as still upcoming and overdue until realDate is recorded', () => {
    const [presented, missedDate, missedMonthOnly, future] = SAMPLE_SESSIONS;
    if (!presented || !missedDate || !missedMonthOnly || !future) {
      throw new Error('Missing CME test fixture');
    }

    expect(isCmeCompleted(presented)).toBe(true);
    expect(isCmeUpcoming(presented)).toBe(false);
    expect(isCmeMissedProposedDate(presented, '2026-12-17')).toBe(false);

    expect(isCmeUpcoming(missedDate)).toBe(true);
    expect(isCmeMissedProposedDate(missedDate, '2026-12-17')).toBe(true);

    expect(isCmeUpcoming(missedMonthOnly)).toBe(true);
    expect(isCmeMissedProposedDate(missedMonthOnly, '2026-12-17')).toBe(true);
    expect(formatProposedDateLabel(missedMonthOnly)).toBe('Sep 2026');

    expect(isCmeUpcoming(future)).toBe(true);
    expect(isCmeMissedProposedDate(future, '2026-12-17')).toBe(false);

    const stats = computeCmeStats(SAMPLE_SESSIONS, '2026-12-17', 2026);
    expect(stats.total).toBe(4);
    expect(stats.completed).toBe(1);
    expect(stats.upcoming).toBe(3);
    expect(stats.overdue).toBe(2);
    expect(stats.withSlides).toBe(1);
    expect(stats.missingSlides).toBe(3);
    expect(stats.slidesPct).toBe(25);
    expect(stats.nextSessionId).toBe(4);
  });

  it('groups and counts carried-forward unpresented sessions in the next year', () => {
    const [, missedDate, missedMonthOnly] = SAMPLE_SESSIONS;
    if (!missedDate || !missedMonthOnly) {
      throw new Error('Missing CME test fixture');
    }
    const presentedIn2027: CmeSessionRecord = {
      ...missedMonthOnly,
      realDate: '2027-01-15',
      status: 'completed',
    };

    expect(isCmeCarriedForward(missedDate, 2027)).toBe(true);
    expect(getCmeGroupKey(missedDate, 2027)).toBe('carried-forward');
    expect(getCmeGroupKey(presentedIn2027, 2027)).toBe('2027-01');

    const stats2027 = computeCmeStats([missedDate, presentedIn2027], '2027-01-20', 2027);
    expect(stats2027.upcoming).toBe(1);
    expect(stats2027.carriedForward).toBe(1);
    expect(stats2027.completed).toBe(1);
  });

  it('builds formula-safe CSV export with Proposed Date and Real Date columns', () => {
    const csv = buildCmeCsv(SAMPLE_SESSIONS);
    expect(csv).toContain(
      'Schedule Year,Proposed Date,Proposed Month,Real Date (Presented),Presenter,CME Title,Status,Slides,Notes',
    );
    expect(csv).toContain('\'=HYPERLINK(""bad"")');
    expect(csv).toContain('2026-03-12');
  });
});
