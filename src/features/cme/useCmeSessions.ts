import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo } from 'react';
import { queryKeys } from '@/platform/query';
import { type Database, supabase } from '@/platform/supabase';
import { extractDriveFileId } from './cmeEngine';
import type {
  CmeSessionRecord,
  CmeSessionStatus,
  CmeSlideSource,
  CmeStaffOption,
  CmeSyncResult,
  DriveSlideFileItem,
} from './types';

function normalizeStatus(val: string | null | undefined): CmeSessionStatus {
  if (val === 'scheduled' || val === 'completed' || val === 'postponed' || val === 'cancelled') {
    return val;
  }
  return 'scheduled';
}

function normalizeSlideSource(val: string | null | undefined): CmeSlideSource | null {
  if (val === 'upload' || val === 'link') return val;
  return null;
}

async function extractEdgeError(err: unknown, fallback: string): Promise<string> {
  let msg = err instanceof Error ? err.message : fallback;
  try {
    const ctx = (err as { context?: Response }).context;
    if (ctx && typeof ctx.json === 'function') {
      const parsed = (await ctx.json()) as { error?: string };
      if (parsed?.error) msg = parsed.error;
    }
  } catch {
    // Ignore parse error
  }
  return msg;
}

export async function fetchDriveSlideFiles(): Promise<DriveSlideFileItem[]> {
  const { data, error } = await supabase.functions.invoke<{ files: DriveSlideFileItem[] }>(
    'manage-cme',
    { body: { action: 'list_drive_slides' } },
  );
  if (error) {
    throw new Error(await extractEdgeError(error, 'Failed to list PRESENTATION SLIDES folder'));
  }
  return data?.files ?? [];
}

export async function fetchCmeSlidePreviewBlob(sessionId: number): Promise<Blob> {
  const { data, error } = await supabase.functions.invoke<Blob>('manage-cme', {
    body: { action: 'preview_slide', sessionId },
  });
  if (error) {
    throw new Error(await extractEdgeError(error, 'Failed to load CME slide preview'));
  }
  if (data instanceof Blob) {
    return data;
  }
  throw new Error('Slide preview returned an unexpected response.');
}

export function useCmeSessions(year: string) {
  const queryClient = useQueryClient();

  const sessionsQuery = useQuery({
    queryKey: queryKeys.cme.sessions(year),
    queryFn: async () => {
      const yearNum = Number(year);
      const yearStart = `${year}-01-01`;
      const yearEnd = `${year}-12-31`;

      const { data, error } = await supabase
        .from('cme_sessions')
        .select('*')
        .or(
          `schedule_year.eq.${yearNum},and(real_date.gte.${yearStart},real_date.lte.${yearEnd}),and(schedule_year.lt.${yearNum},real_date.is.null,status.in.(scheduled,postponed))`,
        )
        .order('schedule_year', { ascending: true })
        .order('proposed_month', { ascending: true, nullsFirst: false })
        .order('presentation_date', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true });

      if (error) throw error;

      return (data ?? []).map((r): CmeSessionRecord => ({
        id: r.id,
        scheduleYear: r.schedule_year,
        presentationDate: r.presentation_date,
        proposedMonth: r.proposed_month,
        realDate: r.real_date,
        staffId: r.staff_id,
        presenterName: r.presenter_name,
        cmeTitle: r.cme_title ?? '',
        notes: r.notes ?? '',
        status: normalizeStatus(r.status),
        slideSource: normalizeSlideSource(r.slide_source),
        slideFileName: r.slide_file_name,
        slideMimeType: r.slide_mime_type,
        slideSizeBytes: r.slide_size_bytes,
        slideDriveFileId: r.slide_drive_file_id,
        slideDriveParentId: r.slide_drive_parent_id,
        slideUrl: r.slide_url,
        slideSha256: r.slide_sha256,
        slideUploadedAt: r.slide_uploaded_at,
        sourceSystem: r.source_system === 'google_sheet' ? 'google_sheet' : 'app',
        updatedAt: r.updated_at,
      }));
    },
    staleTime: 1000 * 60,
  });

  const yearsQuery = useQuery({
    queryKey: [...queryKeys.cme.all, 'years'] as const,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('cme_sessions')
        .select('schedule_year, presentation_date, real_date');
      if (error) return [];
      return data ?? [];
    },
    staleTime: 1000 * 60 * 5,
  });

  const staffQuery = useQuery({
    queryKey: [...queryKeys.cme.all, 'staff-options'] as const,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('staff_directory')
        .select('id, staff_code, roster_name, display_name, active')
        .eq('active', true)
        .order('id', { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 1000 * 60 * 5,
  });

  const invalidateCme = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.cme.all });
  };

  const createSessionMutation = useMutation({
    mutationFn: async (input: {
      scheduleYear: number;
      presentationDate: string | null;
      proposedMonth: number | null;
      realDate: string | null;
      staffId: number | null;
      presenterName: string;
      cmeTitle: string;
      notes: string;
      status: CmeSessionStatus;
    }) => {
      const { error } = await supabase.from('cme_sessions').insert({
        schedule_year: input.scheduleYear,
        presentation_date: input.presentationDate,
        proposed_month: input.proposedMonth,
        real_date: input.realDate,
        staff_id: input.staffId,
        presenter_name: input.presenterName.trim(),
        cme_title: input.cmeTitle.trim(),
        notes: input.notes.trim(),
        status: input.realDate ? 'completed' : input.status,
        source_system: 'app',
      });
      if (error) throw error;
    },
    onSuccess: invalidateCme,
  });

  const updateSessionMutation = useMutation({
    mutationFn: async (input: {
      id: number;
      scheduleYear?: number;
      presentationDate?: string | null;
      proposedMonth?: number | null;
      realDate?: string | null;
      staffId?: number | null;
      presenterName?: string;
      cmeTitle?: string;
      notes?: string;
      status?: CmeSessionStatus;
    }) => {
      const payload: Database['public']['Tables']['cme_sessions']['Update'] = {};
      if (input.scheduleYear !== undefined) payload.schedule_year = input.scheduleYear;
      if (input.presentationDate !== undefined) payload.presentation_date = input.presentationDate;
      if (input.proposedMonth !== undefined) payload.proposed_month = input.proposedMonth;
      if (input.realDate !== undefined) payload.real_date = input.realDate;
      if (input.staffId !== undefined) payload.staff_id = input.staffId;
      if (input.presenterName !== undefined) payload.presenter_name = input.presenterName.trim();
      if (input.cmeTitle !== undefined) payload.cme_title = input.cmeTitle.trim();
      if (input.notes !== undefined) payload.notes = input.notes.trim();
      if (input.status !== undefined) payload.status = input.status;

      const { error } = await supabase.from('cme_sessions').update(payload).eq('id', input.id);
      if (error) throw error;
    },
    onSuccess: invalidateCme,
  });

  const deleteSessionMutation = useMutation({
    mutationFn: async (id: number) => {
      const { error } = await supabase.from('cme_sessions').delete().eq('id', id);
      if (error) throw error;
    },
    onSuccess: invalidateCme,
  });

  const syncFromSheetMutation = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.functions.invoke<CmeSyncResult>('manage-cme', {
        body: { action: 'sync_sheet' },
      });
      if (error) {
        throw new Error(await extractEdgeError(error, 'Failed to sync from CME Google Sheet'));
      }
      return data;
    },
    onSuccess: invalidateCme,
  });

  const uploadSlideMutation = useMutation({
    mutationFn: async (input: { sessionId: number; file: File }) => {
      const formData = new FormData();
      formData.append('action', 'upload_slide');
      formData.append('sessionId', String(input.sessionId));
      formData.append('file', input.file);

      const { data, error } = await supabase.functions.invoke<{ session: unknown }>('manage-cme', {
        body: formData,
      });
      if (error) {
        throw new Error(await extractEdgeError(error, 'Slide upload failed'));
      }
      return data;
    },
    onSuccess: invalidateCme,
  });

  const linkSlideMutation = useMutation({
    mutationFn: async (input: {
      sessionId: number;
      url: string;
      fileName?: string;
      driveFileId?: string | null;
      mimeType?: string | null;
      sizeBytes?: number | null;
    }) => {
      const trimmedUrl = input.url.trim();
      const parsed = new URL(trimmedUrl);
      if (parsed.protocol !== 'https:') {
        throw new Error('Slide link must start with https://');
      }
      const resolvedDriveId = input.driveFileId ?? extractDriveFileId(trimmedUrl);

      const { error } = await supabase
        .from('cme_sessions')
        .update({
          slide_source: 'link',
          slide_file_name: (input.fileName?.trim() || 'CME Presentation Slides').slice(0, 255),
          slide_mime_type: input.mimeType ?? null,
          slide_size_bytes: input.sizeBytes ?? null,
          slide_drive_file_id: resolvedDriveId,
          slide_drive_parent_id: null,
          slide_url: trimmedUrl,
          slide_sha256: null,
          slide_uploaded_at: new Date().toISOString(),
        })
        .eq('id', input.sessionId);

      if (error) throw error;
    },
    onSuccess: invalidateCme,
  });

  const removeSlideMutation = useMutation({
    mutationFn: async (sessionId: number) => {
      const { data, error } = await supabase.functions.invoke('manage-cme', {
        body: { action: 'remove_slide', sessionId },
      });
      if (error) {
        throw new Error(await extractEdgeError(error, 'Failed to remove slide'));
      }
      return data;
    },
    onSuccess: invalidateCme,
  });

  const availableYears = useMemo(() => {
    const currentYear = new Date().getFullYear();
    const set = new Set<string>([
      '2025',
      '2026',
      '2027',
      String(currentYear),
      String(currentYear + 1),
    ]);
    for (const row of yearsQuery.data ?? []) {
      if (row.schedule_year) {
        set.add(String(row.schedule_year));
      }
      if (row.presentation_date && row.presentation_date.length >= 4) {
        set.add(row.presentation_date.slice(0, 4));
      }
      if (row.real_date && row.real_date.length >= 4) {
        set.add(row.real_date.slice(0, 4));
      }
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [yearsQuery.data]);

  const staffOptions = useMemo((): CmeStaffOption[] => {
    return (staffQuery.data ?? []).map((s) => ({
      id: s.id,
      name: s.display_name || s.roster_name,
      rosterName: s.roster_name || s.display_name,
      staffCode: s.staff_code,
    }));
  }, [staffQuery.data]);

  return {
    isLoading: sessionsQuery.isLoading || staffQuery.isLoading,
    error: sessionsQuery.error || staffQuery.error || null,
    sessions: sessionsQuery.data ?? [],
    availableYears,
    staffOptions,
    createSessionMutation,
    updateSessionMutation,
    deleteSessionMutation,
    syncFromSheetMutation,
    uploadSlideMutation,
    linkSlideMutation,
    removeSlideMutation,
  };
}
