import {
  ArrowUpDown,
  BookOpen,
  Calendar,
  Check,
  Download,
  FolderOpen,
  GraduationCap,
  Info,
  Loader2,
  Paperclip,
  Plus,
  RotateCcw,
  Save,
  Search,
  Split,
  User,
  Users,
  X,
} from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { isAdminPtpoUser, isEpUser, useAuthBoundary } from '@/platform/auth';
import { SkeletonCardList, useToast } from '@/shared/ui';
import { CourseAttachmentPreviewModal, CourseAttachmentsModal } from './CourseAttachmentModals';
import {
  buildCourseCsv,
  buildMoCourseSummaries,
  COURSES_SHARED_DRIVE_FOLDER_URL,
  getAttachmentTypeMeta,
  getSessionAttachments,
  groupCourseSessions,
} from './courseEngine';
import type {
  CourseAttachmentRecord,
  CourseAttendanceRole,
  CourseScope,
  CourseSessionRow,
} from './types';
import { useCourseRecords } from './useCourseRecords';

interface DraftEdit {
  courseTitle: string;
  comments: string;
  attendanceRole: CourseAttendanceRole | null;
  courseScope: CourseScope | null;
}

function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const parts = iso.split('-').map(Number);
  const year = parts[0];
  const month = parts[1];
  const day = parts[2];
  if (!year || !month || !day) return null;
  return { year, month, day };
}

function toLocalDate(iso: string): Date | null {
  const parts = parseIsoParts(iso);
  if (!parts) return null;
  return new Date(parts.year, parts.month - 1, parts.day);
}

function formatSessionDateRange(startIso: string, endIso: string): string {
  const startDate = toLocalDate(startIso);
  const endDate = toLocalDate(endIso);
  if (!startDate || !endDate) return startIso;

  if (startIso === endIso) {
    return startDate.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  const sameMonth =
    startDate.getFullYear() === endDate.getFullYear() &&
    startDate.getMonth() === endDate.getMonth();

  if (sameMonth) {
    const monthYear = endDate.toLocaleDateString('en-GB', {
      month: 'short',
      year: 'numeric',
    });
    return `${startDate.getDate()}–${endDate.getDate()} ${monthYear}`;
  }

  const startLabel = startDate.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
  });
  const endLabel = endDate.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${startLabel} – ${endLabel}`;
}

function formatSessionWeekdayRange(startIso: string, endIso: string): string {
  const startDate = toLocalDate(startIso);
  const endDate = toLocalDate(endIso);
  if (!startDate || !endDate) return '';

  const startDow = startDate.toLocaleDateString('en-US', { weekday: 'short' });
  if (startIso === endIso) return startDow;
  const endDow = endDate.toLocaleDateString('en-US', { weekday: 'short' });
  return `${startDow} – ${endDow}`;
}

function formatMonthGroupHeader(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return yyyyMm;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  });
}

function triggerCsvDownload(csvContent: string, filename: string) {
  const blob = new Blob([`\uFEFF${csvContent}`], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function getInitials(name: string): string {
  const cleaned = name
    .replace(/\bdr\.?\b/gi, '')
    .replace(/\b(bin|binti|bt|a\/l|a\/p)\b/gi, '')
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'MO';
  if (parts.length === 1) return (parts[0] ?? 'MO').slice(0, 2).toUpperCase();
  return `${(parts[0]?.[0] ?? '').toUpperCase()}${(parts[1]?.[0] ?? '').toUpperCase()}`;
}

function getRowAccentClass(dirty: boolean, isLogged: boolean): string {
  if (dirty) return 'border-l-[3px] border-l-[#0F766E]';
  if (isLogged) return 'border-l-[3px] border-l-[#059669]';
  return 'border-l-[3px] border-l-[#D97706]';
}

function renderMonthDivider(label: string, sessionCount: number, totalDays: number) {
  return (
    <div className="flex items-center justify-center gap-3">
      <span className="h-px flex-1 bg-[#E2DDD5]" />
      <span className="inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-white px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.08em] text-[#0F766E] shadow-2xs">
        <Calendar className="h-3.5 w-3.5" />
        <span>{label}</span>
        <span className="font-bold opacity-75 tabular-nums">
          · {sessionCount} {sessionCount === 1 ? 'entry' : 'entries'} · {totalDays}d
        </span>
      </span>
      <span className="h-px flex-1 bg-[#E2DDD5]" />
    </div>
  );
}

export function CourseRecordsSection() {
  const { user } = useAuthBoundary();
  const showToast = useToast();

  const isOwner = user?.role === 'owner';
  const isPtpoAdmin = isAdminPtpoUser(user);
  const isEp = isEpUser(user);
  const canViewDepartment = isOwner || isPtpoAdmin || isEp;
  const canEditAll = isOwner || isPtpoAdmin;
  const isReadOnlyViewer = isEp && !isOwner && !isPtpoAdmin;
  const myStaffId = user?.staffId ?? null;

  const [activeYear, setActiveYear] = useState<string>(() => String(new Date().getFullYear()));
  const [activeView, setActiveView] = useState<'department' | 'personal'>(() =>
    canViewDepartment ? 'department' : 'personal',
  );
  const effectiveView: 'department' | 'personal' =
    isPtpoAdmin || isEp ? 'department' : canViewDepartment ? activeView : 'personal';

  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'logged' | 'pending'>('all');
  const [selectedStaffFilter, setSelectedStaffFilter] = useState<number | 'all'>('all');
  const [splitRunKeys, setSplitRunKeys] = useState<Set<string>>(() => new Set());
  const [draftEdits, setDraftEdits] = useState<Record<string, DraftEdit>>({});
  const [savingRowIds, setSavingRowIds] = useState<Record<string, boolean>>({});
  const [activeAttachmentsSession, setActiveAttachmentsSession] = useState<CourseSessionRow | null>(
    null,
  );
  const [previewAttachment, setPreviewAttachment] = useState<CourseAttachmentRecord | null>(null);

  const {
    isLoading,
    error,
    availableYears,
    activeMoStaffList,
    effectiveCourseDays,
    metadataMap,
    attachments,
    saveSessionDetailsMutation,
    batchSaveDetailsMutation,
    uploadAttachmentMutation,
    linkAttachmentMutation,
    deleteAttachmentMutation,
  } = useCourseRecords(activeYear, {
    canViewDepartment,
    userStaffId: myStaffId,
  });

  // Scope course days according to active view (Owner in personal mode sees only own courses)
  const scopedCourseDays = useMemo(() => {
    if (effectiveView === 'personal') {
      if (!myStaffId) return [];
      return effectiveCourseDays.filter((d) => d.staffId === myStaffId);
    }
    return effectiveCourseDays;
  }, [effectiveCourseDays, effectiveView, myStaffId]);

  const allSessions = useMemo(
    () => groupCourseSessions(scopedCourseDays, metadataMap, splitRunKeys),
    [scopedCourseDays, metadataMap, splitRunKeys],
  );

  // Per-MO summaries for Department view
  const moSummaries = useMemo(() => {
    if (effectiveView !== 'department') return [];
    return buildMoCourseSummaries(allSessions, activeMoStaffList);
  }, [allSessions, activeMoStaffList, effectiveView]);

  const mosWithCoursesCount = useMemo(
    () => moSummaries.filter((m) => m.totalDays > 0).length,
    [moSummaries],
  );

  // Overview KPIs
  const kpiStats = useMemo(() => {
    const totalSessions = allSessions.length;
    const totalDays = allSessions.reduce((acc, s) => acc + s.dayCount, 0);
    const loggedCount = allSessions.filter((s) => s.courseTitle.trim().length > 0).length;
    const pendingCount = totalSessions - loggedCount;
    const completionPct = totalSessions > 0 ? Math.round((loggedCount / totalSessions) * 100) : 0;
    return { totalSessions, totalDays, loggedCount, pendingCount, completionPct };
  }, [allSessions]);

  // Filtered & sorted sessions
  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const filtered = allSessions.filter((session) => {
      if (
        effectiveView === 'department' &&
        selectedStaffFilter !== 'all' &&
        session.staffId !== selectedStaffFilter
      ) {
        return false;
      }

      const isLogged = session.courseTitle.trim().length > 0;
      if (statusFilter === 'logged' && !isLogged) return false;
      if (statusFilter === 'pending' && isLogged) return false;

      if (q) {
        const monthHeader = formatMonthGroupHeader(session.startDate.slice(0, 7)).toLowerCase();
        const roleSearch =
          session.attendanceRole === 'ajk'
            ? 'ajk'
            : session.attendanceRole === 'participant'
              ? 'participant'
              : '';
        const scopeSearch =
          session.courseScope === 'internal'
            ? 'internal'
            : session.courseScope === 'external'
              ? 'external'
              : '';
        const haystack = [
          session.rosterName,
          session.staffName,
          session.staffCode ?? '',
          session.courseTitle,
          session.comments,
          roleSearch,
          scopeSearch,
          session.startDate,
          monthHeader,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    if (sortOrder === 'desc') {
      return [...filtered].sort(
        (a, b) =>
          b.startDate.localeCompare(a.startDate) ||
          a.rosterName.localeCompare(b.rosterName) ||
          a.staffId - b.staffId,
      );
    }

    return filtered;
  }, [allSessions, effectiveView, selectedStaffFilter, statusFilter, searchQuery, sortOrder]);

  // Group filtered sessions by YYYY-MM for visual month headers
  const groupedByMonth = useMemo(() => {
    const groups: Array<{ monthKey: string; label: string; rows: CourseSessionRow[] }> = [];
    const indexMap = new Map<string, number>();

    for (const row of filteredSessions) {
      const monthKey = row.startDate.slice(0, 7);
      const existingIdx = indexMap.get(monthKey);
      if (existingIdx !== undefined) {
        groups[existingIdx]?.rows.push(row);
      } else {
        indexMap.set(monthKey, groups.length);
        groups.push({
          monthKey,
          label: formatMonthGroupHeader(monthKey),
          rows: [row],
        });
      }
    }

    return groups;
  }, [filteredSessions]);

  // Determine dirty rows
  const dirtyRows = useMemo(() => {
    const result: Array<{ session: CourseSessionRow; edit: DraftEdit }> = [];
    for (const session of allSessions) {
      const edit = draftEdits[session.id];
      if (!edit) continue;
      if (
        edit.courseTitle.trim() !== session.courseTitle.trim() ||
        edit.comments.trim() !== session.comments.trim() ||
        edit.attendanceRole !== session.attendanceRole ||
        edit.courseScope !== session.courseScope
      ) {
        result.push({ session, edit });
      }
    }
    return result;
  }, [allSessions, draftEdits]);

  const canEditSession = (session: CourseSessionRow): boolean => {
    if (isReadOnlyViewer) return false;
    if (canEditAll) return true;
    return myStaffId != null && session.staffId === myStaffId;
  };

  const getDraftValues = (session: CourseSessionRow): DraftEdit => {
    return (
      draftEdits[session.id] ?? {
        courseTitle: session.courseTitle,
        comments: session.comments,
        attendanceRole: session.attendanceRole,
        courseScope: session.courseScope,
      }
    );
  };

  const isRowDirty = (session: CourseSessionRow): boolean => {
    const edit = draftEdits[session.id];
    if (!edit) return false;
    return (
      edit.courseTitle.trim() !== session.courseTitle.trim() ||
      edit.comments.trim() !== session.comments.trim() ||
      edit.attendanceRole !== session.attendanceRole ||
      edit.courseScope !== session.courseScope
    );
  };

  const handleFieldChange = <K extends keyof DraftEdit>(
    session: CourseSessionRow,
    field: K,
    value: DraftEdit[K],
  ) => {
    setDraftEdits((prev) => {
      const current = prev[session.id] ?? {
        courseTitle: session.courseTitle,
        comments: session.comments,
        attendanceRole: session.attendanceRole,
        courseScope: session.courseScope,
      };
      return {
        ...prev,
        [session.id]: {
          ...current,
          [field]: value,
        },
      };
    });
  };

  const handleResetRow = (sessionId: string) => {
    setDraftEdits((prev) => {
      const { [sessionId]: _removed, ...rest } = prev;
      return rest;
    });
  };

  const handleSaveRow = async (session: CourseSessionRow) => {
    if (!canEditSession(session)) return;
    const values = getDraftValues(session);
    setSavingRowIds((prev) => ({ ...prev, [session.id]: true }));
    try {
      await saveSessionDetailsMutation.mutateAsync({
        staffId: session.staffId,
        dates: session.dates,
        courseTitle: values.courseTitle,
        comments: values.comments,
        attendanceRole: values.attendanceRole,
        courseScope: values.courseScope,
      });
      handleResetRow(session.id);
      showToast('Course details saved ✓');
    } catch (err) {
      showToast(
        `Failed to save course details: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setSavingRowIds((prev) => {
        const { [session.id]: _removed, ...rest } = prev;
        return rest;
      });
    }
  };

  const handleSaveAllDirty = async () => {
    if (dirtyRows.length === 0) return;
    const editableDirty = dirtyRows.filter(({ session }) => canEditSession(session));
    if (editableDirty.length === 0) return;

    try {
      await batchSaveDetailsMutation.mutateAsync(
        editableDirty.map(({ session, edit }) => ({
          staffId: session.staffId,
          dates: session.dates,
          courseTitle: edit.courseTitle,
          comments: edit.comments,
          attendanceRole: edit.attendanceRole,
          courseScope: edit.courseScope,
        })),
      );
      const savedIds = new Set(editableDirty.map(({ session }) => session.id));
      setDraftEdits((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([key]) => !savedIds.has(key))),
      );
      showToast(
        `Saved ${editableDirty.length} course ${editableDirty.length === 1 ? 'entry' : 'entries'} ✓`,
      );
    } catch (err) {
      showToast(
        `Failed to save course entries: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleToggleSplitRun = (runKey: string) => {
    setSplitRunKeys((prev) => {
      const next = new Set(prev);
      if (next.has(runKey)) {
        next.delete(runKey);
      } else {
        next.add(runKey);
      }
      return next;
    });
  };

  const handleExportCsv = () => {
    if (filteredSessions.length === 0) return;
    const includeStaff = effectiveView === 'department';
    const csv = buildCourseCsv(filteredSessions, includeStaff);
    const scopeSuffix = includeStaff
      ? selectedStaffFilter === 'all'
        ? 'department'
        : `staff-${selectedStaffFilter}`
      : 'personal';
    triggerCsvDownload(csv, `ed-courses-${activeYear}-${scopeSuffix}.csv`);
    showToast('Course log CSV downloaded ✓');
  };

  const hasActiveFilters =
    statusFilter !== 'all' || selectedStaffFilter !== 'all' || searchQuery.trim() !== '';

  const handleClearFilters = () => {
    setSearchQuery('');
    setStatusFilter('all');
    setSelectedStaffFilter('all');
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <div
              key={idx}
              className="h-20 rounded-[20px] border border-[#E7E5E4] bg-white p-3.5 animate-pulse"
            >
              <div className="h-3 w-20 rounded-full bg-[#EFECE6]" />
              <div className="mt-3 h-6 w-12 rounded-lg bg-[#EFECE6]" />
            </div>
          ))}
        </div>
        <SkeletonCardList count={4} srLabel="Loading course attendance records..." />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-[24px] border border-rose-200 bg-rose-50/70 p-6 text-center space-y-2">
        <div className="text-sm font-extrabold text-rose-800">
          Unable to load course attendance records
        </div>
        <p className="text-xs font-medium text-rose-700">
          {error instanceof Error ? error.message : 'An unexpected error occurred.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-3.5 sm:space-y-4 min-w-0">
      {/* 2-Row Responsive Toolbar */}
      <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-3 sm:px-4 sm:py-3 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-2.5">
        {/* Row 1: Primary Scope & Year Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {isOwner && (
              <div className="inline-flex items-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] p-0.5">
                <button
                  type="button"
                  onClick={() => {
                    setActiveView('department');
                    setSelectedStaffFilter('all');
                  }}
                  className={`min-h-[32px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                    effectiveView === 'department'
                      ? 'bg-[#0F766E] text-white shadow-2xs'
                      : 'text-[#57534E] hover:text-[#18181B]'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>Department</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView('personal')}
                  className={`min-h-[32px] inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-extrabold transition cursor-pointer ${
                    effectiveView === 'personal'
                      ? 'bg-[#0F766E] text-white shadow-2xs'
                      : 'text-[#57534E] hover:text-[#18181B]'
                  }`}
                >
                  <User className="w-3.5 h-3.5" />
                  <span>Personal</span>
                </button>
              </div>
            )}

            <select
              aria-label="Select course year"
              value={activeYear}
              onChange={(e) => {
                setActiveYear(e.target.value);
                setDraftEdits({});
                setSplitRunKeys(new Set());
              }}
              className="min-h-[36px] rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1.5 text-xs font-extrabold text-[#18181B] outline-none focus:border-[#0F766E] cursor-pointer"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
          </div>

          {isReadOnlyViewer && (
            <span className="inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-1 text-[10.5px] font-bold text-[#78716C]">
              View Only
            </span>
          )}
        </div>

        {/* Row 2: Secondary Utility Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFECE6]">
          <div className="flex flex-wrap items-center gap-1.5">
            {effectiveView === 'department' && (
              <a
                href={COURSES_SHARED_DRIVE_FOLDER_URL}
                target="_blank"
                rel="noreferrer"
                className="min-h-[32px] inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#18181B] hover:bg-[#EFECE6] transition"
              >
                <FolderOpen className="w-3.5 h-3.5 text-[#0F766E]" />
                <span className="sm:hidden">Drive</span>
                <span className="hidden sm:inline">Drive Folder</span>
              </a>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="min-h-[32px] inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#57534E] hover:text-[#18181B] hover:bg-[#EFECE6] transition cursor-pointer"
              title="Toggle chronological sort order"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[#0F766E]" />
              <span>{sortOrder === 'asc' ? 'Jan → Dec' : 'Latest First'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredSessions.length === 0}
              className="min-h-[32px] inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-3 py-1 text-[11px] font-extrabold text-white shadow-xs hover:bg-[#115E59] transition cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="sm:hidden">CSV</span>
              <span className="hidden sm:inline">Export CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* KPI Overview Row */}
      <div
        className={`grid gap-2.5 sm:gap-3 ${
          effectiveView === 'department' ? 'grid-cols-2 lg:grid-cols-4' : 'grid-cols-3'
        }`}
      >
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#EA580C] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5 transition cursor-pointer ${
            statusFilter === 'all' ? 'border-[#EA580C]/50' : 'border-[#E7E5E4]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              {effectiveView === 'department' ? 'Course Days' : 'Courses'}
            </p>
            <span className="shrink-0 rounded-full border border-[#FDBA74] bg-[#FFEDD5] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#9A3412] tabular-nums">
              {effectiveView === 'department' ? `${kpiStats.totalDays}d` : kpiStats.totalSessions}
            </span>
          </div>
          <p className="text-[10.5px] font-semibold text-[#78716C] tabular-nums truncate">
            {kpiStats.totalSessions} {kpiStats.totalSessions === 1 ? 'session' : 'sessions'}
          </p>
        </button>

        {effectiveView === 'department' && (
          <div className="rounded-[20px] border border-[#E7E5E4] border-t-[3px] border-t-[#0F766E] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
                MOs Attended
              </p>
              <span className="shrink-0 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#0F766E] tabular-nums">
                {mosWithCoursesCount}
              </span>
            </div>
            <p className="text-[10.5px] font-semibold text-[#78716C] tabular-nums truncate">
              of {activeMoStaffList.length} active MOs
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'logged' ? 'all' : 'logged'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#047857] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5 transition cursor-pointer ${
            statusFilter === 'logged'
              ? 'border-[#047857] ring-2 ring-[#A7F3D0]'
              : 'border-[#E7E5E4] hover:border-[#047857]/60'
          }`}
          title="Click to filter logged courses"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Details Logged
            </p>
            <span className="shrink-0 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#065F46] tabular-nums">
              {kpiStats.loggedCount}
            </span>
          </div>
          <div className="space-y-1">
            <p className="text-[10.5px] font-semibold text-[#78716C] tabular-nums truncate">
              {statusFilter === 'logged'
                ? 'Filter active'
                : `${kpiStats.completionPct}% · Tap to filter`}
            </p>
            <div className="h-1 w-full rounded-full bg-[#EFECE6] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#059669] transition-all"
                style={{ width: `${kpiStats.completionPct}%` }}
              />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter((prev) => (prev === 'pending' ? 'all' : 'pending'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#D97706] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5 transition cursor-pointer ${
            statusFilter === 'pending'
              ? 'border-[#D97706] ring-2 ring-[#FDE68A]'
              : 'border-[#E7E5E4] hover:border-[#D97706]/60'
          }`}
          title="Click to filter courses needing details"
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Needs Details
            </p>
            <span className="shrink-0 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#92400E] tabular-nums">
              {kpiStats.pendingCount}
            </span>
          </div>
          <p className="text-[10.5px] font-semibold text-[#78716C] truncate">
            {statusFilter === 'pending' ? 'Filter active' : 'Tap to filter'}
          </p>
        </button>
      </div>

      {/* Filter Bar & MO Summary Strip */}
      {allSessions.length > 0 && (
        <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-3 sm:p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-2.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#78716C]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  effectiveView === 'department'
                    ? 'Search MO, course title, venue, or month...'
                    : 'Search course title, comments, or month...'
                }
                className="w-full min-h-[38px] rounded-full border border-[#E7E5E4] bg-[#FAF8F5] pl-8.5 pr-8 py-1.5 text-xs font-medium text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:bg-white focus:border-[#0F766E]"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear search"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-0.5 text-[#78716C] hover:text-[#18181B] cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'logged', 'pending'] as const).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => setStatusFilter(status)}
                  className={`min-h-[34px] rounded-full px-3 py-1 text-[11px] font-extrabold capitalize transition cursor-pointer ${
                    statusFilter === status
                      ? 'bg-[#18181B] text-white'
                      : 'border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B]'
                  }`}
                >
                  {status}
                </button>
              ))}

              {effectiveView === 'department' && (
                <select
                  aria-label="Filter by Medical Officer"
                  value={selectedStaffFilter === 'all' ? 'all' : String(selectedStaffFilter)}
                  onChange={(e) =>
                    setSelectedStaffFilter(
                      e.target.value === 'all' ? 'all' : Number(e.target.value),
                    )
                  }
                  className="min-h-[34px] max-w-full rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#18181B] outline-none focus:border-[#0F766E] cursor-pointer"
                >
                  <option value="all">
                    All MOs ({moSummaries.filter((m) => m.totalDays > 0).length})
                  </option>
                  {moSummaries
                    .filter((m) => m.totalDays > 0)
                    .map((m) => (
                      <option key={m.staffId} value={m.staffId}>
                        {m.rosterName} ({m.totalDays}d)
                      </option>
                    ))}
                </select>
              )}
            </div>
          </div>

          {/* Interactive MO Attendance Pills (Department View) */}
          {effectiveView === 'department' && moSummaries.some((m) => m.totalDays > 0) && (
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
              <button
                type="button"
                onClick={() => setSelectedStaffFilter('all')}
                className={`shrink-0 min-h-[30px] rounded-full px-2.5 py-1 text-[10.5px] font-extrabold transition cursor-pointer ${
                  selectedStaffFilter === 'all'
                    ? 'bg-[#0F766E] text-white'
                    : 'border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:bg-[#EFECE6]'
                }`}
              >
                All ({kpiStats.totalDays}d)
              </button>
              {moSummaries
                .filter((m) => m.totalDays > 0)
                .map((mo) => {
                  const isSelected = selectedStaffFilter === mo.staffId;
                  return (
                    <button
                      key={mo.staffId}
                      type="button"
                      onClick={() =>
                        setSelectedStaffFilter((prev) => (prev === mo.staffId ? 'all' : mo.staffId))
                      }
                      className={`shrink-0 min-h-[30px] inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold transition cursor-pointer ${
                        isSelected
                          ? 'bg-[#0F766E] text-white shadow-2xs'
                          : 'border border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B] hover:border-[#0F766E]/50'
                      }`}
                    >
                      <span>{mo.rosterName}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.25 text-[9.5px] tabular-nums ${
                          isSelected ? 'bg-white/20 text-white' : 'bg-[#FFEDD5] text-[#9A3412]'
                        }`}
                      >
                        {mo.totalDays}d
                      </span>
                    </button>
                  );
                })}
            </div>
          )}

          {/* Results Summary & Quick Reset */}
          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#EFECE6] text-[11px]">
            <span className="font-bold text-[#57534E] tabular-nums">
              Showing {filteredSessions.length} of {allSessions.length}
              {!hasActiveFilters
                ? ` · ${kpiStats.loggedCount} logged, ${kpiStats.pendingCount} pending`
                : ''}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={handleClearFilters}
                className="inline-flex items-center gap-1 rounded-full bg-[#EFECE6] px-2.5 py-0.5 font-extrabold text-[#18181B] hover:bg-[#E7E5E4] cursor-pointer"
              >
                <X className="h-3 w-3" />
                <span>Clear filters</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unsaved Changes Batch Bar */}
      {dirtyRows.length > 0 && (
        <div className="sticky top-[104px] lg:top-3 z-20 flex flex-wrap items-center justify-between gap-2.5 rounded-[18px] border border-[#99F6E4] bg-[#F0FDFA] px-4 py-2.5 shadow-sm">
          <div className="flex items-center gap-2 text-xs font-extrabold text-[#0F766E]">
            <BookOpen className="h-4 w-4 shrink-0" />
            <span>
              {dirtyRows.length} unsaved {dirtyRows.length === 1 ? 'change' : 'changes'}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setDraftEdits({})}
              disabled={batchSaveDetailsMutation.isPending}
              className="inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-white px-3 py-1 text-[11px] font-extrabold text-[#57534E] hover:text-[#18181B] cursor-pointer"
            >
              <X className="h-3 w-3" />
              <span>Discard</span>
            </button>
            <button
              type="button"
              onClick={() => void handleSaveAllDirty()}
              disabled={batchSaveDetailsMutation.isPending}
              className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-3.5 py-1 text-[11px] font-extrabold text-white shadow-2xs hover:bg-[#115E59] cursor-pointer disabled:opacity-60"
            >
              {batchSaveDetailsMutation.isPending ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              <span>Save All</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content: Empty States or Month-Grouped Courses Table / Cards */}
      {allSessions.length === 0 ? (
        <div className="rounded-[24px] border border-[#E7E5E4] bg-white p-8 text-center space-y-2 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
          <GraduationCap className="mx-auto h-8 w-8 text-[#EA580C] opacity-80" />
          <div className="text-sm font-extrabold text-[#18181B]">
            No COURSE duties recorded in {activeYear}
          </div>
          <p className="mx-auto max-w-md text-xs font-medium text-[#78716C]">
            Course dates appear here automatically whenever a{' '}
            <span className="font-bold">COURSE</span> shift is assigned in a published or amended
            roster for {activeYear}.
          </p>
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="rounded-[24px] border border-[#E7E5E4] bg-white p-8 text-center space-y-2.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
          <Info className="mx-auto h-7 w-7 text-[#A8A29E]" />
          <div className="text-sm font-extrabold text-[#18181B]">
            No courses match your current filters
          </div>
          <button
            type="button"
            onClick={handleClearFilters}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-stone-800 cursor-pointer"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table View (lg+) */}
          <div className="hidden lg:block rounded-[24px] border border-[#E7E5E4] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.03)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#EFECE6] bg-[#FAF8F5] flex items-center justify-between gap-2">
              <h3 className="text-[11.5px] font-extrabold text-[#18181B] uppercase tracking-[0.05em] flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-[#EA580C]" />
                <span>
                  {effectiveView === 'department'
                    ? `Department MO Courses · ${activeYear}`
                    : `My Attended Courses · ${activeYear}`}
                </span>
              </h3>
              <span className="text-[11px] font-bold text-[#78716C] tabular-nums">
                Showing {filteredSessions.length} of {allSessions.length}{' '}
                {allSessions.length === 1 ? 'entry' : 'entries'}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAF8F5] border-b border-[#E7E5E4] text-[10px] font-extrabold uppercase tracking-wider text-[#78716C]">
                    <th className="py-2.5 px-4 w-[195px]">Date(s)</th>
                    {effectiveView === 'department' && (
                      <th className="py-2.5 px-3 w-[165px]">Medical Officer</th>
                    )}
                    <th className="py-2.5 px-3 min-w-[200px]">Course Title</th>
                    <th className="py-2.5 px-3 w-[180px]">Role &amp; Type</th>
                    <th className="py-2.5 px-3 min-w-[190px]">Comments (Venue / Organiser)</th>
                    <th className="py-2.5 px-3 w-[155px]">Files</th>
                    <th className="py-2.5 px-4 w-[135px] text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE6]">
                  {groupedByMonth.map((group, groupIdx) => (
                    <Fragment key={group.monthKey}>
                      <tr className={groupIdx > 0 ? 'border-t-[10px] border-t-[#F4F1EA]' : ''}>
                        <td
                          colSpan={effectiveView === 'department' ? 7 : 6}
                          className="bg-[#FAF8F5]/90 px-4 py-3 border-y border-[#E7E5E4]"
                        >
                          {renderMonthDivider(
                            group.label,
                            group.rows.length,
                            group.rows.reduce((sum, r) => sum + r.dayCount, 0),
                          )}
                        </td>
                      </tr>

                      {group.rows.map((session) => {
                        const editable = canEditSession(session);
                        const values = getDraftValues(session);
                        const dirty = isRowDirty(session);
                        const isSaving = Boolean(savingRowIds[session.id]);
                        const isLogged = session.courseTitle.trim().length > 0;
                        const accentClass = getRowAccentClass(dirty, isLogged);

                        return (
                          <tr
                            key={session.id}
                            className={`transition ${accentClass} ${
                              dirty ? 'bg-[#F0FDFA]/50' : 'hover:bg-[#FAF8F5]/60'
                            }`}
                          >
                            {/* Date(s) */}
                            <td className="py-2.5 px-4 align-top">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-extrabold text-[#18181B] tabular-nums">
                                  {formatSessionDateRange(session.startDate, session.endDate)}
                                </span>
                                <span className="rounded-md border border-[#FDBA74] bg-[#FFEDD5] px-1.5 py-0.5 text-[9.5px] font-extrabold text-[#9A3412] tabular-nums">
                                  {session.dayCount}d
                                </span>
                              </div>
                              <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[10px] font-semibold text-[#78716C]">
                                <span>
                                  {formatSessionWeekdayRange(session.startDate, session.endDate)}
                                </span>
                                {session.hasAmendedDay && (
                                  <span className="rounded bg-[#FEF3C7] px-1.5 py-0.25 text-[9px] font-extrabold text-[#92400E]">
                                    Amended
                                  </span>
                                )}
                              </div>
                              {session.rosterNotes.length > 0 && (
                                <p className="mt-1 text-[10px] font-medium text-[#78716C] italic">
                                  Roster note: {session.rosterNotes.join(' · ')}
                                </p>
                              )}
                              {editable && (session.canSplit || session.isSplitFromMultiDay) && (
                                <button
                                  type="button"
                                  onClick={() => handleToggleSplitRun(session.runKey)}
                                  className="mt-1 inline-flex items-center gap-1 text-[10px] font-extrabold text-[#0F766E] hover:underline cursor-pointer"
                                >
                                  <Split className="h-2.5 w-2.5" />
                                  <span>
                                    {session.canSplit ? 'Split days' : 'Group consecutive'}
                                  </span>
                                </button>
                              )}
                            </td>

                            {/* Medical Officer */}
                            {effectiveView === 'department' && (
                              <td className="py-2.5 px-3 align-top">
                                <div className="flex items-start gap-2">
                                  <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EFECE6] text-[10px] font-extrabold text-[#57534E]">
                                    {getInitials(session.rosterName)}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="text-xs font-extrabold text-[#18181B] leading-snug">
                                      {session.rosterName}
                                    </div>
                                    {session.staffCode && (
                                      <div className="text-[10px] font-semibold text-[#78716C]">
                                        {session.staffCode}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>
                            )}

                            {/* Course Title */}
                            <td className="py-2 px-3 align-top">
                              {editable ? (
                                <input
                                  type="text"
                                  maxLength={250}
                                  aria-label={`Course title for ${session.rosterName} on ${session.startDate}`}
                                  value={values.courseTitle}
                                  onChange={(e) =>
                                    handleFieldChange(session, 'courseTitle', e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' && dirty && !isSaving) {
                                      e.preventDefault();
                                      void handleSaveRow(session);
                                    } else if (e.key === 'Escape' && dirty) {
                                      handleResetRow(session.id);
                                    }
                                  }}
                                  placeholder="e.g. ATLS Provider Course, POCUS Workshop..."
                                  className={`w-full rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none transition ${
                                    values.courseTitle.trim()
                                      ? 'border border-transparent bg-transparent hover:border-[#E7E5E4] hover:bg-[#FAF8F5] focus:border-[#0F766E] focus:bg-white'
                                      : 'border border-dashed border-[#D6D3D1] bg-[#FAF8F5] focus:border-solid focus:border-[#0F766E] focus:bg-white'
                                  }`}
                                />
                              ) : (
                                <div className="text-xs font-semibold text-[#18181B] py-1">
                                  {session.courseTitle || (
                                    <span className="text-[#A8A29E] italic">Not specified</span>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* Role & Type Toggles */}
                            <td className="py-2 px-3 align-top">
                              {editable ? (
                                <div className="space-y-1.5">
                                  <div
                                    role="group"
                                    aria-label={`Attendance role for ${session.rosterName} on ${session.startDate}`}
                                    className="inline-flex rounded-full border border-[#E7E5E4] bg-[#FAF8F5] p-0.5"
                                  >
                                    <button
                                      type="button"
                                      aria-pressed={values.attendanceRole === 'ajk'}
                                      onClick={() =>
                                        handleFieldChange(
                                          session,
                                          'attendanceRole',
                                          values.attendanceRole === 'ajk' ? null : 'ajk',
                                        )
                                      }
                                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition cursor-pointer ${
                                        values.attendanceRole === 'ajk'
                                          ? 'bg-[#18181B] text-white shadow-2xs'
                                          : 'text-[#57534E] hover:text-[#18181B]'
                                      }`}
                                    >
                                      AJK
                                    </button>
                                    <button
                                      type="button"
                                      aria-pressed={values.attendanceRole === 'participant'}
                                      onClick={() =>
                                        handleFieldChange(
                                          session,
                                          'attendanceRole',
                                          values.attendanceRole === 'participant'
                                            ? null
                                            : 'participant',
                                        )
                                      }
                                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition cursor-pointer ${
                                        values.attendanceRole === 'participant'
                                          ? 'bg-[#0F766E] text-white shadow-2xs'
                                          : 'text-[#57534E] hover:text-[#18181B]'
                                      }`}
                                    >
                                      Participant
                                    </button>
                                  </div>

                                  <div
                                    role="group"
                                    aria-label={`Course type for ${session.rosterName} on ${session.startDate}`}
                                    className="inline-flex rounded-full border border-[#E7E5E4] bg-[#FAF8F5] p-0.5"
                                  >
                                    <button
                                      type="button"
                                      aria-pressed={values.courseScope === 'internal'}
                                      onClick={() =>
                                        handleFieldChange(
                                          session,
                                          'courseScope',
                                          values.courseScope === 'internal' ? null : 'internal',
                                        )
                                      }
                                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition cursor-pointer ${
                                        values.courseScope === 'internal'
                                          ? 'bg-[#0F766E] text-white shadow-2xs'
                                          : 'text-[#57534E] hover:text-[#18181B]'
                                      }`}
                                    >
                                      Internal
                                    </button>
                                    <button
                                      type="button"
                                      aria-pressed={values.courseScope === 'external'}
                                      onClick={() =>
                                        handleFieldChange(
                                          session,
                                          'courseScope',
                                          values.courseScope === 'external' ? null : 'external',
                                        )
                                      }
                                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold transition cursor-pointer ${
                                        values.courseScope === 'external'
                                          ? 'bg-[#EA580C] text-white shadow-2xs'
                                          : 'text-[#57534E] hover:text-[#18181B]'
                                      }`}
                                    >
                                      External
                                    </button>
                                  </div>
                                </div>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {session.attendanceRole && (
                                    <span className="rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2 py-0.5 text-[10px] font-extrabold text-[#18181B]">
                                      {session.attendanceRole === 'ajk' ? 'AJK' : 'Participant'}
                                    </span>
                                  )}
                                  {session.courseScope && (
                                    <span className="rounded-full border border-[#FDBA74] bg-[#FFEDD5] px-2 py-0.5 text-[10px] font-extrabold text-[#9A3412]">
                                      {session.courseScope === 'internal' ? 'Internal' : 'External'}
                                    </span>
                                  )}
                                  {!session.attendanceRole && !session.courseScope && (
                                    <span className="text-xs text-[#A8A29E]">—</span>
                                  )}
                                </div>
                              )}
                            </td>

                            {/* Comments */}
                            <td className="py-2 px-3 align-top">
                              {editable ? (
                                <textarea
                                  rows={1}
                                  maxLength={1000}
                                  aria-label={`Comments for ${session.rosterName} on ${session.startDate}`}
                                  value={values.comments}
                                  onChange={(e) =>
                                    handleFieldChange(session, 'comments', e.target.value)
                                  }
                                  onKeyDown={(e) => {
                                    if (
                                      (e.ctrlKey || e.metaKey) &&
                                      e.key === 'Enter' &&
                                      dirty &&
                                      !isSaving
                                    ) {
                                      e.preventDefault();
                                      void handleSaveRow(session);
                                    } else if (e.key === 'Escape' && dirty) {
                                      handleResetRow(session.id);
                                    }
                                  }}
                                  placeholder="Venue, organiser, role (participant / speaker)..."
                                  className={`w-full min-h-[32px] resize-y rounded-xl px-2.5 py-1.5 text-xs font-medium text-[#18181B] placeholder:text-[#A8A29E] outline-none transition ${
                                    values.comments.trim()
                                      ? 'border border-transparent bg-transparent hover:border-[#E7E5E4] hover:bg-[#FAF8F5] focus:border-[#0F766E] focus:bg-white'
                                      : 'border border-dashed border-[#D6D3D1] bg-[#FAF8F5] focus:border-solid focus:border-[#0F766E] focus:bg-white'
                                  }`}
                                />
                              ) : (
                                <div className="text-xs font-medium text-[#57534E] whitespace-pre-wrap">
                                  {session.comments || <span className="text-[#A8A29E]">—</span>}
                                </div>
                              )}
                            </td>

                            {/* Attachments (Files) */}
                            <td className="py-2 px-3 align-top">
                              {(() => {
                                const rowAtts = getSessionAttachments(session, attachments);
                                return (
                                  <div className="flex flex-wrap items-center gap-1">
                                    {rowAtts.map((att) => {
                                      const meta = getAttachmentTypeMeta(att.attachmentType);
                                      return (
                                        <button
                                          key={att.id}
                                          type="button"
                                          onClick={() => setPreviewAttachment(att)}
                                          title={`Preview ${att.fileName}`}
                                          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-extrabold transition hover:opacity-85 cursor-pointer ${meta.chipClass}`}
                                        >
                                          <Paperclip className="h-2.5 w-2.5" />
                                          <span>{meta.label}</span>
                                        </button>
                                      );
                                    })}
                                    {editable ? (
                                      <button
                                        type="button"
                                        onClick={() => setActiveAttachmentsSession(session)}
                                        aria-label={`Manage attachments for ${session.rosterName} on ${session.startDate}`}
                                        className="inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2 py-0.5 text-[10px] font-extrabold text-[#57534E] hover:border-[#0F766E] hover:text-[#0F766E] cursor-pointer"
                                      >
                                        <Plus className="h-2.5 w-2.5" />
                                        <span>{rowAtts.length === 0 ? 'Attach' : ''}</span>
                                      </button>
                                    ) : (
                                      rowAtts.length === 0 && (
                                        <span className="text-xs text-[#A8A29E]">—</span>
                                      )
                                    )}
                                  </div>
                                );
                              })()}
                            </td>

                            {/* Status / Save Action */}
                            <td className="py-2.5 px-4 align-top text-right">
                              {dirty && editable ? (
                                <div className="inline-flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleResetRow(session.id)}
                                    disabled={isSaving}
                                    title="Discard row changes"
                                    className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-[#78716C] hover:text-[#18181B] cursor-pointer"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleSaveRow(session)}
                                    disabled={isSaving}
                                    className="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-2.5 py-1 text-[10.5px] font-extrabold text-white shadow-2xs hover:bg-[#115E59] cursor-pointer disabled:opacity-60"
                                  >
                                    {isSaving ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Check className="h-3 w-3" />
                                    )}
                                    <span>Save</span>
                                  </button>
                                </div>
                              ) : isLogged ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-[10px] font-extrabold text-[#065F46]">
                                  Logged ✓
                                </span>
                              ) : (
                                <span className="inline-flex items-center rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-[10px] font-extrabold text-[#92400E]">
                                  Pending
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile & Tablet Stacked Cards View (< lg) */}
          <div className="lg:hidden space-y-6">
            {groupedByMonth.map((group) => (
              <div key={group.monthKey} className="space-y-3">
                {renderMonthDivider(
                  group.label,
                  group.rows.length,
                  group.rows.reduce((sum, r) => sum + r.dayCount, 0),
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {group.rows.map((session) => {
                    const editable = canEditSession(session);
                    const values = getDraftValues(session);
                    const dirty = isRowDirty(session);
                    const isSaving = Boolean(savingRowIds[session.id]);
                    const isLogged = session.courseTitle.trim().length > 0;
                    const accentClass = getRowAccentClass(dirty, isLogged);

                    return (
                      <div
                        key={session.id}
                        className={`rounded-[20px] border border-[#E7E5E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-2.5 ${accentClass}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            {effectiveView === 'department' && (
                              <div className="flex items-center gap-2">
                                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EFECE6] text-[10px] font-extrabold text-[#57534E]">
                                  {getInitials(session.rosterName)}
                                </span>
                                <span className="text-[13px] font-extrabold text-[#18181B] leading-snug">
                                  {session.rosterName}
                                </span>
                              </div>
                            )}
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-xs font-extrabold text-[#18181B] tabular-nums">
                                {formatSessionDateRange(session.startDate, session.endDate)}
                              </span>
                              <span className="rounded-md border border-[#FDBA74] bg-[#FFEDD5] px-1.5 py-0.5 text-[9.5px] font-extrabold text-[#9A3412] tabular-nums">
                                {session.dayCount}d
                              </span>
                              {session.hasAmendedDay && (
                                <span className="rounded bg-[#FEF3C7] px-1.5 py-0.25 text-[9px] font-extrabold text-[#92400E]">
                                  Amended
                                </span>
                              )}
                            </div>
                          </div>

                          {dirty && editable ? (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => handleResetRow(session.id)}
                                disabled={isSaving}
                                aria-label="Discard row changes"
                                className="min-h-[32px] rounded-full border border-[#E7E5E4] bg-white p-1.5 text-[#78716C]"
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleSaveRow(session)}
                                disabled={isSaving}
                                className="min-h-[32px] inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-3 py-1 text-[11px] font-extrabold text-white"
                              >
                                {isSaving ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Check className="h-3 w-3" />
                                )}
                                <span>Save</span>
                              </button>
                            </div>
                          ) : isLogged ? (
                            <span className="shrink-0 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-[10px] font-extrabold text-[#065F46]">
                              Logged ✓
                            </span>
                          ) : (
                            <span className="shrink-0 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-[10px] font-extrabold text-[#92400E]">
                              Pending
                            </span>
                          )}
                        </div>

                        <div className="rounded-xl bg-[#FAF8F5] px-3 py-2 space-y-0.5 text-[10.5px] font-semibold text-[#78716C]">
                          <div>{formatSessionWeekdayRange(session.startDate, session.endDate)}</div>
                          {session.rosterNotes.length > 0 && (
                            <div className="italic text-[#57534E]">
                              Roster note: {session.rosterNotes.join(' · ')}
                            </div>
                          )}
                        </div>

                        {editable ? (
                          <div className="space-y-2">
                            <textarea
                              rows={2}
                              maxLength={250}
                              aria-label={`Course title for ${session.rosterName} on ${session.startDate}`}
                              value={values.courseTitle}
                              onChange={(e) =>
                                handleFieldChange(session, 'courseTitle', e.target.value)
                              }
                              placeholder="Course title (e.g. ATLS, POCUS)..."
                              className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-[13px] font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:bg-white focus:border-[#0F766E]"
                            />
                            <div className="flex flex-wrap items-center gap-2">
                              <div
                                role="group"
                                aria-label={`Attendance role for ${session.rosterName} on ${session.startDate}`}
                                className="inline-flex rounded-full border border-[#E7E5E4] bg-[#FAF8F5] p-0.5"
                              >
                                <button
                                  type="button"
                                  aria-pressed={values.attendanceRole === 'ajk'}
                                  onClick={() =>
                                    handleFieldChange(
                                      session,
                                      'attendanceRole',
                                      values.attendanceRole === 'ajk' ? null : 'ajk',
                                    )
                                  }
                                  className={`min-h-[30px] rounded-full px-3 py-1 text-[10.5px] font-extrabold transition cursor-pointer ${
                                    values.attendanceRole === 'ajk'
                                      ? 'bg-[#18181B] text-white shadow-2xs'
                                      : 'text-[#57534E]'
                                  }`}
                                >
                                  AJK
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={values.attendanceRole === 'participant'}
                                  onClick={() =>
                                    handleFieldChange(
                                      session,
                                      'attendanceRole',
                                      values.attendanceRole === 'participant'
                                        ? null
                                        : 'participant',
                                    )
                                  }
                                  className={`min-h-[30px] rounded-full px-3 py-1 text-[10.5px] font-extrabold transition cursor-pointer ${
                                    values.attendanceRole === 'participant'
                                      ? 'bg-[#0F766E] text-white shadow-2xs'
                                      : 'text-[#57534E]'
                                  }`}
                                >
                                  Participant
                                </button>
                              </div>

                              <div
                                role="group"
                                aria-label={`Course type for ${session.rosterName} on ${session.startDate}`}
                                className="inline-flex rounded-full border border-[#E7E5E4] bg-[#FAF8F5] p-0.5"
                              >
                                <button
                                  type="button"
                                  aria-pressed={values.courseScope === 'internal'}
                                  onClick={() =>
                                    handleFieldChange(
                                      session,
                                      'courseScope',
                                      values.courseScope === 'internal' ? null : 'internal',
                                    )
                                  }
                                  className={`min-h-[30px] rounded-full px-3 py-1 text-[10.5px] font-extrabold transition cursor-pointer ${
                                    values.courseScope === 'internal'
                                      ? 'bg-[#0F766E] text-white shadow-2xs'
                                      : 'text-[#57534E]'
                                  }`}
                                >
                                  Internal
                                </button>
                                <button
                                  type="button"
                                  aria-pressed={values.courseScope === 'external'}
                                  onClick={() =>
                                    handleFieldChange(
                                      session,
                                      'courseScope',
                                      values.courseScope === 'external' ? null : 'external',
                                    )
                                  }
                                  className={`min-h-[30px] rounded-full px-3 py-1 text-[10.5px] font-extrabold transition cursor-pointer ${
                                    values.courseScope === 'external'
                                      ? 'bg-[#EA580C] text-white shadow-2xs'
                                      : 'text-[#57534E]'
                                  }`}
                                >
                                  External
                                </button>
                              </div>
                            </div>
                            <textarea
                              rows={2}
                              maxLength={1000}
                              aria-label={`Comments for ${session.rosterName} on ${session.startDate}`}
                              value={values.comments}
                              onChange={(e) =>
                                handleFieldChange(session, 'comments', e.target.value)
                              }
                              placeholder="Comments: venue, organiser, etc."
                              className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-[13px] font-medium text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:bg-white focus:border-[#0F766E]"
                            />
                          </div>
                        ) : (
                          <div className="space-y-1.5 rounded-xl bg-[#FAF8F5] p-3">
                            <div className="text-[13px] font-semibold text-[#18181B] leading-snug">
                              {session.courseTitle || (
                                <span className="text-[#A8A29E] italic">
                                  Course title not specified
                                </span>
                              )}
                            </div>
                            {session.comments && (
                              <div className="text-[11px] font-medium text-[#57534E] whitespace-pre-wrap">
                                {session.comments}
                              </div>
                            )}
                            {(session.attendanceRole || session.courseScope) && (
                              <div className="flex flex-wrap gap-1 pt-0.5">
                                {session.attendanceRole && (
                                  <span className="rounded-full border border-[#E7E5E4] bg-white px-2 py-0.5 text-[10px] font-extrabold text-[#18181B]">
                                    {session.attendanceRole === 'ajk' ? 'AJK' : 'Participant'}
                                  </span>
                                )}
                                {session.courseScope && (
                                  <span className="rounded-full border border-[#FDBA74] bg-[#FFEDD5] px-2 py-0.5 text-[10px] font-extrabold text-[#9A3412]">
                                    {session.courseScope === 'internal' ? 'Internal' : 'External'}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {(() => {
                          const rowAtts = getSessionAttachments(session, attachments);
                          if (!editable && rowAtts.length === 0) return null;
                          return (
                            <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#EFECE6]">
                              {rowAtts.map((att) => {
                                const meta = getAttachmentTypeMeta(att.attachmentType);
                                return (
                                  <button
                                    key={att.id}
                                    type="button"
                                    onClick={() => setPreviewAttachment(att)}
                                    title={`Preview ${att.fileName}`}
                                    className={`min-h-[34px] inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-extrabold cursor-pointer ${meta.chipClass}`}
                                  >
                                    <Paperclip className="h-3 w-3" />
                                    <span>{meta.label}</span>
                                  </button>
                                );
                              })}
                              {editable && (
                                <button
                                  type="button"
                                  onClick={() => setActiveAttachmentsSession(session)}
                                  aria-label={`Manage attachments for ${session.rosterName} on ${session.startDate}`}
                                  className="min-h-[34px] inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-1 text-[10.5px] font-extrabold text-[#0F766E] cursor-pointer"
                                >
                                  <Plus className="h-3 w-3" />
                                  <span>
                                    {rowAtts.length === 0 ? 'Attach File / Link' : 'Manage'}
                                  </span>
                                </button>
                              )}
                            </div>
                          );
                        })()}

                        {editable && (session.canSplit || session.isSplitFromMultiDay) && (
                          <button
                            type="button"
                            onClick={() => handleToggleSplitRun(session.runKey)}
                            className="inline-flex items-center gap-1 text-[11px] font-extrabold text-[#0F766E] cursor-pointer"
                          >
                            <Split className="h-3 w-3" />
                            <span>
                              {session.canSplit
                                ? 'Split into individual days'
                                : 'Group consecutive days'}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {/* Attachments Manager Modal */}
      <CourseAttachmentsModal
        key={`att-${activeAttachmentsSession?.id ?? 'none'}`}
        session={activeAttachmentsSession}
        attachments={
          activeAttachmentsSession
            ? getSessionAttachments(activeAttachmentsSession, attachments)
            : []
        }
        canEdit={activeAttachmentsSession ? canEditSession(activeAttachmentsSession) : false}
        isUploading={uploadAttachmentMutation.isPending}
        isLinking={linkAttachmentMutation.isPending}
        isDeleting={deleteAttachmentMutation.isPending}
        onClose={() => setActiveAttachmentsSession(null)}
        onUpload={(params) => uploadAttachmentMutation.mutateAsync(params)}
        onLink={(params) => linkAttachmentMutation.mutateAsync(params)}
        onDelete={(att) => deleteAttachmentMutation.mutateAsync(att)}
        onPreview={(att) => setPreviewAttachment(att)}
      />

      {/* In-App Document Preview Modal */}
      <CourseAttachmentPreviewModal
        key={`prev-${previewAttachment?.id ?? 'none'}`}
        attachment={previewAttachment}
        onClose={() => setPreviewAttachment(null)}
      />
    </div>
  );
}
