import {
  ArrowUpDown,
  Calendar,
  Check,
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
  Search,
  Upload,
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
  const [filterMode, setFilterMode] = useState<
    'all' | 'upcoming' | 'completed' | 'with_slides' | 'no_slides'
  >('all');
  const [onlyMine, setOnlyMine] = useState(false);
  const [presenterFilter, setPresenterFilter] = useState<string>('all');

  // Inline title edits keyed by session.id
  const [titleDrafts, setTitleDrafts] = useState<Record<number, string>>({});
  const [savingId, setSavingId] = useState<number | null>(null);

  // Modals
  const [slideManagerSession, setSlideManagerSession] = useState<CmeSessionRecord | null>(null);
  const [previewSession, setPreviewSession] = useState<CmeSessionRecord | null>(null);
  const [isFormModalOpen, setIsFormModalOpen] = useState(false);
  const [editingSession, setEditingSession] = useState<CmeSessionRecord | null>(null);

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

  const presenterNames = useMemo(() => {
    const set = new Set<string>();
    for (const s of sessions) {
      if (s.presenterName) set.add(s.presenterName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [sessions]);

  const filteredSessions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();

    const list = sessions.filter((s) => {
      if (onlyMine && myStaffId != null && s.staffId !== myStaffId) return false;
      if (presenterFilter !== 'all' && s.presenterName !== presenterFilter) return false;

      if (filterMode === 'upcoming' && !isCmeUpcoming(s)) {
        return false;
      }
      if (filterMode === 'completed' && !isCmeCompleted(s)) {
        return false;
      }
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
    activeYearNum,
    sortOrder,
  ]);

  const groupedByMonth = useMemo(() => {
    const groups: Array<{ monthKey: string; label: string; rows: CmeSessionRecord[] }> = [];
    const indexMap = new Map<string, number>();

    for (const row of filteredSessions) {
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
  }, [filteredSessions, activeYearNum]);

  const canEditSession = (session: CmeSessionRecord): boolean => {
    if (isAdmin) return true;
    return myStaffId != null && session.staffId === myStaffId;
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
    <div className="space-y-4 min-w-0">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[20px] border border-[#E7E5E4] bg-white px-3.5 py-2.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select CME year"
            value={activeYear}
            onChange={(e) => {
              setActiveYear(e.target.value);
              setTitleDrafts({});
            }}
            className="rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11.5px] font-extrabold text-[#18181B] outline-none focus:border-[#0F766E] cursor-pointer"
          >
            {availableYears.map((yr) => (
              <option key={yr} value={yr}>
                {yr}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'asc' ? 'desc' : 'asc'))}
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11.5px] font-extrabold text-[#57534E] hover:text-[#18181B] hover:bg-[#EFECE6] transition cursor-pointer"
          >
            <ArrowUpDown className="w-3.5 h-3.5 text-[#0F766E]" />
            <span>{sortOrder === 'asc' ? 'Jan → Dec' : 'Latest First'}</span>
          </button>

          {myStaffId != null && (
            <button
              type="button"
              onClick={() => setOnlyMine((prev) => !prev)}
              className={`rounded-full px-3 py-1 text-[11.5px] font-extrabold transition cursor-pointer ${
                onlyMine
                  ? 'bg-[#0F766E] text-white'
                  : 'border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B]'
              }`}
            >
              My Presentations
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <a
            href={CME_DRIVE_TIMETABLE_SHEET_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11.5px] font-extrabold text-[#18181B] hover:bg-[#EFECE6] transition"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-[#0F766E]" />
            <span>Timetable Sheet</span>
          </a>

          <a
            href={CME_DRIVE_SLIDES_FOLDER_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11.5px] font-extrabold text-[#18181B] hover:bg-[#EFECE6] transition"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#0F766E]" />
            <span>Slides Folder</span>
          </a>

          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => void handleSyncSheet()}
                disabled={syncFromSheetMutation.isPending}
                className="inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3 py-1 text-[11.5px] font-extrabold text-[#0F766E] hover:bg-[#CCFBF1] transition cursor-pointer disabled:opacity-60"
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
                  setIsFormModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-3.5 py-1.5 text-[11.5px] font-extrabold text-white shadow-xs hover:bg-stone-800 transition cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add CME</span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredSessions.length === 0}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-3.5 py-1.5 text-[11.5px] font-extrabold text-white shadow-xs hover:bg-[#115E59] transition cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 4 Clickable KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => setFilterMode('all')}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#18181B] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] flex items-center justify-between gap-2 transition cursor-pointer ${
            filterMode === 'all' ? 'border-[#18181B]/50' : 'border-[#E7E5E4]'
          }`}
        >
          <div>
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Total CME
            </p>
            <p className="mt-0.5 text-[10.5px] font-semibold text-[#78716C]">
              {stats.carriedForward > 0
                ? `${activeYear} · +${stats.carriedForward} carried`
                : `${activeYear} schedule`}
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-base sm:text-lg font-black text-[#18181B] tabular-nums">
            {stats.total}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode((p) => (p === 'upcoming' ? 'all' : 'upcoming'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#0F766E] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] flex items-center justify-between gap-2 transition cursor-pointer ${
            filterMode === 'upcoming'
              ? 'border-[#0F766E] ring-2 ring-[#99F6E4]'
              : 'border-[#E7E5E4] hover:border-[#0F766E]/60'
          }`}
        >
          <div>
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Upcoming
            </p>
            <p className="mt-0.5 text-[10.5px] font-semibold text-[#78716C]">
              {filterMode === 'upcoming'
                ? 'Filter active'
                : stats.overdue > 0
                  ? `${stats.overdue} missed proposed · Tap`
                  : 'Tap to filter'}
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3 py-1 text-base sm:text-lg font-black text-[#0F766E] tabular-nums">
            {stats.upcoming}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode((p) => (p === 'completed' ? 'all' : 'completed'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#047857] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] flex items-center justify-between gap-2 transition cursor-pointer ${
            filterMode === 'completed'
              ? 'border-[#047857] ring-2 ring-[#A7F3D0]'
              : 'border-[#E7E5E4] hover:border-[#047857]/60'
          }`}
        >
          <div>
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Presented
            </p>
            <p className="mt-0.5 text-[10.5px] font-semibold text-[#78716C] tabular-nums">
              {filterMode === 'completed' ? 'Filter active' : `${completedPct}% · Tap to filter`}
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-3 py-1 text-base sm:text-lg font-black text-[#065F46] tabular-nums">
            {stats.completed}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode((p) => (p === 'with_slides' ? 'all' : 'with_slides'))}
          className={`text-left rounded-[20px] border border-t-[3px] border-t-[#D97706] bg-white px-3.5 py-3 sm:p-4 shadow-[0_2px_10px_rgba(28,25,23,0.03)] flex items-center justify-between gap-2 transition cursor-pointer ${
            filterMode === 'with_slides'
              ? 'border-[#D97706] ring-2 ring-[#FDE68A]'
              : 'border-[#E7E5E4] hover:border-[#D97706]/60'
          }`}
        >
          <div>
            <p className="text-[11px] sm:text-xs font-extrabold uppercase tracking-[0.04em] text-[#57534E]">
              Slides Uploaded
            </p>
            <p className="mt-0.5 text-[10.5px] font-semibold text-[#78716C] tabular-nums">
              {filterMode === 'with_slides'
                ? 'Filter active'
                : `${stats.slidesPct}% · ${stats.missingSlides} missing`}
            </p>
          </div>
          <span className="shrink-0 rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-3 py-1 text-base sm:text-lg font-black text-[#92400E] tabular-nums">
            {stats.withSlides}
          </span>
        </button>
      </div>

      {/* Search & Filter Bar */}
      {sessions.length > 0 && (
        <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-3 sm:p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#78716C]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search presenter, CME topic, slide file, or month..."
              className="w-full rounded-full border border-[#E7E5E4] bg-[#FAF8F5] pl-8.5 pr-3 py-1.5 text-xs font-medium text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:bg-white focus:border-[#0F766E]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterMode((p) => (p === 'no_slides' ? 'all' : 'no_slides'))}
              className={`rounded-full px-3 py-1 text-[11px] font-extrabold transition cursor-pointer ${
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
              className="rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1 text-[11px] font-extrabold text-[#18181B] outline-none focus:border-[#0F766E] cursor-pointer"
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
            onClick={() => {
              setSearchQuery('');
              setFilterMode('all');
              setOnlyMine(false);
              setPresenterFilter('all');
            }}
            className="inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-4 py-1.5 text-xs font-extrabold text-white hover:bg-stone-800 cursor-pointer"
          >
            Clear Filters
          </button>
        </div>
      ) : (
        <>
          {/* Desktop Table */}
          <div className="hidden md:block rounded-[24px] border border-[#E7E5E4] bg-white shadow-[0_2px_10px_rgba(28,25,23,0.03)] overflow-hidden">
            <div className="px-4 py-3 border-b border-[#EFECE6] bg-[#FAF8F5] flex items-center justify-between gap-2">
              <h3 className="text-[11.5px] font-extrabold text-[#18181B] uppercase tracking-[0.05em] flex items-center gap-2">
                <Presentation className="w-4 h-4 text-[#0F766E]" />
                <span>CME Presentation Timetable · {activeYear}</span>
              </h3>
              <span className="text-[11px] font-bold text-[#78716C] tabular-nums">
                Showing {filteredSessions.length} of {sessions.length}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#FAF8F5] border-b border-[#E7E5E4] text-[10px] font-extrabold uppercase tracking-wider text-[#78716C]">
                    <th className="py-2.5 px-4 w-[160px]">Date</th>
                    <th className="py-2.5 px-3 w-[200px]">Presenter (MO)</th>
                    <th className="py-2.5 px-3 min-w-[240px]">CME Title / Topic</th>
                    <th className="py-2.5 px-3 w-[195px]">Presentation Slides</th>
                    <th className="py-2.5 px-4 w-[135px] text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFECE6]">
                  {groupedByMonth.map((group) => (
                    <Fragment key={group.monthKey}>
                      <tr
                        className={
                          group.monthKey === 'carried-forward'
                            ? 'bg-[#FEF3C7]/60'
                            : 'bg-[#FAF8F5]/75'
                        }
                      >
                        <td
                          colSpan={5}
                          className={`py-1.5 px-4 text-[10.5px] font-extrabold uppercase tracking-[0.06em] border-y border-[#EFECE6] ${
                            group.monthKey === 'carried-forward'
                              ? 'text-[#92400E]'
                              : 'text-[#0F766E]'
                          }`}
                        >
                          <div className="flex items-center justify-between">
                            <span className="inline-flex items-center gap-1.5">
                              <Calendar className="h-3 w-3" />
                              {group.label}
                            </span>
                            <span className="text-[#78716C] tabular-nums">
                              {group.rows.length} {group.rows.length === 1 ? 'session' : 'sessions'}
                            </span>
                          </div>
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

                        return (
                          <tr
                            key={session.id}
                            className={`transition ${
                              isNextUp
                                ? 'bg-[#F0FDFA]/60'
                                : isDirty
                                  ? 'bg-[#FFFBEB]/40'
                                  : 'hover:bg-[#FAF8F5]/60'
                            }`}
                          >
                            <td className="py-2.5 px-4 align-top">
                              {realFormatted ? (
                                <div className="space-y-0.5">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-xs font-extrabold text-[#18181B] tabular-nums">
                                      {realFormatted.dateText}
                                    </span>
                                    <span className="rounded-full bg-[#ECFDF5] border border-[#A7F3D0] px-1.5 py-0.25 text-[9px] font-extrabold text-[#065F46]">
                                      Presented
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
                                      {proposedFormatted
                                        ? proposedFormatted.dateText
                                        : proposedLabel}
                                    </span>
                                    {isNextUp && (
                                      <span className="rounded-full bg-[#0F766E] px-1.5 py-0.25 text-[9px] font-extrabold text-white">
                                        Next
                                      </span>
                                    )}
                                  </div>
                                  {proposedFormatted && (
                                    <div className="text-[10px] font-semibold text-[#78716C]">
                                      {proposedFormatted.weekdayText} · Proposed
                                    </div>
                                  )}
                                  {!proposedFormatted && (
                                    <div className="text-[10px] font-semibold text-[#78716C]">
                                      Proposed Month
                                    </div>
                                  )}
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
                                </div>
                              )}
                            </td>

                            <td className="py-2.5 px-3 align-top">
                              <div className="text-xs font-extrabold text-[#18181B]">
                                {session.presenterName}
                              </div>
                              {session.notes && (
                                <div className="mt-0.5 text-[10px] font-medium text-[#78716C]">
                                  {session.notes}
                                </div>
                              )}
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
                                      }
                                    }}
                                    placeholder="Enter CME presentation title..."
                                    className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-1.5 text-xs font-semibold text-[#18181B] placeholder:text-[#A8A29E] outline-none focus:bg-white focus:border-[#0F766E]"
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
                                        className="rounded-full border border-[#E7E5E4] bg-white p-1 text-[#78716C] cursor-pointer"
                                        title="Discard"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isSaving}
                                        onClick={() => void handleSaveInlineTitle(session)}
                                        className="inline-flex items-center gap-1 rounded-full bg-[#0F766E] px-2.5 py-1 text-[10px] font-extrabold text-white cursor-pointer"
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
                                <div className="text-xs font-semibold text-[#18181B]">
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
                                    className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[10.5px] font-extrabold text-[#065F46] hover:bg-[#D1FAE5] cursor-pointer"
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>Preview</span>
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
                                  className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${badge.className}`}
                                >
                                  {badge.label}
                                </span>
                                {isAdmin && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingSession(session);
                                      setIsFormModalOpen(true);
                                    }}
                                    title="Edit session"
                                    aria-label={`Edit CME session ${session.id}`}
                                    className="rounded-full border border-[#E7E5E4] bg-white p-1 text-[#78716C] hover:text-[#18181B] cursor-pointer"
                                  >
                                    <Edit3 className="h-3 w-3" />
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

          {/* Mobile Stacked Cards */}
          <div className="md:hidden space-y-3">
            {groupedByMonth.map((group) => (
              <div key={group.monthKey} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className="inline-flex items-center gap-1.5 text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#0F766E]">
                    <Calendar className="h-3 w-3" />
                    {group.label}
                  </span>
                  <span className="text-[10.5px] font-bold text-[#78716C] tabular-nums">
                    {group.rows.length} {group.rows.length === 1 ? 'session' : 'sessions'}
                  </span>
                </div>

                {group.rows.map((session) => {
                  const editable = canEditSession(session);
                  const draftTitle = titleDrafts[session.id] ?? session.cmeTitle;
                  const isDirty =
                    titleDrafts[session.id] !== undefined &&
                    draftTitle.trim() !== session.cmeTitle.trim();
                  const isSaving = savingId === session.id;
                  const isMissed = isCmeMissedProposedDate(session, todayIso);
                  const isCarried = isCmeCarriedForward(session, activeYearNum);
                  const proposedLabel = formatProposedDateLabel(session);
                  const realFormatted = session.realDate
                    ? formatDisplayDate(session.realDate)
                    : null;
                  const proposedFormatted = session.presentationDate
                    ? formatDisplayDate(session.presentationDate)
                    : null;
                  const badge = getEffectiveStatusBadge(session, todayIso, activeYearNum);

                  return (
                    <div
                      key={session.id}
                      className="rounded-[20px] border border-[#E7E5E4] bg-white p-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-extrabold text-[#18181B] tabular-nums">
                            {realFormatted
                              ? `Presented: ${realFormatted.dateText} · ${realFormatted.weekdayText}`
                              : proposedFormatted
                                ? `Proposed: ${proposedFormatted.dateText} · ${proposedFormatted.weekdayText}`
                                : `Proposed: ${proposedLabel}`}
                          </div>
                          {realFormatted && session.realDate !== session.presentationDate && (
                            <div className="text-[10px] font-semibold text-[#78716C]">
                              Proposed: {proposedLabel}
                            </div>
                          )}
                          {(isCarried || isMissed) && (
                            <div className="flex flex-wrap gap-1 mt-0.5">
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
                          <div className="text-xs font-extrabold text-[#0F766E] mt-0.5">
                            {session.presenterName}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSession(session);
                                setIsFormModalOpen(true);
                              }}
                              className="rounded-full border border-[#E7E5E4] bg-white p-1 text-[#78716C]"
                            >
                              <Edit3 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>

                      {editable ? (
                        <div className="flex items-center gap-1.5">
                          <input
                            type="text"
                            maxLength={300}
                            value={draftTitle}
                            onChange={(e) =>
                              setTitleDrafts((prev) => ({
                                ...prev,
                                [session.id]: e.target.value,
                              }))
                            }
                            placeholder="CME title / topic..."
                            className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-1.5 text-xs font-semibold text-[#18181B] outline-none focus:bg-white focus:border-[#0F766E]"
                          />
                          {isDirty && (
                            <button
                              type="button"
                              disabled={isSaving}
                              onClick={() => void handleSaveInlineTitle(session)}
                              className="shrink-0 rounded-full bg-[#0F766E] px-3 py-1.5 text-[10.5px] font-extrabold text-white"
                            >
                              Save
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="text-xs font-semibold text-[#18181B] bg-[#FAF8F5] rounded-xl px-3 py-2">
                          {session.cmeTitle || (
                            <span className="text-[#A8A29E] italic">Title TBD</span>
                          )}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#EFECE6]">
                        {session.slideUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewSession(session)}
                            className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[#ECFDF5] px-2.5 py-1 text-[10.5px] font-extrabold text-[#065F46]"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Preview Slides</span>
                          </button>
                        )}
                        {editable && (
                          <button
                            type="button"
                            onClick={() => setSlideManagerSession(session)}
                            className="inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-1 text-[10.5px] font-extrabold text-[#0F766E]"
                          >
                            <Upload className="h-3 w-3" />
                            <span>
                              {session.slideUrl ? 'Change Slides' : 'Upload / Link Slides'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ))}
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
        key={`cme-form-${editingSession?.id ?? 'new'}-${isFormModalOpen ? 'open' : 'closed'}`}
        isOpen={isFormModalOpen}
        defaultYear={activeYearNum}
        editingSession={editingSession}
        staffOptions={staffOptions}
        isSaving={createSessionMutation.isPending || updateSessionMutation.isPending}
        isDeleting={deleteSessionMutation.isPending}
        onClose={() => {
          setIsFormModalOpen(false);
          setEditingSession(null);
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
