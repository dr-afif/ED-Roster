import type { CmeSessionRecord } from './types';

export const CME_DRIVE_SLIDES_FOLDER_URL =
  'https://drive.google.com/drive/folders/1oLPOSHiSUws3d1lqI3C9Vygn2Ul4YwCp';

export const CME_DRIVE_TIMETABLE_SHEET_URL =
  'https://docs.google.com/spreadsheets/d/1TkmF1oUR1mT2Zhdr9CwYlaMPljjdEY04w4jgENMh5a0/edit';

export const CME_DRIVE_MAIN_FOLDER_URL =
  'https://drive.google.com/drive/folders/1TX8mJySquacfUMX4cosdIhkUgfWhza0w';

/**
 * Extracts a Google Drive or Google Workspace file ID from common share/view URLs.
 */
export function extractDriveFileId(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('drive.google.com') && !host.endsWith('docs.google.com')) {
      return null;
    }

    const pathMatch = parsed.pathname.match(
      /\/(?:file|document|spreadsheets|presentation)\/d\/([A-Za-z0-9_-]{10,})/,
    );
    if (pathMatch?.[1]) {
      return pathMatch[1];
    }

    const idParam = parsed.searchParams.get('id');
    if (idParam && /^[A-Za-z0-9_-]{10,}$/.test(idParam)) {
      return idParam;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Returns true if the slide can be rendered directly from a binary blob (PDF or image),
 * as opposed to PowerPoint/Google Slides which use the Google Drive embed viewer.
 */
export function isPdfOrImageMime(
  mimeType: string | null | undefined,
  fileName?: string | null,
): boolean {
  const mime = (mimeType ?? '').toLowerCase();
  if (mime === 'application/pdf' || mime.startsWith('image/')) {
    return true;
  }
  const lowerName = (fileName ?? '').toLowerCase();
  return /\.(pdf|png|jpe?g|webp)$/.test(lowerName);
}

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const LONG_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export function formatMonthShort(month: number): string {
  return SHORT_MONTHS[month - 1] ?? `M${month}`;
}

export function formatMonthLong(month: number): string {
  return LONG_MONTHS[month - 1] ?? `Month ${month}`;
}

function formatIsoDayLabel(iso: string): string {
  const parts = iso.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return iso;
  return `${d} ${formatMonthShort(m)} ${y}`;
}

/**
 * Returns true if the CME has actually been presented (either has a Real Date or status='completed').
 */
export function isCmeCompleted(s: CmeSessionRecord): boolean {
  return Boolean(s.realDate) || s.status === 'completed';
}

/**
 * Returns true if the CME is still upcoming / pending presentation
 * (even if its proposed date or month has already passed).
 */
export function isCmeUpcoming(s: CmeSessionRecord): boolean {
  return !isCmeCompleted(s) && s.status !== 'cancelled';
}

/**
 * Returns true if the CME originated in an earlier schedule year than the viewed year.
 */
export function isCmeCarriedForward(s: CmeSessionRecord, activeYear: number): boolean {
  return s.scheduleYear < activeYear;
}

/**
 * Returns true if the CME is still upcoming/pending AND its proposed date or proposed month
 * is strictly before today.
 */
export function isCmeMissedProposedDate(s: CmeSessionRecord, todayIso: string): boolean {
  if (!isCmeUpcoming(s)) return false;

  if (s.presentationDate) {
    return s.presentationDate < todayIso;
  }

  const todayYear = Number(todayIso.slice(0, 4));
  const todayMonth = Number(todayIso.slice(5, 7));

  if (s.proposedMonth != null) {
    if (s.scheduleYear < todayYear) return true;
    if (s.scheduleYear === todayYear && s.proposedMonth < todayMonth) return true;
    return false;
  }

  return s.scheduleYear < todayYear;
}

export function formatProposedDateLabel(s: CmeSessionRecord): string {
  if (s.presentationDate) return formatIsoDayLabel(s.presentationDate);
  if (s.proposedMonth != null) return `${formatMonthShort(s.proposedMonth)} ${s.scheduleYear}`;
  return `Date TBD (${s.scheduleYear})`;
}

export function formatSessionDateSummary(s: CmeSessionRecord): string {
  if (s.realDate) return `Presented ${formatIsoDayLabel(s.realDate)}`;
  if (s.presentationDate) return `Proposed ${formatIsoDayLabel(s.presentationDate)}`;
  if (s.proposedMonth != null) {
    return `Proposed ${formatMonthShort(s.proposedMonth)} ${s.scheduleYear}`;
  }
  return `Date TBD (${s.scheduleYear})`;
}

export function getCmeGroupKey(s: CmeSessionRecord, activeYear: number): string {
  if (isCmeCarriedForward(s, activeYear) && isCmeUpcoming(s)) {
    return 'carried-forward';
  }
  if (s.realDate && s.realDate.startsWith(`${activeYear}-`)) {
    return s.realDate.slice(0, 7);
  }
  if (s.presentationDate && s.presentationDate.startsWith(`${activeYear}-`)) {
    return s.presentationDate.slice(0, 7);
  }
  if (s.proposedMonth != null) {
    return `${activeYear}-${String(s.proposedMonth).padStart(2, '0')}`;
  }
  return 'tbd';
}

export function getCmeSortKey(s: CmeSessionRecord, activeYear: number): string {
  if (isCmeCarriedForward(s, activeYear) && isCmeUpcoming(s)) {
    const origMonth = s.proposedMonth != null ? String(s.proposedMonth).padStart(2, '0') : '99';
    const origDate = s.presentationDate ?? `${s.scheduleYear}-${origMonth}-99`;
    return `0000-${origDate}`;
  }

  if (s.realDate && s.realDate.startsWith(`${activeYear}-`)) {
    return s.realDate;
  }
  if (s.presentationDate) {
    return s.presentationDate;
  }
  if (s.proposedMonth != null) {
    return `${activeYear}-${String(s.proposedMonth).padStart(2, '0')}-99`;
  }
  return `${activeYear}-99-99`;
}

/**
 * Computes summary KPI metrics for a year's CME sessions.
 */
export function computeCmeStats(
  sessions: readonly CmeSessionRecord[],
  todayIso: string,
  activeYear?: number,
) {
  const total = sessions.length;
  let upcoming = 0;
  let overdue = 0;
  let carriedForward = 0;
  let completed = 0;
  let withSlides = 0;
  let nextFutureUpcomingId: number | null = null;
  let earliestUpcomingId: number | null = null;

  const effectiveYear = activeYear ?? Number(todayIso.slice(0, 4));

  const sortedAsc = [...sessions].sort(
    (a, b) =>
      getCmeSortKey(a, effectiveYear).localeCompare(getCmeSortKey(b, effectiveYear)) || a.id - b.id,
  );

  for (const s of sortedAsc) {
    if (s.slideUrl) {
      withSlides += 1;
    }
    if (isCmeCompleted(s)) {
      completed += 1;
    }
    if (isCmeUpcoming(s)) {
      upcoming += 1;
      if (earliestUpcomingId === null) {
        earliestUpcomingId = s.id;
      }
      if (isCmeMissedProposedDate(s, todayIso)) {
        overdue += 1;
      } else if (nextFutureUpcomingId === null) {
        nextFutureUpcomingId = s.id;
      }
      if (activeYear !== undefined && isCmeCarriedForward(s, activeYear)) {
        carriedForward += 1;
      }
    }
  }

  const nextSessionId = nextFutureUpcomingId ?? earliestUpcomingId;
  const missingSlides = total - withSlides;
  const slidesPct = total > 0 ? Math.round((withSlides / total) * 100) : 0;

  return {
    total,
    upcoming,
    overdue,
    carriedForward,
    completed,
    withSlides,
    missingSlides,
    slidesPct,
    nextSessionId,
  };
}

function escapeCsvCell(value: string): string {
  const neutralized = /^[=+\-@]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * Builds a spreadsheet-safe CSV export of the visible CME timetable.
 */
export function buildCmeCsv(sessions: readonly CmeSessionRecord[]): string {
  const headers = [
    'Schedule Year',
    'Proposed Date',
    'Proposed Month',
    'Real Date (Presented)',
    'Presenter',
    'CME Title',
    'Status',
    'Slides',
    'Notes',
  ];
  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const s of sessions) {
    lines.push(
      [
        String(s.scheduleYear),
        s.presentationDate ?? '',
        s.proposedMonth != null ? formatMonthLong(s.proposedMonth) : '',
        s.realDate ?? '',
        s.presenterName,
        s.cmeTitle,
        s.status,
        s.slideUrl ?? '',
        s.notes,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }

  return lines.join('\r\n');
}
