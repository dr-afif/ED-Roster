import type {
  CourseAttachmentRecord,
  CourseMetadataRecord,
  CourseSessionRow,
  CourseStaffIdentity,
  EffectiveCourseDay,
  MoCourseSummary,
  RawAmendmentCourseLine,
  RawPlannedCourseRow,
} from './types';

export const COURSES_SHARED_DRIVE_FOLDER_URL =
  'https://drive.google.com/drive/folders/1rxhtGBqOIVRa6vEm7Q8habfGckGHfPZn';

/**
 * Extracts a Google Drive or Google Docs file ID from common share/view URLs.
 */
export function extractGoogleDriveFileId(rawUrl: string): string | null {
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
 * Returns all attachments belonging to any date in a course session for that MO.
 */
export function getSessionAttachments(
  session: Pick<CourseSessionRow, 'staffId' | 'dates'>,
  attachments: readonly CourseAttachmentRecord[],
): CourseAttachmentRecord[] {
  const dateSet = new Set(session.dates);
  return attachments.filter(
    (att) => att.staffId === session.staffId && dateSet.has(att.courseDate),
  );
}

export function getAttachmentTypeMeta(type: CourseAttachmentRecord['attachmentType']) {
  if (type === 'letter') {
    return {
      label: 'Letter',
      chipClass: 'border-[#B8CEF2] bg-[#DCE7F9] text-[#1E3A8A]',
    };
  }
  if (type === 'certificate') {
    return {
      label: 'Cert',
      chipClass: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]',
    };
  }
  return {
    label: 'File',
    chipClass: 'border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E]',
  };
}

const MS_PER_DAY = 86_400_000;

/**
 * Checks whether a roster shift code represents a COURSE shift (ignoring standby/extended modifiers).
 * Explicitly excludes COURT and non-course codes.
 */
export function isCourseShiftCode(shiftCode: string | null | undefined): boolean {
  if (!shiftCode) return false;
  const clean = shiftCode
    .replace(/\(s\)/gi, '')
    .replace(/-s\b/gi, '')
    .replace(/\(x\)/gi, '')
    .replace(/-x\b/gi, '')
    .trim()
    .toUpperCase();

  return clean === 'COURSE' || clean.startsWith('COURSE');
}

function parseUtcDateMs(isoDate: string): number | null {
  const parts = isoDate.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return null;
  return Date.UTC(y, m - 1, d);
}

function areConsecutiveIsoDates(prevIso: string, nextIso: string): boolean {
  const prevMs = parseUtcDateMs(prevIso);
  const nextMs = parseUtcDateMs(nextIso);
  if (prevMs === null || nextMs === null) return false;
  return nextMs - prevMs === MS_PER_DAY;
}

/**
 * Replays active amendment lines on top of the latest published planned assignments
 * to produce the effective list of COURSE days for a given year (and optional single staff scope).
 */
export function extractEffectiveCourseDays(params: {
  plannedRows: readonly RawPlannedCourseRow[];
  latestPublicationByPeriod: ReadonlyMap<number, string>;
  activeAmendmentLines: readonly RawAmendmentCourseLine[];
  staffMap: ReadonlyMap<number, CourseStaffIdentity>;
  year: string;
  restrictToStaffId?: number | null;
}): EffectiveCourseDay[] {
  const {
    plannedRows,
    latestPublicationByPeriod,
    activeAmendmentLines,
    staffMap,
    year,
    restrictToStaffId,
  } = params;

  const effectiveMap = new Map<string, EffectiveCourseDay>();

  for (const row of plannedRows) {
    if (restrictToStaffId != null && row.staffId !== restrictToStaffId) continue;
    if (!row.dutyDate.startsWith(year)) continue;

    const latestPubId = latestPublicationByPeriod.get(row.periodId);
    if (latestPublicationByPeriod.size > 0 && latestPubId && row.publicationId !== latestPubId) {
      continue;
    }

    if (!isCourseShiftCode(row.shiftCode)) continue;

    const staff = staffMap.get(row.staffId);
    const key = `${row.staffId}_${row.dutyDate}`;
    effectiveMap.set(key, {
      staffId: row.staffId,
      staffName: staff?.name || `Staff #${row.staffId}`,
      rosterName: staff?.rosterName || staff?.name || `Staff #${row.staffId}`,
      staffCode: staff?.staffCode ?? null,
      courseDate: row.dutyDate,
      shiftCode: row.shiftCode,
      rosterNote: row.cellNote?.trim() || null,
      isAmended: false,
    });
  }

  const sortedLines = [...activeAmendmentLines].sort(
    (a, b) => a.eventId - b.eventId || a.id - b.id,
  );

  for (const line of sortedLines) {
    if (restrictToStaffId != null && line.staffId !== restrictToStaffId) continue;
    if (!line.dutyDate.startsWith(year)) continue;

    const key = `${line.staffId}_${line.dutyDate}`;
    if (isCourseShiftCode(line.toShiftCode)) {
      const existing = effectiveMap.get(key);
      const staff = staffMap.get(line.staffId);
      effectiveMap.set(key, {
        staffId: line.staffId,
        staffName: existing?.staffName || staff?.name || `Staff #${line.staffId}`,
        rosterName:
          existing?.rosterName || staff?.rosterName || staff?.name || `Staff #${line.staffId}`,
        staffCode: existing?.staffCode ?? staff?.staffCode ?? null,
        courseDate: line.dutyDate,
        shiftCode: line.toShiftCode,
        rosterNote: line.notes?.trim() || existing?.rosterNote || null,
        isAmended: true,
      });
    } else {
      effectiveMap.delete(key);
    }
  }

  return Array.from(effectiveMap.values()).sort(
    (a, b) =>
      a.courseDate.localeCompare(b.courseDate) ||
      a.rosterName.localeCompare(b.rosterName) ||
      a.staffId - b.staffId,
  );
}

/**
 * Groups consecutive COURSE days for each MO into multi-day course sessions,
 * unless the user manually split that run or the dates have distinct saved metadata.
 */
export function groupCourseSessions(
  courseDays: readonly EffectiveCourseDay[],
  metadataMap: ReadonlyMap<string, CourseMetadataRecord>,
  splitRunKeys: ReadonlySet<string> = new Set(),
): CourseSessionRow[] {
  const byStaff = new Map<number, EffectiveCourseDay[]>();
  for (const day of courseDays) {
    const list = byStaff.get(day.staffId) ?? [];
    list.push(day);
    byStaff.set(day.staffId, list);
  }

  const sessions: CourseSessionRow[] = [];

  for (const [staffId, days] of byStaff.entries()) {
    const sortedDays = [...days].sort((a, b) => a.courseDate.localeCompare(b.courseDate));

    // Partition into consecutive calendar-day runs
    const runs: EffectiveCourseDay[][] = [];
    let currentRun: EffectiveCourseDay[] = [];

    for (const day of sortedDays) {
      const prev = currentRun[currentRun.length - 1];
      if (!prev || areConsecutiveIsoDates(prev.courseDate, day.courseDate)) {
        currentRun.push(day);
      } else {
        runs.push(currentRun);
        currentRun = [day];
      }
    }
    if (currentRun.length > 0) {
      runs.push(currentRun);
    }

    for (const run of runs) {
      const firstDay = run[0];
      if (!firstDay) continue;
      const runKey = `${staffId}_${firstDay.courseDate}`;
      const isManuallySplit = splitRunKeys.has(runKey);

      const dayMetas = run.map((d) => {
        const meta = metadataMap.get(`${staffId}_${d.courseDate}`);
        return {
          title: (meta?.courseTitle ?? '').trim(),
          comments: (meta?.comments ?? '').trim(),
          attendanceRole: meta?.attendanceRole ?? null,
          courseScope: meta?.courseScope ?? null,
          updatedAt: meta?.updatedAt ?? null,
        };
      });

      const firstMeta = dayMetas[0] ?? {
        title: '',
        comments: '',
        attendanceRole: null,
        courseScope: null,
        updatedAt: null,
      };
      const allMetaIdentical = dayMetas.every(
        (m) =>
          m.title === firstMeta.title &&
          m.comments === firstMeta.comments &&
          m.attendanceRole === firstMeta.attendanceRole &&
          m.courseScope === firstMeta.courseScope,
      );

      if (run.length > 1 && !isManuallySplit && allMetaIdentical) {
        const lastDay = run[run.length - 1] ?? firstDay;
        const notesSet = new Set<string>();
        let hasAmendedDay = false;
        for (const d of run) {
          if (d.rosterNote) notesSet.add(d.rosterNote);
          if (d.isAmended) hasAmendedDay = true;
        }
        const latestUpdatedAt =
          dayMetas
            .map((m) => m.updatedAt)
            .filter((v): v is string => Boolean(v))
            .sort()
            .pop() ?? null;

        sessions.push({
          id: `${staffId}_${firstDay.courseDate}_${lastDay.courseDate}`,
          runKey,
          staffId,
          staffName: firstDay.staffName,
          rosterName: firstDay.rosterName,
          staffCode: firstDay.staffCode,
          startDate: firstDay.courseDate,
          endDate: lastDay.courseDate,
          dates: run.map((d) => d.courseDate),
          dayCount: run.length,
          courseTitle: firstMeta.title,
          comments: firstMeta.comments,
          attendanceRole: firstMeta.attendanceRole,
          courseScope: firstMeta.courseScope,
          rosterNotes: Array.from(notesSet),
          hasAmendedDay,
          canSplit: true,
          isSplitFromMultiDay: false,
          updatedAt: latestUpdatedAt,
        });
      } else {
        run.forEach((d, idx) => {
          const meta = dayMetas[idx] ?? {
            title: '',
            comments: '',
            attendanceRole: null,
            courseScope: null,
            updatedAt: null,
          };
          sessions.push({
            id: `${staffId}_${d.courseDate}_${d.courseDate}`,
            runKey,
            staffId,
            staffName: d.staffName,
            rosterName: d.rosterName,
            staffCode: d.staffCode,
            startDate: d.courseDate,
            endDate: d.courseDate,
            dates: [d.courseDate],
            dayCount: 1,
            courseTitle: meta.title,
            comments: meta.comments,
            attendanceRole: meta.attendanceRole,
            courseScope: meta.courseScope,
            rosterNotes: d.rosterNote ? [d.rosterNote] : [],
            hasAmendedDay: d.isAmended,
            canSplit: false,
            isSplitFromMultiDay: run.length > 1,
            updatedAt: meta.updatedAt,
          });
        });
      }
    }
  }

  return sessions.sort(
    (a, b) =>
      a.startDate.localeCompare(b.startDate) ||
      a.rosterName.localeCompare(b.rosterName) ||
      a.staffId - b.staffId,
  );
}

/**
 * Summarizes course attendance and completion counts per MO for department overview pills.
 */
export function buildMoCourseSummaries(
  sessions: readonly CourseSessionRow[],
  activeMoStaffList: readonly CourseStaffIdentity[],
): MoCourseSummary[] {
  const map = new Map<number, MoCourseSummary>();

  for (const staff of activeMoStaffList) {
    map.set(staff.id, {
      staffId: staff.id,
      staffName: staff.name,
      rosterName: staff.rosterName,
      staffCode: staff.staffCode,
      sessionCount: 0,
      totalDays: 0,
      filledCount: 0,
      pendingCount: 0,
    });
  }

  for (const session of sessions) {
    let summary = map.get(session.staffId);
    if (!summary) {
      summary = {
        staffId: session.staffId,
        staffName: session.staffName,
        rosterName: session.rosterName,
        staffCode: session.staffCode,
        sessionCount: 0,
        totalDays: 0,
        filledCount: 0,
        pendingCount: 0,
      };
      map.set(session.staffId, summary);
    }

    summary.sessionCount += 1;
    summary.totalDays += session.dayCount;
    if (session.courseTitle.trim().length > 0) {
      summary.filledCount += 1;
    } else {
      summary.pendingCount += 1;
    }
  }

  return Array.from(map.values()).sort(
    (a, b) => b.totalDays - a.totalDays || a.rosterName.localeCompare(b.rosterName),
  );
}

function escapeCsvCell(value: string): string {
  const neutralized = /^[=+\-@]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

/**
 * Generates a spreadsheet-safe CSV export string for the visible course sessions.
 */
export function buildCourseCsv(
  sessions: readonly CourseSessionRow[],
  includeStaffColumn: boolean,
): string {
  const headers = includeStaffColumn
    ? [
        'Date(s)',
        'Days',
        'Medical Officer',
        'Staff Code',
        'Course Title',
        'Role',
        'Type',
        'Comments',
        'Status',
      ]
    : ['Date(s)', 'Days', 'Course Title', 'Role', 'Type', 'Comments', 'Status'];

  const lines = [headers.map(escapeCsvCell).join(',')];

  for (const s of sessions) {
    const dateLabel = s.dayCount > 1 ? `${s.startDate} to ${s.endDate}` : s.startDate;
    const statusLabel = s.courseTitle.trim().length > 0 ? 'Logged' : 'Pending';
    const roleLabel =
      s.attendanceRole === 'ajk' ? 'AJK' : s.attendanceRole === 'participant' ? 'Participant' : '';
    const scopeLabel =
      s.courseScope === 'internal' ? 'Internal' : s.courseScope === 'external' ? 'External' : '';
    const row = includeStaffColumn
      ? [
          dateLabel,
          String(s.dayCount),
          s.rosterName,
          s.staffCode ?? '',
          s.courseTitle,
          roleLabel,
          scopeLabel,
          s.comments,
          statusLabel,
        ]
      : [
          dateLabel,
          String(s.dayCount),
          s.courseTitle,
          roleLabel,
          scopeLabel,
          s.comments,
          statusLabel,
        ];

    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}
