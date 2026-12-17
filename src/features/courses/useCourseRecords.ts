import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { queryKeys } from '@/platform/query';
import { supabase } from '@/platform/supabase';
import { extractEffectiveCourseDays, extractGoogleDriveFileId } from './courseEngine';
import type {
  CourseAttachmentRecord,
  CourseAttachmentSource,
  CourseAttachmentType,
  CourseAttendanceRole,
  CourseMetadataRecord,
  CourseScope,
  CourseStaffIdentity,
  RawAmendmentCourseLine,
  RawPlannedCourseRow,
} from './types';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

function normalizeAttachmentType(val: string | null | undefined): CourseAttachmentType {
  if (val === 'letter' || val === 'certificate' || val === 'other') return val;
  return 'other';
}

function normalizeAttachmentSource(val: string | null | undefined): CourseAttachmentSource {
  if (val === 'upload' || val === 'link') return val;
  return 'link';
}

async function fileToBase64(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function extractEdgeFunctionErrorMessage(err: unknown, fallback: string): Promise<string> {
  let message = err instanceof Error ? err.message : fallback;
  try {
    const ctx = (err as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const parsed = (await ctx.json()) as { error?: string };
      if (parsed?.error) message = parsed.error;
    }
  } catch {
    // Ignore JSON parse failures
  }
  return message;
}

export async function fetchCourseAttachmentPreviewBlob(attachmentId: number): Promise<Blob> {
  const { data, error } = await supabase.functions.invoke<Blob>('manage-course-attachment', {
    body: { action: 'preview', attachmentId },
  });

  if (error) {
    throw new Error(
      await extractEdgeFunctionErrorMessage(error, 'Failed to load attachment preview'),
    );
  }

  if (data instanceof Blob) {
    return data;
  }

  throw new Error('Preview endpoint returned an unexpected response format.');
}

export interface UploadCourseAttachmentInput {
  staffId: number;
  courseDate: string;
  attachmentType: CourseAttachmentType;
  file: File;
  courseTitle?: string;
}

export interface LinkCourseAttachmentInput {
  staffId: number;
  courseDate: string;
  attachmentType: CourseAttachmentType;
  url: string;
  fileName?: string;
}

function normalizeAttendanceRole(val: string | null | undefined): CourseAttendanceRole | null {
  if (val === 'ajk' || val === 'participant') return val;
  return null;
}

function normalizeCourseScope(val: string | null | undefined): CourseScope | null {
  if (val === 'internal' || val === 'external') return val;
  return null;
}

export interface SaveCourseSessionInput {
  staffId: number;
  dates: string[];
  courseTitle: string;
  comments: string;
  attendanceRole: CourseAttendanceRole | null;
  courseScope: CourseScope | null;
}

export interface UseCourseRecordsOptions {
  canViewDepartment: boolean;
  userStaffId: number | null | undefined;
}

export function useCourseRecords(year: string, options: UseCourseRecordsOptions) {
  const queryClient = useQueryClient();
  const { canViewDepartment, userStaffId } = options;
  const restrictToStaffId = canViewDepartment ? null : (userStaffId ?? null);
  const scopeKey = canViewDepartment ? 'department' : `staff-${userStaffId ?? 'none'}`;
  const isScopeEnabled = canViewDepartment || userStaffId != null;

  // 1. Fetch roster periods & publications to determine latest publication per period and available years
  const periodsAndPublicationsQuery = useQuery({
    queryKey: [...queryKeys.courses.all, 'periods-publications'] as const,
    queryFn: async () => {
      const [{ data: periods, error: periodsErr }, { data: pubs, error: pubsErr }] =
        await Promise.all([
          supabase.from('roster_periods').select('id, period_start, status'),
          supabase
            .from('roster_publications')
            .select('id, period_id, publication_version')
            .order('publication_version', { ascending: false }),
        ]);

      if (periodsErr) throw periodsErr;
      if (pubsErr) throw pubsErr;

      return {
        periods: periods ?? [],
        publications: pubs ?? [],
      };
    },
    staleTime: 1000 * 60 * 5,
  });

  // 2. Fetch Staff Directory (filtering clinical MOs for department summary pills)
  const staffQuery = useQuery({
    queryKey: [...queryKeys.courses.all, 'staff-directory'] as const,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('staff_directory')
        .select('id, staff_code, roster_name, display_name, staff_group, active')
        .order('id', { ascending: true });

      if (error) throw error;
      return data ?? [];
    },
    staleTime: 1000 * 60 * 5,
  });

  // 3. Fetch COURSE days from published planned assignments + active amendments for the selected year
  const rosterCourseDaysQuery = useQuery({
    queryKey: queryKeys.courses.rosterDays(year, scopeKey),
    enabled: isScopeEnabled,
    queryFn: async () => {
      const yearStart = `${year}-01-01`;
      const yearEnd = `${year}-12-31`;
      const pageSize = 1000;

      const plannedRows: RawPlannedCourseRow[] = [];
      let from = 0;
      while (true) {
        let query = supabase
          .from('roster_planned_assignments')
          .select('period_id, publication_id, staff_id, duty_date, shift_code, cell_note')
          .gte('duty_date', yearStart)
          .lte('duty_date', yearEnd)
          .ilike('shift_code', 'COURSE%')
          .order('duty_date', { ascending: true })
          .order('staff_id', { ascending: true })
          .range(from, from + pageSize - 1);

        if (restrictToStaffId != null) {
          query = query.eq('staff_id', restrictToStaffId);
        }

        const { data, error } = await query;
        if (error) throw error;

        const batch = data ?? [];
        for (const r of batch) {
          plannedRows.push({
            periodId: r.period_id,
            publicationId: r.publication_id,
            staffId: r.staff_id,
            dutyDate: r.duty_date,
            shiftCode: r.shift_code,
            cellNote: r.cell_note,
          });
        }
        if (batch.length < pageSize) break;
        from += pageSize;
      }

      const activeAmendmentLines: RawAmendmentCourseLine[] = [];
      let amendFrom = 0;
      while (true) {
        let amendQuery = supabase
          .from('roster_amendment_lines')
          .select(
            `
            id,
            event_id,
            period_id,
            staff_id,
            duty_date,
            from_shift_code,
            to_shift_code,
            notes,
            roster_amendment_events!inner (
              id,
              status
            )
          `,
          )
          .eq('roster_amendment_events.status', 'active')
          .gte('duty_date', yearStart)
          .lte('duty_date', yearEnd)
          .order('event_id', { ascending: true })
          .order('id', { ascending: true })
          .range(amendFrom, amendFrom + pageSize - 1);

        if (restrictToStaffId != null) {
          amendQuery = amendQuery.eq('staff_id', restrictToStaffId);
        }

        const { data, error } = await amendQuery;
        if (error) throw error;

        const batch = data ?? [];
        for (const l of batch) {
          activeAmendmentLines.push({
            id: l.id,
            eventId: l.event_id,
            periodId: l.period_id,
            staffId: l.staff_id,
            dutyDate: l.duty_date,
            fromShiftCode: l.from_shift_code,
            toShiftCode: l.to_shift_code,
            notes: l.notes,
          });
        }
        if (batch.length < pageSize) break;
        amendFrom += pageSize;
      }

      return { plannedRows, activeAmendmentLines };
    },
    staleTime: 1000 * 60 * 2,
  });

  // 4. Fetch editable course metadata (course_title, comments) from mo_course_records
  const courseMetadataQuery = useQuery({
    queryKey: queryKeys.courses.metadata(year, scopeKey),
    enabled: isScopeEnabled,
    queryFn: async () => {
      const yearStart = `${year}-01-01`;
      const yearEnd = `${year}-12-31`;

      let query = supabase
        .from('mo_course_records')
        .select(
          'staff_id, course_date, course_title, comments, attendance_role, course_scope, updated_at',
        )
        .gte('course_date', yearStart)
        .lte('course_date', yearEnd)
        .order('course_date', { ascending: true });

      if (restrictToStaffId != null) {
        query = query.eq('staff_id', restrictToStaffId);
      }

      const { data, error } = await query;
      if (error) throw error;

      return (data ?? []).map((r): CourseMetadataRecord => ({
        staffId: r.staff_id,
        courseDate: r.course_date,
        courseTitle: r.course_title ?? '',
        comments: r.comments ?? '',
        attendanceRole: normalizeAttendanceRole(r.attendance_role),
        courseScope: normalizeCourseScope(r.course_scope),
        updatedAt: r.updated_at ?? null,
      }));
    },
    staleTime: 1000 * 60,
  });

  // Persist a single session's metadata across all of its dates
  const saveSessionDetailsMutation = useMutation({
    mutationFn: async (input: SaveCourseSessionInput) => {
      const courseTitle = input.courseTitle.trim();
      const comments = input.comments.trim();
      const attendanceRole = input.attendanceRole ?? null;
      const courseScope = input.courseScope ?? null;
      if (input.dates.length === 0) return;

      if (!courseTitle && !comments && !attendanceRole && !courseScope) {
        const { error } = await supabase
          .from('mo_course_records')
          .delete()
          .eq('staff_id', input.staffId)
          .in('course_date', input.dates);

        if (error) throw error;
        return;
      }

      const payload = input.dates.map((courseDate) => ({
        staff_id: input.staffId,
        course_date: courseDate,
        course_title: courseTitle,
        comments,
        attendance_role: attendanceRole,
        course_scope: courseScope,
      }));

      const { error } = await supabase
        .from('mo_course_records')
        .upsert(payload, { onConflict: 'staff_id,course_date' });

      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.courses.metadata(year, scopeKey) });
    },
  });

  // Batch save multiple edited sessions at once
  const batchSaveDetailsMutation = useMutation({
    mutationFn: async (inputs: SaveCourseSessionInput[]) => {
      if (inputs.length === 0) return;

      const upsertRows: Array<{
        staff_id: number;
        course_date: string;
        course_title: string;
        comments: string;
        attendance_role: CourseAttendanceRole | null;
        course_scope: CourseScope | null;
      }> = [];
      const deleteGroups: Array<{ staffId: number; dates: string[] }> = [];

      for (const item of inputs) {
        const title = item.courseTitle.trim();
        const comments = item.comments.trim();
        const attendanceRole = item.attendanceRole ?? null;
        const courseScope = item.courseScope ?? null;
        if (!title && !comments && !attendanceRole && !courseScope) {
          if (item.dates.length > 0) {
            deleteGroups.push({ staffId: item.staffId, dates: item.dates });
          }
        } else {
          for (const d of item.dates) {
            upsertRows.push({
              staff_id: item.staffId,
              course_date: d,
              course_title: title,
              comments,
              attendance_role: attendanceRole,
              course_scope: courseScope,
            });
          }
        }
      }

      if (upsertRows.length > 0) {
        const { error } = await supabase
          .from('mo_course_records')
          .upsert(upsertRows, { onConflict: 'staff_id,course_date' });
        if (error) throw error;
      }

      for (const del of deleteGroups) {
        const { error } = await supabase
          .from('mo_course_records')
          .delete()
          .eq('staff_id', del.staffId)
          .in('course_date', del.dates);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.courses.metadata(year, scopeKey) });
    },
  });

  // 5. Fetch course attachments (uploads & external links)
  const attachmentsQuery = useQuery({
    queryKey: queryKeys.courses.attachments(year, scopeKey),
    enabled: isScopeEnabled,
    queryFn: async () => {
      const yearStart = `${year}-01-01`;
      const yearEnd = `${year}-12-31`;

      let query = supabase
        .from('mo_course_attachments')
        .select(
          'id, staff_id, course_date, attachment_type, source_type, file_name, mime_type, size_bytes, drive_file_id, drive_parent_id, external_url, sha256, created_at',
        )
        .gte('course_date', yearStart)
        .lte('course_date', yearEnd)
        .order('created_at', { ascending: false });

      if (restrictToStaffId != null) {
        query = query.eq('staff_id', restrictToStaffId);
      }

      const { data, error } = await query;
      if (error) throw error;

      return (data ?? []).map((row): CourseAttachmentRecord => ({
        id: row.id,
        staffId: row.staff_id,
        courseDate: row.course_date,
        attachmentType: normalizeAttachmentType(row.attachment_type),
        sourceType: normalizeAttachmentSource(row.source_type),
        fileName: row.file_name,
        mimeType: row.mime_type,
        sizeBytes: row.size_bytes,
        driveFileId: row.drive_file_id,
        driveParentId: row.drive_parent_id,
        externalUrl: row.external_url,
        sha256: row.sha256,
        createdAt: row.created_at,
      }));
    },
    staleTime: 1000 * 60,
  });

  // Upload file to Google Drive (COURSES ATTENDED BY STAFF / MO / <staff_code - roster_name>)
  const uploadAttachmentMutation = useMutation({
    mutationFn: async (input: UploadCourseAttachmentInput) => {
      if (!ALLOWED_ATTACHMENT_MIME_TYPES.has(input.file.type)) {
        throw new Error('Only PDF, JPG, PNG, and WebP files are supported.');
      }
      if (input.file.size === 0 || input.file.size > MAX_ATTACHMENT_BYTES) {
        throw new Error('File size must be between 1 byte and 10 MB.');
      }

      const fileBase64 = await fileToBase64(input.file);
      const { data, error } = await supabase.functions.invoke<{
        attachment: unknown;
        driveFileId: string;
      }>('manage-course-attachment', {
        body: {
          action: 'upload',
          staffId: input.staffId,
          courseDate: input.courseDate,
          attachmentType: input.attachmentType,
          fileName: input.file.name,
          mimeType: input.file.type,
          fileBase64,
          courseTitle: input.courseTitle,
        },
      });

      if (error) {
        throw new Error(await extractEdgeFunctionErrorMessage(error, 'Upload failed'));
      }
      return data;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.courses.attachments(year, scopeKey),
      });
    },
  });

  // Attach an existing Google Drive or HTTPS document link
  const linkAttachmentMutation = useMutation({
    mutationFn: async (input: LinkCourseAttachmentInput) => {
      const trimmedUrl = input.url.trim();
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(trimmedUrl);
      } catch {
        throw new Error('Please enter a valid URL starting with https://');
      }
      if (parsedUrl.protocol !== 'https:') {
        throw new Error('Attachment link must start with https://');
      }

      const driveFileId = extractGoogleDriveFileId(trimmedUrl);
      const fallbackLabel =
        input.attachmentType === 'letter'
          ? 'Invitation Letter (Drive Link)'
          : input.attachmentType === 'certificate'
            ? 'Course Certificate (Drive Link)'
            : 'Course Attachment (Link)';

      const displayName = (input.fileName?.trim() || fallbackLabel).slice(0, 255);

      const { error } = await supabase.from('mo_course_attachments').insert({
        staff_id: input.staffId,
        course_date: input.courseDate,
        attachment_type: input.attachmentType,
        source_type: 'link',
        file_name: displayName,
        drive_file_id: driveFileId,
        external_url: trimmedUrl,
      });

      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.courses.attachments(year, scopeKey),
      });
    },
  });

  // Delete an attachment (trashes Drive file if uploaded)
  const deleteAttachmentMutation = useMutation({
    mutationFn: async (attachment: Pick<CourseAttachmentRecord, 'id' | 'sourceType'>) => {
      if (attachment.sourceType === 'upload') {
        const { error } = await supabase.functions.invoke('manage-course-attachment', {
          body: { action: 'delete', attachmentId: attachment.id },
        });
        if (error) {
          throw new Error(await extractEdgeFunctionErrorMessage(error, 'Failed to delete file'));
        }
        return;
      }

      const { error } = await supabase
        .from('mo_course_attachments')
        .delete()
        .eq('id', attachment.id);
      if (error) throw error;
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.courses.attachments(year, scopeKey),
      });
    },
  });

  const latestPublicationByPeriod = useMemo(() => {
    const map = new Map<number, string>();
    const bestVer = new Map<number, number>();
    for (const pub of periodsAndPublicationsQuery.data?.publications ?? []) {
      const currentBest = bestVer.get(pub.period_id) ?? -1;
      if (pub.publication_version > currentBest) {
        bestVer.set(pub.period_id, pub.publication_version);
        map.set(pub.period_id, pub.id);
      }
    }
    return map;
  }, [periodsAndPublicationsQuery.data]);

  const availableYears = useMemo(() => {
    const set = new Set<string>(['2025', '2026', '2027', String(new Date().getFullYear())]);
    for (const p of periodsAndPublicationsQuery.data?.periods ?? []) {
      if (p.period_start && p.period_start.length >= 4) {
        set.add(p.period_start.slice(0, 4));
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [periodsAndPublicationsQuery.data]);

  const { staffMap, activeMoStaffList } = useMemo(() => {
    const fullMap = new Map<number, CourseStaffIdentity>();
    const moList: CourseStaffIdentity[] = [];

    for (const row of staffQuery.data ?? []) {
      const identity: CourseStaffIdentity = {
        id: row.id,
        name: row.display_name || row.roster_name,
        rosterName: row.roster_name || row.display_name,
        staffCode: row.staff_code,
        active: row.active,
      };
      fullMap.set(row.id, identity);

      const isNonMo =
        /^(EP|PTPO)-/i.test(row.staff_code ?? '') ||
        /\bADMIN-PTPO\b/i.test(row.staff_group ?? '') ||
        (row.staff_group ?? '').toLowerCase().startsWith('ep |');

      if (row.active && !isNonMo) {
        moList.push(identity);
      }
    }

    return { staffMap: fullMap, activeMoStaffList: moList };
  }, [staffQuery.data]);

  const effectiveCourseDays = useMemo(() => {
    return extractEffectiveCourseDays({
      plannedRows: rosterCourseDaysQuery.data?.plannedRows ?? [],
      latestPublicationByPeriod,
      activeAmendmentLines: rosterCourseDaysQuery.data?.activeAmendmentLines ?? [],
      staffMap,
      year,
      restrictToStaffId,
    });
  }, [rosterCourseDaysQuery.data, latestPublicationByPeriod, staffMap, year, restrictToStaffId]);

  const metadataMap = useMemo(() => {
    const map = new Map<string, CourseMetadataRecord>();
    for (const rec of courseMetadataQuery.data ?? []) {
      map.set(`${rec.staffId}_${rec.courseDate}`, rec);
    }
    return map;
  }, [courseMetadataQuery.data]);

  const isLoading =
    periodsAndPublicationsQuery.isLoading ||
    staffQuery.isLoading ||
    (isScopeEnabled &&
      (rosterCourseDaysQuery.isLoading ||
        courseMetadataQuery.isLoading ||
        attachmentsQuery.isLoading));

  const queryError =
    periodsAndPublicationsQuery.error ||
    staffQuery.error ||
    rosterCourseDaysQuery.error ||
    courseMetadataQuery.error ||
    attachmentsQuery.error ||
    null;

  return {
    isLoading,
    error: queryError,
    availableYears,
    activeMoStaffList,
    effectiveCourseDays,
    metadataMap,
    attachments: attachmentsQuery.data ?? [],
    saveSessionDetailsMutation,
    batchSaveDetailsMutation,
    uploadAttachmentMutation,
    linkAttachmentMutation,
    deleteAttachmentMutation,
  };
}
