import {
  ArrowUpDown,
  Calendar,
  CalendarCheck,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  FolderOpen,
  Info,
  Loader2,
  Plus,
  Presentation,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { isAdminPtpoUser, useAuthBoundary } from '@/platform/auth';
import { APP_TIMEZONE } from '@/shared/dates';
import { SkeletonCardList, useToast } from '@/shared/ui';
import {
  buildCmeCsv,
  CME_DRIVE_SLIDES_FOLDER_URL,
  CME_DRIVE_TIMETABLE_SHEET_URL,
  computeCmeStats,
  formatProposedDateLabel,
  getCmeGroupKey,
  getCmeSortKey,
  isCmeCarriedForward,
  isCmeCompleted,
  isCmeMissedProposedDate,
  isCmeUpcoming,
} from './cmeEngine';
import { CmeSessionFormModal, CmeSlideManagerModal, CmeSlidePreviewModal } from './CmeSlideModals';
import type { CmeSessionRecord } from './types';
import { useCmeSessions } from './useCmeSessions';

type CmeFilterMode = 'all' | 'upcoming' | 'overdue' | 'completed' | 'with_slides' | 'no_slides';

function getMalaysiaTodayIso(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: APP_TIMEZONE });
}

function formatDisplayDate(iso: string): { dateText: string; weekdayText: string } {
  const parts = iso.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (!y || !m || !d) return { dateText: iso, weekdayText: '' };
  const dt = new Date(y, m - 1, d);
  return {
    dateText: dt.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }),
    weekdayText: dt.toLocaleDateString('en-US', { weekday: 'short' }),
  };
}

function formatMonthGroupHeader(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return yyyyMm;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
}

interface CmeMonthGroup {
  monthKey: string;
  label: string;
  rows: CmeSessionRecord[];
}

function buildMonthGroups(
  rows: readonly CmeSessionRecord[],
  activeYearNum: number,
): CmeMonthGroup[] {
  const groups: CmeMonthGroup[] = [];
  const indexMap = new Map<string, number>();

  for (const row of rows) {
    const monthKey = getCmeGroupKey(row, activeYearNum);
    const existingIdx = indexMap.get(monthKey);
    if (existingIdx !== undefined) {
      groups[existingIdx]?.rows.push(row);
    } else {
      indexMap.set(monthKey, groups.length);
      const label =
        monthKey === 'carried-forward'
          ? 'Carried Forward (Pending from Prior Year)'
          : monthKey === 'tbd'
            ? 'Proposed Date TBD'
            : formatMonthGroupHeader(monthKey);
      groups.push({ monthKey, label, rows: [row] });
    }
  }

  return groups;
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

function getSessionKeyLabel(session: CmeSessionRecord): string {
  if (session.realDate) return session.realDate;
  if (session.presentationDate) return session.presentationDate;
  if (session.proposedMonth != null) {
    return `${session.scheduleYear}-${String(session.proposedMonth).padStart(2, '0')}`;
  }
  return String(session.scheduleYear);
}

function getPresenterInitials(name: string): string {
  const cleaned = name
    .replace(/\bdr\.?\b/gi, '')
    .replace(/\b(bin|binti|bt|a\/l|a\/p)\b/gi, '')
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'MO';
  if (parts.length === 1) return (parts[0] ?? 'MO').slice(0, 2).toUpperCase();
  return `${(parts[0]?.[0] ?? '').toUpperCase()}${(parts[1]?.[0] ?? '').toUpperCase()}`;
}

function getSlideFileTypeLabel(session: CmeSessionRecord): string {
  const mime = (session.slideMimeType ?? '').toLowerCase();
  const name = (session.slideFileName ?? '').toLowerCase();
  if (mime === 'application/pdf' || name.endsWith('.pdf')) return 'PDF';
  if (mime.includes('presentation') || name.endsWith('.pptx') || name.endsWith('.ppt')) {
    return 'PPTX';
  }
  if (mime.startsWith('image/') || /\.(png|jpe?g|webp)$/.test(name)) return 'IMG';
  return session.slideSource === 'link' ? 'LINK' : 'FILE';
}

function getEffectiveStatusBadge(
  session: CmeSessionRecord,
  todayIso: string,
  activeYearNum: number,
) {
  if (isCmeCompleted(session)) {
    const presentedYear = session.realDate ? Number(session.realDate.slice(0, 4)) : null;
    const label =
      presentedYear && presentedYear !== activeYearNum ? `Presented ${presentedYear}` : 'Presented';
    return { label, className: 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]' };
  }
  if (session.status === 'cancelled') {
    return { label: 'Cancelled', className: 'border-rose-200 bg-rose-50 text-rose-700' };
  }
  if (isCmeCarriedForward(session, activeYearNum)) {
    return { label: 'Carried Forward', className: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]' };
  }
  if (isCmeMissedProposedDate(session, todayIso)) {
    return {
      label: 'Upcoming · Overdue',
      className: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
    };
  }
  if (session.status === 'postponed') {
    return { label: 'Postponed', className: 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]' };
  }
  return { label: 'Upcoming', className: 'border-[#B8CEF2] bg-[#DCE7F9] text-[#1E3A8A]' };
}

function getRowAccentClass(
  session: CmeSessionRecord,
  todayIso: string,
  activeYearNum: number,
  isNextUp: boolean,
): string {
  if (isCmeCompleted(session)) return 'border-l-[3px] border-l-[#059669]';
  if (session.status === 'cancelled') return 'border-l-[3px] border-l-rose-400 opacity-75';
  if (isNextUp) return 'border-l-[3px] border-l-[#0F766E]';
  if (isCmeCarriedForward(session, activeYearNum) || isCmeMissedProposedDate(session, todayIso)) {
    return 'border-l-[3px] border-l-[#D97706]';
  }
  return 'border-l-[3px] border-l-transparent';
}

export function CmeRecordsSection() {
  const { user } = useAuthBoundary();
  const showToast = useToast();

  const isOwner = user?.role === 'owner';
  const isPtpoAdmin = isAdminPtpoUser(user);
  const isAdmin = isOwner || isPtpoAdmin;
  const myStaffId = user?.staffId ?? null;

  const [activeYear, setActiveYear] = useState<string>(() => String(new Date().getFullYear()));
  const activeYearNum = Number(activeYear);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<CmeFilterMode>('all');
  const [onlyMine, setOnlyMine] = useState(false);
  const [presenterFilter, setPresenterFilter] = useState<string>('all');

  // Inline title edits keyed by session.id
  const [titleDrafts, setTitleDrafts] = useState<Record<number, string>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [isSavingAll, setIsSavingAll] = useState(false);

  // Modals
  const [slideManagerSession, setSlideManagerSession] = useState<CmeSessionRecord | null>(null);
  const [previewSession, setPreviewSession] = useState<CmeSessionRecord | null>(null);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<CmeSessionRecord | null>(null);
  const [modalInitialRealDate, setModalInitialRealDate] = useState<string | null>(null);

  const {
    isLoading,
    error,
    sessions,
    availableYears,
    staffOptions,
    createSessionMutation,
    updateSessionMutation,
    deleteSessionMutation,
    syncFromSheetMutation,
    uploadSlideMutation,
    linkSlideMutation,
    removeSlideMutation,
  } = useCmeSessions(activeYear);

  const todayIso = getMalaysiaTodayIso();
  const stats = useMemo(
    () => computeCmeStats(sessions, todayIso, activeYearNum),
    [sessions, todayIso, activeYearNum],
  );
  const completedPct = stats.total > 0 ? Math.round((stats.completed / stats.total) * 100) : 0;

  const nextSession = useMemo(
    () => sessions.find((s) => s.id === stats.nextSessionId) ?? null,
    [sessions, stats.nextSessionId],
  );

  const presenterNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) {
      if (s.presenterName) set.add(s.presenterName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sessions]);

  const dirtySessions = useMemo(() => {
    return sessions.filter((s) => {
      const draft = titleDrafts[s.id];
      return draft !== undefined && draft.trim() !== s.cmeTitle.trim();
    });
  }, [sessions, titleDrafts]);

  const hasActiveFilters =
    filterMode !== 'all' || onlyMine || presenterFilter !== 'all' || searchQuery.trim() !== '';

  const clearAllFilters = () => {
    setSearchQuery('');
    setFilterMode('all');
    setOnlyMine(false);
    setPresenterFilter('all');
  };

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = sessions.filter((s) => {
      if (onlyMine && myStaffId != null && s.staffId !== myStaffId) return false;
      if (presenterFilter !== 'all' && s.presenterName !== presenterFilter) return false;

      if (filterMode === 'upcoming' && !isCmeUpcoming(s)) return false;
      if (filterMode === 'overdue' && !isCmeMissedProposedDate(s, todayIso)) return false;
      if (filterMode === 'completed' && !isCmeCompleted(s)) return false;
      if (filterMode === 'with_slides' && !s.slideUrl) return false;
      if (filterMode === 'no_slides' && Boolean(s.slideUrl)) return false;

      if (q) {
        const groupKey = getCmeGroupKey(s, activeYearNum);
        const monthHeader =
          groupKey === 'carried-forward'
            ? 'carried forward pending prior year'
            : groupKey === 'tbd'
              ? 'date tbd'
              : formatMonthGroupHeader(groupKey).toLowerCase();
        const haystack = [
          s.presenterName,
          s.cmeTitle,
          s.notes,
          s.slideFileName ?? '',
          s.presentationDate ?? '',
          s.realDate ?? '',
          formatProposedDateLabel(s),
          monthHeader,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });

    return [...list].sort((a, b) => {
      const ka = getCmeSortKey(a, activeYearNum);
      const kb = getCmeSortKey(b, activeYearNum);
      return sortOrder === 'desc'
        ? kb.localeCompare(ka) || b.id - a.id
        : ka.localeCompare(kb) || a.id - b.id;
    });
  }, [
    sessions,
    onlyMine,
    myStaffId,
    presenterFilter,
    filterMode,
    searchQuery,
    todayIso,
    activeYearNum,
    sortOrder,
  ]);

  const presentedSessions = useMemo(
    () => filteredSessions.filter((s) => isCmeCompleted(s)),
    [filteredSessions],
  );
  const pendingSessions = useMemo(
    () => filteredSessions.filter((s) => !isCmeCompleted(s)),
    [filteredSessions],
  );
  const presentedGroups = useMemo(
    () => buildMonthGroups(presentedSessions, activeYearNum),
    [presentedSessions, activeYearNum],
  );
  const pendingGroups = useMemo(
    () => buildMonthGroups(pendingSessions, activeYearNum),
    [pendingSessions, activeYearNum],
  );
  const pendingOverdueCount = useMemo(
    () => pendingSessions.filter((s) => isCmeMissedProposedDate(s, todayIso)).length,
    [pendingSessions, todayIso],
  );

  const canEditSession = (session: CmeSessionRecord): boolean => {
    if (isAdmin) return true;
    return myStaffId != null && session.staffId === myStaffId;
  };

  const openEditModal = (session: CmeSessionRecord, presetRealDate: string | null = null) => {
    setEditingSession(session);
    setModalInitialRealDate(presetRealDate);
    setIsFormModalOpen(true);
  };

  const handleSaveInlineTitle = async (session: CmeSessionRecord) => {
    if (!canEditSession(session)) return;
    const draft = titleDrafts[session.id];
    if (draft === undefined) return;
    setSavingId(session.id);
    try {
      await updateSessionMutation.mutateAsync({ id: session.id, cmeTitle: draft });
      setTitleDrafts((prev) =>
        Object.fromEntries(Object.entries(prev).filter(([k]) => Number(k) !== session.id)),
      );
      showToast('CME title saved ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save CME title');
    } finally {
      setSavingId(null);
    }
  };

  const handleSaveAllDirty = async () => {
    if (dirtySessions.length === 0) return;
    setIsSavingAll(true);
    try {
      for (const session of dirtySessions) {
        const draft = titleDrafts[session.id];
        if (draft === undefined) continue;
        await updateSessionMutation.mutateAsync({ id: session.id, cmeTitle: draft });
      }
      setTitleDrafts({});
      showToast(`Saved ${dirtySessions.length} CME title update(s) ✓`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save all title updates');
    } finally {
      setIsSavingAll(false);
    }
  };

  const handleSyncSheet = async () => {
    try {
      const res = await syncFromSheetMutation.mutateAsync();
      showToast(`Synced CME Sheet ✓ (${res?.imported ?? 0} added, ${res?.updated ?? 0} updated)`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sheet sync failed');
    }
  };

  const handleExportCsv = () => {
    if (filteredSessions.length === 0) return;
    triggerCsvDownload(buildCmeCsv(filteredSessions), `ed-cme-timetable-${activeYear}.csv`);
    showToast('CME timetable CSV downloaded ✓');
  };

  const renderMonthDivider = (
    monthKey: string,
    label: string,
    rowCount: number,
    kind: 'presented' | 'pending',
  ) => {
    const pillStyle =
      monthKey === 'carried-forward'
        ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]'
        : monthKey === 'tbd'
          ? 'border-[#D6D3D1] bg-white text-[#57534E]'
          : kind === 'presented'
            ? 'border-[#A7F3D0] bg-white text-[#065F46]'
            : 'border-[#99F6E4] bg-white text-[#0F766E]';

    return (
      <div className="flex items-center justify-center gap-3">
        <span className="h-px flex-1 bg-[#E2DDD5]" />
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.08em] shadow-2xs ${pillStyle}`}
        >
          <Calendar className="h-3.5 w-3.5" />
          <span>{label}</span>
          <span className="font-bold opacity-75 tabular-nums">
            · {rowCount} {rowCount === 1 ? 'session' : 'sessions'}
          </span>
        </span>
        <span className="h-px flex-1 bg-[#E2DDD5]" />
      </div>
    );
  };

  const renderDesktopSection = (params: {
    kind: 'presented' | 'pending';
    title: string;
    groups: CmeMonthGroup[];
    totalCount: number;
    overdueCount?: number;
  }) => {
    const { kind, title, groups, totalCount, overdueCount = 0 } = params;
    const isPresented = kind === 'presented';

    return (
      <div
        className={`rounded-[24px] border bg-white shadow-[0_2px_10px_rgba(28,25,23,0.03)] overflow-hidden ${
          isPresented ? 'border-[#A7F3D0]/80' : 'border-[#E7E5E4]'
        }`}
      >
        <div
          className={`px-4 py-3 border-b flex items-center justify-between gap-2 ${
            isPresented ? 'border-[#A7F3D0]/70 bg-[#ECFDF5]/70' : 'border-[#EFECE6] bg-[#FAF8F5]'
          }`}
        >
          <h3 className="text-[11.5px] font-extrabold text-[#18181B] uppercase tracking-[0.05em] flex items-center gap-2">
            {isPresented ? (
              <CheckCircle2 className="w-4 h-4 text-[#059669]" />
            ) : (
              <Presentation className="w-4 h-4 text-[#0F766E]" />
            )}
            <span>{title}</span>
          </h3>
          <div className="flex items-center gap-1.5">
            {!isPresented && overdueCount > 0 && (
              <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#92400E] tabular-nums">
                {overdueCount} missed proposed
              </span>
            )}
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold tabular-nums ${
                isPresented
                  ? 'border-[#A7F3D0] bg-white text-[#065F46]'
                  : 'border-[#E7E5E4] bg-white text-[#57534E]'
              }`}
            >
              {totalCount} {isPresented ? 'presented' : 'pending'}
            </span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-[#FAF8F5] border-b border-[#E7E5E4] text-[10px] font-extrabold uppercase tracking-wider text-[#78716C]">
                <th className="py-2.5 px-4 w-[180px]">Date</th>
                <th className="py-2.5 px-3 w-[220px]">Presenter (MO)</th>
                <th className="py-2.5 px-3 min-w-[250px]">CME Title / Topic</th>
                <th className="py-2.5 px-3 w-[215px]">Presentation Slides</th>
                <th className="py-2.5 px-4 w-[175px] text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFECE6]">
              {groups.map((group, groupIdx) => (
                <Fragment key={`${kind}-${group.monthKey}`}>
                  <tr className={groupIdx > 0 ? 'border-t-[10px] border-t-[#F4F1EA]' : ''}>
                    <td colSpan={5} className="bg-[#FAF8F5]/90 px-4 py-3 border-y border-[#E7E5E4]">
                      {renderMonthDivider(group.monthKey, group.label, group.rows.length, kind)}
                    </td>
                  </tr>

                  {group.rows.map((session) => {
                    const editable = canEditSession(session);
                    const draftTitle = titleDrafts[session.id] ?? session.cmeTitle;
                    const isDirty =
                      titleDrafts[session.id] !== undefined &&
                      draftTitle.trim() !== session.cmeTitle.trim();
                    const isSaving = savingId === session.id;
                    const isNextUp = stats.nextSessionId === session.id;
                    const isMissed = isCmeMissedProposedDate(session, todayIso);
                    const isCarried = isCmeCarriedForward(session, activeYearNum);
                    const sessionKeyLabel = getSessionKeyLabel(session);
                    const proposedLabel = formatProposedDateLabel(session);
                    const realFormatted = session.realDate
                      ? formatDisplayDate(session.realDate)
                      : null;
                    const proposedFormatted = session.presentationDate
                      ? formatDisplayDate(session.presentationDate)
                      : null;
                    const badge = getEffectiveStatusBadge(session, todayIso, activeYearNum);
                    const accentClass = getRowAccentClass(
                      session,
                      todayIso,
                      activeYearNum,
                      isNextUp,
                    );
                    const slideTypeLabel = session.slideUrl ? getSlideFileTypeLabel(session) : null;

                    return (
                      <tr
                        key={session.id}
                        className={`transition ${accentClass} ${
                          isNextUp
                            ? 'bg-[#F0FDFA]/60'
                            : isDirty
                              ? 'bg-[#FFFBEB]/40'
                              : 'hover:bg-[#FAF8F5]/70'
                        }`}
                      >
                        <td className="py-2.5 px-4 align-top">
                          {realFormatted ? (
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-extrabold text-[#18181B] tabular-nums">
                                  {realFormatted.dateText}
                                </span>
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#ECFDF5] border border-[#A7F3D0] px-1.5 py-0.25 text-[9px] font-extrabold text-[#065F46]">
                                  <CheckCircle2 className="h-2.5 w-2.5" />
                                  <span>Presented</span>
                                </span>
                              </div>
                              <div className="text-[10px] font-semibold text-[#78716C]">
                                {realFormatted.weekdayText}
                                {session.realDate !== session.presentationDate &&
                                  ` · Proposed: ${proposedLabel}`}
                              </div>
                              {isCarried && (
                                <span className="inline-block rounded-full bg-[#FEF3C7] border border-[#FDE68A] px-1.5 py-0.25 text-[9px] font-extrabold text-[#92400E]">
                                  Carried from {session.scheduleYear}
                                </span>
                              )}
                            </div>
                          ) : (
                            <div className="space-y-0.5">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-extrabold text-[#18181B] tabular-nums">
                                  {proposedFormatted ? proposedFormatted.dateText : proposedLabel}
                                </span>
                                {isNextUp && (
                                  <span className="rounded-full bg-[#0F766E] px-1.5 py-0.25 text-[9px] font-extrabold text-white">
                                    Next
                                  </span>
                                )}
                              </div>
                              {proposedFormatted ? (
                                <div className="text-[10px] font-semibold text-[#78716C]">
                                  {proposedFormatted.weekdayText} · Proposed
                                </div>
                              ) : (
                                <div className="text-[10px] font-semibold text-[#78716C]">
                                  Proposed Month
                                </div>
                              )}
                              {(isCarried || isMissed) && (
                                <div className="flex flex-wrap gap-1 pt-0.5">
                                  {isCarried && (
                                    <span className="rounded-full bg-[#FEF3C7] border border-[#FDE68A] px-1.5 py-0.25 text-[9px] font-extrabold text-[#92400E]">
                                      Carried from {session.scheduleYear}
                                    </span>
                                  )}
                                  {isMissed && (
                                    <span className="rounded-full bg-[#FEF3C7] border border-[#FDE68A] px-1.5 py-0.25 text-[9px] font-extrabold text-[#92400E]">
                                      Missed Proposed Date
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-2.5 px-3 align-top">
                          <div className="flex items-start gap-2">
                            <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#EFECE6] text-[10px] font-extrabold text-[#57534E]">
                              {getPresenterInitials(session.presenterName)}
                            </span>
                            <div className="min-w-0">
                              <div className="text-xs font-extrabold text-[#18181B] leading-snug">
                                {session.presenterName}
                              </div>
                              {session.notes && (
                                <div className="mt-0.5 text-[10px] font-medium text-[#78716C]">
                                  {session.notes}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="py-2 px-3 align-top">
                          {editable ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                maxLength={300}
                                aria-label={`CME title for ${session.presenterName} on ${sessionKeyLabel}`}
                                value={draftTitle}
                                onChange={(e) =>
                                  setTitleDrafts((prev) => ({
                                    ...prev,
                                    [session.id]: e.target.value,
                                  }))
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' && isDirty && !isSaving) {
                                    e.preventDefault();
                                    void handleSaveInlineTitle(session);
                                  } else if (e.key === 'Escape' && isDirty) {
                                    setTitleDrafts((prev) =>
                                      Object.fromEntries(
                                        Object.entries(prev).filter(
                                          ([k]) => Number(k) !== session.id,
                                        ),
                                      ),
                                    );
                                  }
                                }}
                                placeholder="Enter CME presentation title..."
                                className={`w-full rounded-xl px-2.5 py-1.5 text-xs font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none transition ${
                                  draftTitle.trim()
                                    ? 'border border-transparent bg-transparent hover:border-[#E7E5E4] hover:bg-[#FAF8F5] focus:border-[#0F766E] focus:bg-white'
                                    : 'border border-dashed border-[#D6D3D1] bg-[#FAF8F5] focus:border-solid focus:border-[#0F766E] focus:bg-white'
                                }`}
                              />
                              {isDirty && (
                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setTitleDrafts((prev) =>
                                        Object.fromEntries(
                                          Object.entries(prev).filter(
                                            ([k]) => Number(k) !== session.id,
                                          ),
                                        ),
                                      )
                                    }
                                    className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-[#78716C] hover:text-[#18181B] cursor-pointer"
                                    title="Discard"
                                  >
                                    <RotateCcw className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isSaving}
                                    onClick={() => void handleSaveInlineTitle(session)}
                                    className="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-2.5 py-1 text-[10.5px] font-extrabold text-white cursor-pointer"
                                  >
                                    {isSaving ? (
                                      <Loader2 className="h-3 w-3 animate-spin" />
                                    ) : (
                                      <Check className="h-3 w-3" />
                                    )}
                                    <span>Save</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          ) : (
                            <div className="text-xs font-semibold text-[#18181B] py-1">
                              {session.cmeTitle || (
                                <span className="text-[#A8A29E] italic">Title TBD</span>
                              )}
                            </div>
                          )}
                        </td>

                        <td className="py-2 px-3 align-top">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {session.slideUrl && (
                              <button
                                type="button"
                                onClick={() => setPreviewSession(session)}
                                title={session.slideFileName || 'Preview slides'}
                                className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[10.5px] font-extrabold text-[#065F46] hover:bg-[#D1FAE5] cursor-pointer"
                              >
                                <Eye className="h-3 w-3" />
                                <span>Preview</span>
                                {slideTypeLabel && (
                                  <span className="rounded bg-white/80 px-1 text-[9px] font-black text-[#047857]">
                                    {slideTypeLabel}
                                  </span>
                                )}
                              </button>
                            )}
                            {editable ? (
                              <button
                                type="button"
                                onClick={() => setSlideManagerSession(session)}
                                aria-label={`Manage slides for ${session.presenterName} on ${sessionKeyLabel}`}
                                className="inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-1 text-[10.5px] font-extrabold text-[#57534E] hover:border-[#0F766E] hover:text-[#0F766E] cursor-pointer"
                              >
                                <Upload className="h-3 w-3" />
                                <span>{session.slideUrl ? 'Change' : 'Upload Slides'}</span>
                              </button>
                            ) : (
                              !session.slideUrl && (
                                <span className="text-xs text-[#A8A29E]">No slides</span>
                              )
                            )}
                          </div>
                        </td>

                        <td className="py-2.5 px-4 align-top text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold whitespace-nowrap ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {isAdmin && !isCmeCompleted(session) && (
                              <button
                                type="button"
                                onClick={() => openEditModal(session, todayIso)}
                                title="Mark presented"
                                aria-label={`Mark presented for ${session.presenterName}`}
                                className="rounded-full border border-[#A7F3D0] bg-[#ECFDF5] p-1.5 text-[#065F46] hover:bg-[#D1FAE5] cursor-pointer"
                              >
                                <CalendarCheck className="h-3.5 w-3.5" />
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                type="button"
                                onClick={() => openEditModal(session, null)}
                                title="Edit session"
                                aria-label={`Edit CME session ${session.id}`}
                                className="rounded-full border border-[#E7E5E4] bg-white p-1.5 text-[#78716C] hover:text-[#18181B] cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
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
    );
  };

  const renderMobileSection = (params: {
    kind: 'presented' | 'pending';
    title: string;
    groups: CmeMonthGroup[];
    totalCount: number;
    overdueCount?: number;
  }) => {
    const { kind, title, groups, totalCount, overdueCount = 0 } = params;
    const isPresented = kind === 'presented';

    return (
      <section className="space-y-4">
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 ${
            isPresented ? 'border-[#A7F3D0] bg-[#ECFDF5]/75' : 'border-[#E7E5E4] bg-white'
          }`}
        >
          <div className="flex items-center gap-2">
            {isPresented ? (
              <CheckCircle2 className="h-4 w-4 text-[#059669]" />
            ) : (
              <Presentation className="h-4 w-4 text-[#0F766E]" />
            )}
            <span className="text-xs font-extrabold uppercase tracking-[0.05em] text-[#18181B]">
              {title}
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {!isPresented && overdueCount > 0 && (
              <span className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-extrabold text-[#92400E] tabular-nums">
                {overdueCount} overdue
              </span>
            )}
            <span
              className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold tabular-nums ${
                isPresented
                  ? 'border-[#A7F3D0] bg-white text-[#065F46]'
                  : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E]'
              }`}
            >
              {totalCount} {isPresented ? 'presented' : 'pending'}
            </span>
          </div>
        </div>

        <div className="space-y-6">
          {groups.map((group) => (
            <div key={`${kind}-mob-${group.monthKey}`} className="space-y-3">
              {renderMonthDivider(group.monthKey, group.label, group.rows.length, kind)}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {group.rows.map((session) => {
                  const editable = canEditSession(session);
                  const draftTitle = titleDrafts[session.id] ?? session.cmeTitle;
                  const isDirty =
                    titleDrafts[session.id] !== undefined &&
                    draftTitle.trim() !== session.cmeTitle.trim();
                  const isSaving = savingId === session.id;
                  const isNextUp = stats.nextSessionId === session.id;
                  const isMissed = isCmeMissedProposedDate(session, todayIso);
                  const isCarried = isCmeCarriedForward(session, activeYearNum);
                  const sessionKeyLabel = getSessionKeyLabel(session);
                  const proposedLabel = formatProposedDateLabel(session);
                  const realFormatted = session.realDate
                    ? formatDisplayDate(session.realDate)
                    : null;
                  const proposedFormatted = session.presentationDate
                    ? formatDisplayDate(session.presentationDate)
                    : null;
                  const badge = getEffectiveStatusBadge(session, todayIso, activeYearNum);
                  const accentClass = getRowAccentClass(session, todayIso, activeYearNum, isNextUp);
                  const slideTypeLabel = session.slideUrl ? getSlideFileTypeLabel(session) : null;

                  return (
                    <div
                      key={session.id}
                      className={`rounded-[20px] border border-[#E7E5E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-2.5 ${accentClass}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#EFECE6] text-[10.5px] font-extrabold text-[#57534E]">
                            {getPresenterInitials(session.presenterName)}
                          </span>
                          <div className="min-w-0">
                            <div className="text-[13px] font-extrabold text-[#18181B] leading-snug break-words">
                              {session.presenterName}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold whitespace-nowrap ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </div>

                      <div className="rounded-xl bg-[#FAF8F5] px-3 py-2 space-y-1">
                        {realFormatted ? (
                          <>
                            <div className="flex items-center gap-1.5 flex-wrap text-xs font-extrabold text-[#18181B] tabular-nums">
                              <CheckCircle2 className="h-3.5 w-3.5 text-[#059669] shrink-0" />
                              <span>
                                Presented: {realFormatted.dateText} · {realFormatted.weekdayText}
                              </span>
                            </div>
                            {session.realDate !== session.presentationDate && (
                              <div className="text-[10.5px] font-semibold text-[#78716C]">
                                Proposed: {proposedLabel}
                              </div>
                            )}
                          </>
                        ) : (
                          <div className="flex items-center justify-between gap-2 flex-wrap">
                            <div className="text-xs font-extrabold text-[#18181B] tabular-nums">
                              {proposedFormatted
                                ? `Proposed: ${proposedFormatted.dateText} · ${proposedFormatted.weekdayText}`
                                : `Proposed: ${proposedLabel}`}
                            </div>
                            {isNextUp && (
                              <span className="rounded-full bg-[#0F766E] px-2 py-0.5 text-[9.5px] font-extrabold text-white">
                                Next Up
                              </span>
                            )}
                          </div>
                        )}

                        {(isCarried || isMissed) && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {isCarried && (
                              <span className="rounded-full bg-[#FEF3C7] border border-[#FDE68A] px-2 py-0.5 text-[9.5px] font-extrabold text-[#92400E]">
                                Carried from {session.scheduleYear}
                              </span>
                            )}
                            {isMissed && (
                              <span className="rounded-full bg-[#FEF3C7] border border-[#FDE68A] px-2 py-0.5 text-[9.5px] font-extrabold text-[#92400E]">
                                Missed Proposed Date
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        {editable ? (
                          <div className="space-y-1.5">
                            <textarea
                              rows={2}
                              maxLength={300}
                              aria-label={`Edit CME title for ${session.presenterName} (${sessionKeyLabel})`}
                              value={draftTitle}
                              onChange={(e) =>
                                setTitleDrafts((prev) => ({
                                  ...prev,
                                  [session.id]: e.target.value,
                                }))
                              }
                              placeholder="Tap to enter CME presentation title..."
                              className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-[13px] font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:bg-white focus:border-[#0F766E]"
                            />
                            {isDirty && (
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() =>
                                    setTitleDrafts((prev) =>
                                      Object.fromEntries(
                                        Object.entries(prev).filter(
                                          ([k]) => Number(k) !== session.id,
                                        ),
                                      ),
                                    )
                                  }
                                  className="min-h-[36px] inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-white px-3 py-1 text-[11px] font-extrabold text-[#57534E]"
                                >
                                  <RotateCcw className="h-3 w-3" />
                                  <span>Discard</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={isSaving}
                                  onClick={() => void handleSaveInlineTitle(session)}
                                  className="min-h-[36px] inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-3.5 py-1 text-[11px] font-extrabold text-white"
                                >
                                  {isSaving ? (
                                    <Loader2 className="h-3 w-3 animate-spin" />
                                  ) : (
                                    <Check className="h-3 w-3" />
                                  )}
                                  <span>Save Title</span>
                                </button>
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[13px] font-semibold text-[#18181B] bg-[#FAF8F5] rounded-xl px-3 py-2 leading-snug">
                            {session.cmeTitle || (
                              <span className="text-[#A8A29E] italic">Title TBD</span>
                            )}
                          </div>
                        )}

                        {session.notes && (
                          <div className="text-[11px] font-medium text-[#57534E] px-1">
                            {session.notes}
                          </div>
                        )}
                      </div>

                      <div className="space-y-2 pt-2 border-t border-[#EFECE6]">
                        {session.slideUrl && session.slideFileName && (
                          <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-[#57534E]">
                            {slideTypeLabel && (
                              <span className="shrink-0 rounded border border-[#A7F3D0] bg-[#ECFDF5] px-1.5 py-0.25 text-[9px] font-extrabold text-[#065F46]">
                                {slideTypeLabel}
                              </span>
                            )}
                            <span className="truncate">{session.slideFileName}</span>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-1.5">
                          {session.slideUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewSession(session)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1.5 text-[11px] font-extrabold text-[#065F46]"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>Preview Slides</span>
                            </button>
                          )}
                          {editable && (
                            <button
                              type="button"
                              onClick={() => setSlideManagerSession(session)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1.5 text-[11px] font-extrabold text-[#0F766E]"
                            >
                              <Upload className="h-3.5 w-3.5" />
                              <span>{session.slideUrl ? 'Change Slides' : 'Upload Slides'}</span>
                            </button>
                          )}
                          {isAdmin && !isCmeCompleted(session) && (
                            <button
                              type="button"
                              onClick={() => openEditModal(session, todayIso)}
                              className="min-h-[38px] inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3 py-1.5 text-[11px] font-extrabold text-[#0F766E]"
                            >
                              <CalendarCheck className="h-3.5 w-3.5" />
                              <span>Mark Presented</span>
                            </button>
                          )}
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => openEditModal(session, null)}
                              className="min-h-[38px] inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-white px-3 py-1.5 text-[11px] font-extrabold text-[#57534E] ml-auto"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              <span>Edit</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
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
        <SkeletonCardList count={4} srLabel="Loading CME presentation timetable..." />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-[24px] border border-rose-200 bg-rose-50/70 p-6 text-center space-y-2">
        <div className="text-sm font-extrabold text-rose-800">Unable to load CME timetable</div>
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
        {/* Row 1: Primary Controls & Admin Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select CME year"
              value={activeYear}
              onChange={(e) => {
                setActiveYear(e.target.value);
                setTitleDrafts({});
              }}
              className="min-h-[36px] rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1.5 text-xs font-extrabold text-[#18181B] outline-none focus:border-[#0F766E] cursor-pointer"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>

            {myStaffId != null && (
              <button
                type="button"
                onClick={() => setOnlyMine((prev) => !prev)}
                className={`min-h-[36px] rounded-full px-3.5 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  onlyMine
                    ? 'bg-[#0F766E] text-white shadow-2xs'
                    : 'border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                My Presentations
              </button>
            )}
          </div>

          {isAdmin && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleSyncSheet()}
                disabled={syncFromSheetMutation.isPending}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-1.5 text-xs font-extrabold text-[#0F766E] hover:bg-[#CCFBF1] transition cursor-pointer disabled:opacity-60"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncFromSheetMutation.isPending ? 'animate-spin' : ''}`}
                />
                <span>{syncFromSheetMutation.isPending ? 'Syncing...' : 'Sync Sheet'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setEditingSession(null);
                  setModalInitialRealDate(null);
                  setIsFormModalOpen(true);
                }}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-3.5 py-1.5 text-xs font-extrabold text-white shadow-xs hover:bg-stone-800 transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add CME</span>
              </button>
            </div>
          )}
        </div>

        {/* Row 2: Secondary Utility Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#EFECE6]">
          <div className="flex flex-wrap items-center gap-1.5">
            <a
              href={CME_DRIVE_TIMETABLE_SHEET_URL}
              target="_blank"
              rel="noreferrer"
              className="min-h-[32px] inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#18181B] hover:bg-[#EFECE6] transition"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#0F766E]" />
              <span className="sm:hidden">Sheet</span>
              <span className="hidden sm:inline">Timetable Sheet</span>
            </a>

            <a
              href={CME_DRIVE_SLIDES_FOLDER_URL}
              target="_blank"
              rel="noreferrer"
              className="min-h-[32px] inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#18181B] hover:bg-[#EFECE6] transition"
            >
              <FolderOpen className="w-3.5 h-3.5 text-[#0F766E]" />
              <span className="sm:hidden">Drive</span>
              <span className="hidden sm:inline">Slides Folder</span>
            </a>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
              className="min-h-[32px] inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#57534E] hover:text-[#18181B] hover:bg-[#EFECE6] transition cursor-pointer"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[#0F766E]" />
              <span>{sortOrder === 'asc' ? 'Jan → Dec' : 'Latest First'}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={filteredSessions.length === 0}
              className="min-h-[32px] inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-3 py-1 text-[11px] font-extrabold text-white shadow-xs hover:bg-[#115E59] transition cursor-pointer disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="sm:hidden">CSV</span>
              <span className="hidden sm:inline">Export CSV</span>
            </button>
          </div>
        </div>
      </div>

      {/* Next-Up & Pending Spotlight Banner */}
      {nextSession && !hasActiveFilters && (
        <div className="rounded-[20px] border border-[#99F6E4] bg-gradient-to-r from-[#F0FDFA] to-white px-4 py-3 shadow-[0_2px_10px_rgba(15,118,110,0.06)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="min-w-0 space-y-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-white">
                <Sparkles className="h-2.5 w-2.5" />
                <span>Next Up</span>
              </span>
              <span className="text-xs font-extrabold text-[#18181B] tabular-nums">
                {formatProposedDateLabel(nextSession)}
              </span>
              {stats.overdue > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode('overdue')}
                  className="rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-extrabold text-[#92400E] hover:bg-[#FDE68A]/70 cursor-pointer"
                >
                  {stats.overdue} missed proposed · View
                </button>
              )}
            </div>
            <div className="text-xs font-bold text-[#18181B] truncate">
              <span className="text-[#0F766E] font-extrabold">{nextSession.presenterName}</span>
              <span className="text-[#78716C]"> · </span>
              <span>
                {nextSession.cmeTitle || <span className="italic text-[#78716C]">Topic TBD</span>}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {nextSession.slideUrl ? (
              <button
                type="button"
                onClick={() => setPreviewSession(nextSession)}
                className="min-h-[34px] inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-white px-3 py-1 text-[11px] font-extrabold text-[#065F46] hover:bg-[#ECFDF5] cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                <span>Preview Slides</span>
              </button>
            ) : (
              canEditSession(nextSession) && (
                <button
                  type="button"
                  onClick={() => setSlideManagerSession(nextSession)}
                  className="min-h-[34px] inline-flex items-center gap-1 rounded-full border border-[#99F6E4] bg-white px-3 py-1 text-[11px] font-extrabold text-[#0F766E] hover:bg-[#F0FDFA] cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  <span>Upload Slides</span>
                </button>
              )
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => openEditModal(nextSession, todayIso)}
                className="min-h-[34px] inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-3 py-1 text-[11px] font-extrabold text-white hover:bg-[#115E59] cursor-pointer"
              >
                <CalendarCheck className="h-3.5 w-3.5" />
                <span>Mark Presented</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* 4 Clickable KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => setFilterMode('all')}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#18181B] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5 transition cursor-pointer ${
            filterMode === 'all' ? 'border-[#18181B]/50' : 'border-[#E7E5E4]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Total CME
            </p>
            <span className="shrink-0 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#18181B] tabular-nums">
              {stats.total}
            </span>
          </div>
          <p className="text-[10.5px] font-semibold text-[#78716C] truncate">
            {stats.carriedForward > 0
              ? `${activeYear} · +${stats.carriedForward} carried`
              : `${activeYear} schedule`}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode((p) => (p === 'upcoming' ? 'all' : 'upcoming'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#0F766E] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5 transition cursor-pointer ${
            filterMode === 'upcoming'
              ? 'border-[#0F766E] ring-2 ring-[#99F6E4]'
              : 'border-[#E7E5E4] hover:border-[#0F766E]/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Upcoming
            </p>
            <span className="shrink-0 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#0F766E] tabular-nums">
              {stats.upcoming}
            </span>
          </div>
          <p className="text-[10.5px] font-semibold text-[#78716C] truncate">
            {filterMode === 'upcoming'
              ? 'Filter active'
              : stats.overdue > 0
                ? `${stats.overdue} missed proposed · Tap`
                : 'Tap to filter'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode((p) => (p === 'completed' ? 'all' : 'completed'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#047857] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5 transition cursor-pointer ${
            filterMode === 'completed'
              ? 'border-[#047857] ring-2 ring-[#A7F3D0]'
              : 'border-[#E7E5E4] hover:border-[#047857]/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Presented
            </p>
            <span className="shrink-0 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#065F46] tabular-nums">
              {stats.completed}
            </span>
          </div>
          <div className="space-y-1">
            <p className="text-[10.5px] font-semibold text-[#78716C] tabular-nums truncate">
              {filterMode === 'completed' ? 'Filter active' : `${completedPct}% · Tap to filter`}
            </p>
            <div className="h-1 w-full rounded-full bg-[#EFECE6] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#059669] transition-all"
                style={{ width: `${completedPct}%` }}
              />
            </div>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode((p) => (p === 'with_slides' ? 'all' : 'with_slides'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#D97706] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-1.5 transition cursor-pointer ${
            filterMode === 'with_slides'
              ? 'border-[#D97706] ring-2 ring-[#FDE68A]'
              : 'border-[#E7E5E4] hover:border-[#D97706]/60'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Slides Uploaded
            </p>
            <span className="shrink-0 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-2.5 py-0.5 text-sm sm:text-base font-black text-[#92400E] tabular-nums">
              {stats.withSlides}
            </span>
          </div>
          <div className="space-y-1">
            <p className="text-[10.5px] font-semibold text-[#78716C] tabular-nums truncate">
              {filterMode === 'with_slides'
                ? 'Filter active'
                : `${stats.slidesPct}% · ${stats.missingSlides} missing`}
            </p>
            <div className="h-1 w-full rounded-full bg-[#EFECE6] overflow-hidden">
              <div
                className="h-full rounded-full bg-[#D97706] transition-all"
                style={{ width: `${stats.slidesPct}%` }}
              />
            </div>
          </div>
        </button>
      </div>

      {/* Search & Filter Bar */}
      {sessions.length > 0 && (
        <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-3 sm:p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-2.5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#78716C]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search presenter, CME topic, slide file, or month..."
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
              {stats.overdue > 0 && (
                <button
                  type="button"
                  onClick={() => setFilterMode((p) => (p === 'overdue' ? 'all' : 'overdue'))}
                  className={`min-h-[34px] rounded-full px-3 py-1 text-[11px] font-extrabold transition cursor-pointer ${
                    filterMode === 'overdue'
                      ? 'bg-[#B45309] text-white'
                      : 'border border-[#FDE68A] bg-[#FEF3C7] text-[#92400E] hover:bg-[#FDE68A]/70'
                  }`}
                >
                  Overdue ({stats.overdue})
                </button>
              )}

              <button
                type="button"
                onClick={() => setFilterMode((p) => (p === 'no_slides' ? 'all' : 'no_slides'))}
                className={`min-h-[34px] rounded-full px-3 py-1 text-[11px] font-extrabold transition cursor-pointer ${
                  filterMode === 'no_slides'
                    ? 'bg-[#D97706] text-white'
                    : 'border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Missing Slides ({stats.missingSlides})
              </button>

              <select
                aria-label="Filter by presenter"
                value={presenterFilter}
                onChange={(e) => setPresenterFilter(e.target.value)}
                className="min-h-[34px] max-w-full rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#18181B] outline-none focus:border-[#0F766E] cursor-pointer"
              >
                <option value="all">All Presenters ({presenterNames.length})</option>
                {presenterNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#EFECE6] text-[11px]">
            <span className="font-bold text-[#57534E] tabular-nums">
              Showing {filteredSessions.length} of {sessions.length}
              {presentedSessions.length > 0 && pendingSessions.length > 0
                ? ` · ${presentedSessions.length} presented, ${pendingSessions.length} not yet presented`
                : ''}
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 rounded-full bg-[#EFECE6] px-2.5 py-0.5 font-extrabold text-[#18181B] hover:bg-[#E7E5E4] cursor-pointer"
              >
                <X className="h-3 w-3" />
                <span>Clear filters</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Unsaved Title Edits Banner */}
      {dirtySessions.length > 0 && (
        <div className="rounded-[18px] border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-2.5 shadow-2xs flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-extrabold text-[#92400E]">
            {dirtySessions.length} unsaved CME title {dirtySessions.length === 1 ? 'edit' : 'edits'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSavingAll}
              onClick={() => setTitleDrafts({})}
              className="min-h-[34px] inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-white px-3 py-1 text-[11px] font-extrabold text-[#92400E] hover:bg-[#FEF3C7] cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Discard All</span>
            </button>
            <button
              type="button"
              disabled={isSavingAll}
              onClick={() => void handleSaveAllDirty()}
              className="min-h-[34px] inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-3.5 py-1 text-[11px] font-extrabold text-white hover:bg-[#115E59] cursor-pointer disabled:opacity-50"
            >
              {isSavingAll ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <Save className="h-3 w-3" />
              )}
              <span>Save All</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      {sessions.length === 0 ? (
        <div className="rounded-[24px] border border-[#E7E5E4] bg-white p-8 text-center space-y-3 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
          <Presentation className="mx-auto h-8 w-8 text-[#0F766E] opacity-80" />
          <div className="text-sm font-extrabold text-[#18181B]">
            No CME sessions recorded for {activeYear} yet
          </div>
          <p className="mx-auto max-w-md text-xs font-medium text-[#78716C]">
            {isAdmin
              ? 'Click "Sync Sheet" to import the timetable directly from your Google Sheet, or click "Add CME" to schedule a session.'
              : 'CME presentation dates and slides will appear here once synced or added by an admin.'}
          </p>
          {isAdmin && (
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleSyncSheet()}
                disabled={syncFromSheetMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white hover:bg-[#115E59] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${syncFromSheetMutation.isPending ? 'animate-spin' : ''}`}
                />
                <span>Sync from Google Sheet</span>
              </button>
            </div>
          )}
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="rounded-[24px] border border-[#E7E5E4] bg-white p-8 text-center space-y-2.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
          <Info className="mx-auto h-7 w-7 text-[#A8A29E]" />
          <div className="text-sm font-extrabold text-[#18181B]">
            No CME sessions match your filters
          </div>
          <button
            type="button"
            onClick={clearAllFilters}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-stone-800 cursor-pointer"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Tables (>= lg): Presented on Top, Not Yet Presented at Bottom */}
          <div className="hidden lg:block space-y-6">
            {presentedSessions.length > 0 &&
              renderDesktopSection({
                kind: 'presented',
                title: `Presented CME · ${activeYear}`,
                groups: presentedGroups,
                totalCount: presentedSessions.length,
              })}

            {pendingSessions.length > 0 &&
              renderDesktopSection({
                kind: 'pending',
                title: `Not Yet Presented · ${activeYear}`,
                groups: pendingGroups,
                totalCount: pendingSessions.length,
                overdueCount: pendingOverdueCount,
              })}
          </div>

          {/* Mobile & Tablet Stacked Cards (< lg): Presented on Top, Not Yet Presented at Bottom */}
          <div className="lg:hidden space-y-6">
            {presentedSessions.length > 0 &&
              renderMobileSection({
                kind: 'presented',
                title: `Presented CME · ${activeYear}`,
                groups: presentedGroups,
                totalCount: presentedSessions.length,
              })}

            {pendingSessions.length > 0 &&
              renderMobileSection({
                kind: 'pending',
                title: `Not Yet Presented · ${activeYear}`,
                groups: pendingGroups,
                totalCount: pendingSessions.length,
                overdueCount: pendingOverdueCount,
              })}
          </div>
        </>
      )}

      {/* Slide Upload / Pick / Link Modal */}
      <CmeSlideManagerModal
        key={`cme-mgr-${slideManagerSession?.id ?? 'none'}`}
        session={slideManagerSession}
        canEdit={slideManagerSession ? canEditSession(slideManagerSession) : false}
        isUploading={uploadSlideMutation.isPending}
        isLinking={linkSlideMutation.isPending}
        isRemoving={removeSlideMutation.isPending}
        onClose={() => setSlideManagerSession(null)}
        onUpload={(params) => uploadSlideMutation.mutateAsync(params)}
        onLink={(params) => linkSlideMutation.mutateAsync(params)}
        onRemove={(sessionId) => removeSlideMutation.mutateAsync(sessionId)}
        onPreview={(s) => setPreviewSession(s)}
      />

      {/* Slide Preview Modal */}
      <CmeSlidePreviewModal
        key={`cme-prev-${previewSession?.id ?? 'none'}`}
        session={previewSession}
        onClose={() => setPreviewSession(null)}
      />

      {/* Admin Add / Edit Session Modal */}
      <CmeSessionFormModal
        key={`cme-form-${editingSession?.id ?? 'new'}-${modalInitialRealDate ?? 'none'}-${isFormModalOpen ? 'open' : 'closed'}`}
        isOpen={isFormModalOpen}
        defaultYear={activeYearNum}
        editingSession={editingSession}
        initialRealDate={modalInitialRealDate}
        staffOptions={staffOptions}
        isSaving={createSessionMutation.isPending || updateSessionMutation.isPending}
        isDeleting={deleteSessionMutation.isPending}
        onClose={() => {
          setIsFormModalOpen(false);
          setEditingSession(null);
          setModalInitialRealDate(null);
        }}
        onSave={(data) => {
          if (data.id) {
            return updateSessionMutation.mutateAsync({
              id: data.id,
              scheduleYear: data.scheduleYear,
              presentationDate: data.presentationDate,
              proposedMonth: data.proposedMonth,
              realDate: data.realDate,
              staffId: data.staffId,
              presenterName: data.presenterName,
              cmeTitle: data.cmeTitle,
              notes: data.notes,
              status: data.status,
            });
          }
          return createSessionMutation.mutateAsync({
            scheduleYear: data.scheduleYear,
            presentationDate: data.presentationDate,
            proposedMonth: data.proposedMonth,
            realDate: data.realDate,
            staffId: data.staffId,
            presenterName: data.presenterName,
            cmeTitle: data.cmeTitle,
            notes: data.notes,
            status: data.status,
          });
        }}
        onDelete={(id) => deleteSessionMutation.mutateAsync(id)}
      />
    </div>
  );
}
