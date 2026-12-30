import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  HelpCircle,
  MoreHorizontal,
  RefreshCw,
  RotateCw,
  ShieldAlert,
  Unlock,
  UserCheck,
  X,
} from 'lucide-react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { isAdminPtpoUser, isEpUser, useAuth } from '@/platform/auth';
import { queryKeys } from '@/platform/query';
import type { Json } from '@/platform/supabase/database.types';
import {
  APP_TIMEZONE,
  FIRST_NATIVE_ROSTER_PERIOD,
  formatDateDmy,
  formatRosterPeriodLabel,
  getMalaysiaYearMonth,
  isValidRosterYearMonth,
  writeSessionRosterPeriod,
} from '@/shared/dates';
import {
  getShiftToneClasses,
  MonthYearWheelModal,
  type SharedTallyThresholds,
  SkeletonRosterWorkspace,
  stripShiftModifiers,
  SurfaceCard,
  useIsMobileViewport,
  useToast,
} from '@/shared/ui';
import { rosterRouteParamsSchema } from '@/shared/validation';
import { AmendmentHistoryList } from '../components/AmendmentHistoryList';
import { AmendRosterModal } from '../components/AmendRosterModal';
import { CloseReconcileModal } from '../components/CloseReconcileModal';
import { RosterCalendarView } from '../components/RosterCalendarView';
import { RosterExportModal } from '../components/RosterExportModal';
import { RosterGrid, RosterLegendItems } from '../components/RosterGrid';
import { RosterIssuesPanel } from '../components/RosterIssuesPanel';
import { RosterSnapshotBar } from '../components/RosterSnapshotBar';
import { RosterTallyTables, type MemberGoffSummary } from '../components/RosterTallyTables';
import { ShiftPickerModal } from '../components/ShiftPickerModal';
import { TelegramNotifyModal } from '../components/TelegramNotifyModal';
import {
  type DraftAssignmentRow,
  type PlannedAssignmentRow,
  type ShiftSemanticRow,
  type StaffingThresholdRow,
  useAmendmentEventsQuery,
  useAllRosterPeriodsQuery,
  useBatchSaveDraftAssignmentsMutation,
  useBatchUpsertEpAssignmentsMutation,
  useDeleteDraftAssignmentMutation,
  useDeleteGoffOpeningBalanceMutation,
  useDraftAssignmentsQuery,
  useGhkaOpeningBalancesQuery,
  useGoffLedgerQuery,
  usePeriodShiftRequestsQuery,
  usePlannedAssignmentsQuery,
  usePreviousPeriodRosterQuery,
  usePriorPeriodsHistoryQuery,
  usePublicHolidaysQuery,
  usePublishRosterMutation,
  usePublishedPhAssignmentsQuery,
  useRosterEpAssignmentsQuery,
  useRosterPeriodQuery,
  useRosterStaffQuery,
  useRuleVersionQuery,
  useShiftDefinitionsQuery,
  useShiftSemanticsQuery,
  useStaffingThresholdsQuery,
  useSubmitAmendmentMutation,
  useUpdateRosterPeriodMemoMutation,
  useUpdateRuleVersionMutation,
  useUpdateStaffingThresholdsMutation,
  useUpsertDraftAssignmentMutation,
  useUpsertEpAssignmentMutation,
  useUpsertGoffOpeningBalanceMutation,
} from '../data/rosterQueries';
import { computeCurrentAssignments } from '../domain/amendments';
import { computeAutoExtendedUpdates } from '../domain/extendedShifts';
import { computeLiveGhkaByStaff } from '../domain/ghkaLive';
import {
  computePeriodGoffPosition,
  computePriorPeriodGoffActivity,
  detectOffDisplacementGoffAccruals,
  GOFF_ROLLOVER_START_DATE,
  type PeriodGoffBreakdown,
  type PriorPeriodGoffActivity,
} from '../domain/goff';
import { enrichSparseRosterForDisplay } from '../domain/prototypeFallback';
import { evaluateRosterRules, getDatesInRange } from '../domain/rulesEngine';
import { normalizeShiftCode } from '../domain/semantics';
import {
  buildStaffingThresholdInputsFromTally,
  deriveTallyThresholds,
  reconcileStaffingThresholds,
} from '../domain/thresholds';
import {
  sortStaffByWorkMode,
  type Assignment,
  type GoffDetailItem,
  type PublicHolidayEntry,
  type RosterIssue,
  type RosterOperationalViewMode,
  type RosterPeriod,
  type StaffRosterIdentity,
  type StaffingThreshold,
  isStaffInServiceDuringPeriod,
  isStaffInServiceOnDate,
  type VersionedRuleConfiguration,
} from '../domain/types';

const PALETTE_CODES = [
  'AM',
  'PM',
  'ON1',
  'ON2',
  'PN',
  'OFF',
  'GOFF',
  'AL',
  'MC',
  'EL',
  'HKA',
  'GHKA',
  'COURSE',
  'MEDSB',
  'OH',
  'COURT',
] as const;

type CellHistoryDelta = {
  staffId: number;
  dutyDate: string;
  prevCode?: string;
  nextCode?: string;
  prevPendingHadKey?: boolean;
  prevPendingValue?: string;
  nextPendingValue?: string;
};

type EditHistoryStep = {
  kind: 'persisted' | 'staged';
  changes: CellHistoryDelta[];
};

const MAX_EDIT_HISTORY = 50;

export function RosterPeriodRoute() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useParams();
  const parsed = rosterRouteParamsSchema.safeParse(params);
  const isPeriodValid = parsed.success && isValidRosterYearMonth(parsed.data.yyyy, parsed.data.mm);
  const yyyy = isPeriodValid && parsed.success ? parsed.data.yyyy : FIRST_NATIVE_ROSTER_PERIOD.year;
  const mm = isPeriodValid && parsed.success ? parsed.data.mm : FIRST_NATIVE_ROSTER_PERIOD.month;
  const periodLabel = formatRosterPeriodLabel(yyyy, mm);

  const { user } = useAuth();
  const queryClient = useQueryClient();
  const showToast = useToast();
  const [isRefreshing, setIsRefreshing] = useState(false);
  const isMobileViewport = useIsMobileViewport(1023);
  const isOwner = user?.role === 'owner';
  const isPtpoAdmin = isAdminPtpoUser(user);
  const isEp = isEpUser(user);
  const isRestrictedToCurrentAndPast = !isOwner && (isPtpoAdmin || isEp);
  const currentMalaysiaPeriod = getMalaysiaYearMonth(new Date());
  const isFuturePeriod =
    Number(yyyy) > Number(currentMalaysiaPeriod.year) ||
    (Number(yyyy) === Number(currentMalaysiaPeriod.year) &&
      Number(mm) > Number(currentMalaysiaPeriod.month));
  const canExportRoster = isOwner || isPtpoAdmin || (isEp && !isFuturePeriod);
  const allowMoOnlyExport = isOwner || isPtpoAdmin || !isEp;
  const isAtMaxAllowedMonth =
    isRestrictedToCurrentAndPast &&
    (Number(yyyy) > Number(currentMalaysiaPeriod.year) ||
      (Number(yyyy) === Number(currentMalaysiaPeriod.year) &&
        Number(mm) >= Number(currentMalaysiaPeriod.month)));

  useEffect(() => {
    if (isRestrictedToCurrentAndPast && isFuturePeriod) {
      writeSessionRosterPeriod(currentMalaysiaPeriod.year, currentMalaysiaPeriod.month);
      navigate(`/rosters/${currentMalaysiaPeriod.year}/${currentMalaysiaPeriod.month}`, {
        replace: true,
      });
    }
  }, [
    isRestrictedToCurrentAndPast,
    isFuturePeriod,
    currentMalaysiaPeriod.year,
    currentMalaysiaPeriod.month,
    navigate,
  ]);

  const [viewMode, setViewMode] = useState<RosterOperationalViewMode>('current');
  const [viewFormatOverride, setViewFormatOverride] = useState<'calendar' | 'table' | null>(null);
  const viewFormat: 'calendar' | 'table' =
    viewFormatOverride ?? (isPtpoAdmin || isEp ? 'calendar' : 'table');
  const setViewFormat = setViewFormatOverride;
  const [isTableEditEnabled, setIsTableEditEnabled] = useState(false);
  const [rosterEditMode, setRosterEditMode] = useState<'normal' | 'fast' | 'standby' | 'extended'>(
    'normal',
  );
  const [quickPaintCode, setQuickPaintCode] = useState<string | null>(null);
  const [fastAnchor, setFastAnchor] = useState<{ staffIdx: number; dateIdx: number } | null>(null);
  const [fastFocus, setFastFocus] = useState<{ staffIdx: number; dateIdx: number } | null>(null);
  const [pendingFastEdits, setPendingFastEdits] = useState<Record<string, string>>({});
  const [isFastPaletteModalOpen, setIsFastPaletteModalOpen] = useState(false);
  const [editUndoStack, setEditUndoStack] = useState<EditHistoryStep[]>([]);
  const [editRedoStack, setEditRedoStack] = useState<EditHistoryStep[]>([]);
  const periodHistoryKey = `${yyyy}-${mm}`;
  const [prevPeriodHistoryKey, setPrevPeriodHistoryKey] = useState(periodHistoryKey);
  if (prevPeriodHistoryKey !== periodHistoryKey) {
    setPrevPeriodHistoryKey(periodHistoryKey);
    setEditUndoStack([]);
    setEditRedoStack([]);
  }
  const [isMonthWheelOpen, setIsMonthWheelOpen] = useState(false);
  const [isRotatedOverlayOpen, setIsRotatedOverlayOpen] = useState(false);
  const [isMobileActionsOpen, setIsMobileActionsOpen] = useState(false);
  const [isMobileLegendOpen, setIsMobileLegendOpen] = useState(false);
  const [onlyMyRow, setOnlyMyRow] = useState(false);
  const rosterGridScrollRef = useRef<HTMLDivElement | null>(null);

  // Modal control states
  const [isPdfExportModalOpen, setIsPdfExportModalOpen] = useState(false);
  const [isBroadcastTelegramOpen, setIsBroadcastTelegramOpen] = useState(false);
  const [isAmendModalOpen, setIsAmendModalOpen] = useState(false);
  const [isCloseModalOpen, setIsCloseModalOpen] = useState(false);
  const [amendModalPrefill, setAmendModalPrefill] = useState<{
    staffId?: number;
    date?: string;
    shiftCode?: string;
  } | null>(null);

  // Selected cell for draft editing
  const [selectedCell, setSelectedCell] = useState<{
    staff: StaffRosterIdentity;
    date: string;
    currentCode?: string;
    initialNote?: string;
  } | null>(null);

  // Listen for Mobile App Header PDF Export Icon trigger & URL query actions
  useEffect(() => {
    const onOpenPdf = () => {
      if (canExportRoster) setIsPdfExportModalOpen(true);
    };
    window.addEventListener('resq:open-roster-pdf', onOpenPdf);
    return () => window.removeEventListener('resq:open-roster-pdf', onOpenPdf);
  }, [canExportRoster]);

  useEffect(() => {
    const action = searchParams.get('action');
    if (!action) return;
    queueMicrotask(() => {
      if (action === 'export' && canExportRoster) {
        setIsPdfExportModalOpen(true);
      } else if (action === 'close' && isOwner) {
        setIsCloseModalOpen(true);
      }
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    });
  }, [searchParams, setSearchParams, isOwner, canExportRoster]);

  // Queries
  const { data: periodRow, isLoading: isPeriodLoading } = useRosterPeriodQuery(yyyy, mm);
  const {
    data: staffList = [],
    isLoading: isStaffLoading,
    isFetching: isStaffFetching = false,
    refetch: refetchStaffList,
  } = useRosterStaffQuery();
  const { data: rawShiftDefinitions = [] } = useShiftDefinitionsQuery();
  const shiftDefinitions = useMemo(() => {
    if (rawShiftDefinitions.some((s) => s.code.toUpperCase() === 'MEDSB')) {
      return rawShiftDefinitions;
    }
    return [
      ...rawShiftDefinitions,
      {
        code: 'MEDSB',
        label: 'Medical Standby',
        short_label: 'MEDSB',
        color_token: 'amber',
        duration_hours: 12,
        start_time: null,
        end_time: null,
        is_active: true,
        sort_order: 55,
        created_at: '',
        updated_at: '',
      },
    ];
  }, [rawShiftDefinitions]);
  const { data: shiftSemanticsRows = [] } = useShiftSemanticsQuery();
  const { data: ruleVersionRow } = useRuleVersionQuery(periodRow?.active_rule_version_id);
  const { data: thresholdsRows = [] } = useStaffingThresholdsQuery(ruleVersionRow?.id);
  const { data: draftAssignmentRows = [] } = useDraftAssignmentsQuery(periodRow?.id);
  const { data: plannedAssignmentRows = [], isLoading: isPlannedLoading } =
    usePlannedAssignmentsQuery(periodRow?.id);
  const { data: amendmentEvents = [], isLoading: isAmendmentsLoading } = useAmendmentEventsQuery(
    periodRow?.id,
  );
  const { data: publicHolidays = [] } = usePublicHolidaysQuery();
  const { data: epAssignments = [] } = useRosterEpAssignmentsQuery(periodRow?.id);
  const { data: allRosterPeriods = [] } = useAllRosterPeriodsQuery();
  const { data: prevPeriodRoster } = usePreviousPeriodRosterQuery(yyyy, mm);
  const { data: priorPeriodsHistory = [] } = usePriorPeriodsHistoryQuery(
    `${yyyy}-${mm}-01`,
    allRosterPeriods,
  );
  const { data: goffLedgerEntries = [] } = useGoffLedgerQuery();
  const { data: ghkaOpeningBalancesRaw = [] } = useGhkaOpeningBalancesQuery(isOwner);
  const { data: publishedPhAssignmentsRaw = [] } = usePublishedPhAssignmentsQuery(isOwner);

  // Mutations
  const periodId = periodRow?.id ?? 0;
  const periodMeta = useMemo(
    () => ({ year: yyyy, month: mm, ruleVersionId: ruleVersionRow?.id }),
    [yyyy, mm, ruleVersionRow?.id],
  );
  const upsertMutation = useUpsertDraftAssignmentMutation(periodId, periodMeta);
  const deleteMutation = useDeleteDraftAssignmentMutation(periodId, periodMeta);
  const batchSaveDraftMutation = useBatchSaveDraftAssignmentsMutation(periodId, periodMeta);
  const upsertEpMutation = useUpsertEpAssignmentMutation(periodId);
  const batchUpsertEpMutation = useBatchUpsertEpAssignmentsMutation(periodId);
  const publishMutation = usePublishRosterMutation(periodId);
  const submitAmendmentMutation = useSubmitAmendmentMutation(periodId);
  const updateMemoMutation = useUpdateRosterPeriodMemoMutation(periodId, periodMeta);
  const updateRuleVersionMutation = useUpdateRuleVersionMutation();
  const updateStaffingThresholdsMutation = useUpdateStaffingThresholdsMutation(
    ruleVersionRow?.id ?? 1,
  );
  const upsertGoffBaselineMutation = useUpsertGoffOpeningBalanceMutation(periodId, periodMeta);
  const deleteGoffBaselineMutation = useDeleteGoffOpeningBalanceMutation(periodId, periodMeta);

  const mappedThresholdsRows = useMemo<StaffingThreshold[]>(
    () =>
      thresholdsRows.map((t: StaffingThresholdRow) => ({
        dayType: t.day_type as 'weekday' | 'weekend' | 'holiday',
        shiftBucket: t.shift_bucket as 'am' | 'pm' | 'night' | 'total',
        minStaff: t.min_staff,
        targetStaff: t.target_staff,
      })),
    [thresholdsRows],
  );

  const syncedTallyThresholds = useMemo<SharedTallyThresholds>(() => {
    const rawConfig = (ruleVersionRow?.config as Record<string, unknown> | undefined) ?? {};
    return deriveTallyThresholds(mappedThresholdsRows, rawConfig);
  }, [ruleVersionRow, mappedThresholdsRows]);

  // Admin monthly memo local draft state
  const serverMemo = periodRow?.admin_memo ?? '';
  const memoSyncKey = `${yyyy}-${mm}:${serverMemo}`;
  const [prevMemoSyncKey, setPrevMemoSyncKey] = useState(memoSyncKey);
  const [adminMemoDraft, setAdminMemoDraft] = useState(serverMemo);
  if (prevMemoSyncKey !== memoSyncKey) {
    setPrevMemoSyncKey(memoSyncKey);
    setAdminMemoDraft(serverMemo);
  }
  const isMemoDirty = adminMemoDraft.trim() !== serverMemo.trim();

  const handleMonthChange = (newYyyy: string, newMm: string) => {
    writeSessionRosterPeriod(newYyyy, newMm);
    navigate(`/rosters/${newYyyy}/${newMm}`);
  };

  const handlePrevMonth = () => {
    const curDate = new Date(parseInt(yyyy, 10), parseInt(mm, 10) - 1, 1);
    curDate.setMonth(curDate.getMonth() - 1);
    const prevY = String(curDate.getFullYear());
    const prevM = String(curDate.getMonth() + 1).padStart(2, '0');
    handleMonthChange(prevY, prevM);
  };

  const handleNextMonth = () => {
    if (isAtMaxAllowedMonth) {
      return;
    }
    const curDate = new Date(parseInt(yyyy, 10), parseInt(mm, 10) - 1, 1);
    curDate.setMonth(curDate.getMonth() + 1);
    const nextY = String(curDate.getFullYear());
    const nextM = String(curDate.getMonth() + 1).padStart(2, '0');
    handleMonthChange(nextY, nextM);
  };

  // Compute period dates
  const periodDates = useMemo(() => {
    const lastDayOfMonth = new Date(Date.UTC(parseInt(yyyy, 10), parseInt(mm, 10), 0)).getUTCDate();
    const startDate = `${yyyy}-${mm}-01`;
    const endDate = `${yyyy}-${mm}-${String(lastDayOfMonth).padStart(2, '0')}`;
    return getDatesInRange(startDate, endDate);
  }, [yyyy, mm]);

  const { data: periodShiftRequests = [] } = usePeriodShiftRequestsQuery(
    periodDates[0],
    periodDates[periodDates.length - 1],
  );

  // Construct explicit draft assignments and auto-honor pending requests
  const explicitDraftAssignmentKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const r of draftAssignmentRows) {
      keys.add(`${r.staff_id}:${r.duty_date}`);
    }
    return keys;
  }, [draftAssignmentRows]);

  const draftAssignments: Assignment[] = useMemo(() => {
    const explicit: Assignment[] = draftAssignmentRows.map((r: DraftAssignmentRow) => ({
      staffId: r.staff_id,
      dutyDate: r.duty_date,
      shiftCode: r.shift_code,
      note: r.cell_note ?? undefined,
    }));

    if (periodShiftRequests.length === 0) {
      return explicit;
    }

    const staffById = new Map(staffList.map((s) => [s.id, s]));
    const seen = new Set(explicitDraftAssignmentKeys);
    const merged = [...explicit];

    for (const req of periodShiftRequests) {
      if (req.staff_id == null || !req.date || !req.request) continue;
      const staffId = Number(req.staff_id);
      if (!Number.isFinite(staffId)) continue;
      const key = `${staffId}:${req.date}`;
      if (seen.has(key)) continue;

      const staff = staffById.get(staffId);
      if (staff && !isStaffInServiceOnDate(staff, req.date)) continue;

      seen.add(key);
      merged.push({
        staffId,
        dutyDate: req.date,
        shiftCode: req.request.toUpperCase().trim(),
      });
    }

    return merged;
  }, [draftAssignmentRows, explicitDraftAssignmentKeys, periodShiftRequests, staffList]);

  // Construct planned assignments (frozen at publication)
  const plannedAssignments: Assignment[] = useMemo(() => {
    return plannedAssignmentRows.map((r: PlannedAssignmentRow) => ({
      staffId: r.staff_id,
      dutyDate: r.duty_date,
      shiftCode: r.shift_code,
      note: r.cell_note ?? undefined,
    }));
  }, [plannedAssignmentRows]);

  // Construct current assignments (planned + active amendments)
  const currentAssignments: Assignment[] = useMemo(() => {
    if (periodRow?.status === 'draft' || !periodRow) {
      return draftAssignments;
    }
    return computeCurrentAssignments(plannedAssignments, amendmentEvents);
  }, [periodRow, draftAssignments, plannedAssignments, amendmentEvents]);

  // Determine active assignments based on operational view mode
  const activeAssignments: Assignment[] = useMemo(() => {
    if (periodRow?.status === 'draft' || !periodRow) {
      return draftAssignments;
    }
    if (viewMode === 'planned') {
      return plannedAssignments;
    }
    return currentAssignments;
  }, [periodRow, draftAssignments, plannedAssignments, currentAssignments, viewMode]);

  const periodStaffList = useMemo(() => {
    const periodStart = periodDates[0];
    const periodEnd = periodDates[periodDates.length - 1];
    if (!periodStart || !periodEnd) return staffList;
    const assignedStaffIds = new Set(activeAssignments.map((a) => a.staffId));
    return staffList.filter(
      (s) =>
        (s.active !== false && isStaffInServiceDuringPeriod(s, periodStart, periodEnd)) ||
        assignedStaffIds.has(s.id),
    );
  }, [staffList, periodDates, activeAssignments]);

  const lastRefetchedMissingStaffKeyRef = useRef<string>('');
  useEffect(() => {
    if (isStaffLoading || isStaffFetching || typeof refetchStaffList !== 'function') return;
    const knownIds = new Set(staffList.map((s) => s.id));
    const missingIds = Array.from(
      new Set(
        activeAssignments
          .map((a) => a.staffId)
          .filter((id) => Number.isFinite(id) && id > 0 && !knownIds.has(id)),
      ),
    ).sort((a, b) => a - b);

    if (missingIds.length === 0) {
      lastRefetchedMissingStaffKeyRef.current = '';
      return;
    }

    const missingKey = missingIds.join(',');
    if (missingKey === lastRefetchedMissingStaffKeyRef.current) return;
    lastRefetchedMissingStaffKeyRef.current = missingKey;
    void refetchStaffList();
  }, [activeAssignments, staffList, isStaffLoading, isStaffFetching, refetchStaffList]);

  const moStaffList = useMemo(
    () =>
      sortStaffByWorkMode(
        periodStaffList.filter(
          (s) =>
            !/^(EP|PTPO)-/i.test(s.staffCode) &&
            !/\bADMIN-PTPO\b/i.test(s.staffGroup ?? '') &&
            !(s.staffGroup ?? '').toLowerCase().startsWith('ep |'),
        ),
      ),
    [periodStaffList],
  );

  const epStaffList = useMemo(
    () =>
      periodStaffList.filter(
        (s) =>
          /^EP-/i.test(s.staffCode) || (s.staffGroup ?? '').toLowerCase().includes('physician'),
      ),
    [periodStaffList],
  );

  const calendarStaffList = useMemo(() => {
    const byId = new Map<number, StaffRosterIdentity>();
    for (const s of [...moStaffList, ...epStaffList, ...periodStaffList]) {
      if (!byId.has(s.id)) {
        byId.set(s.id, s);
      }
    }
    return Array.from(byId.values());
  }, [moStaffList, epStaffList, periodStaffList]);

  const enrichedDisplay = useMemo(
    () =>
      enrichSparseRosterForDisplay(
        moStaffList,
        activeAssignments,
        periodDates,
        periodShiftRequests,
      ),
    [moStaffList, activeAssignments, periodDates, periodShiftRequests],
  );

  const amendedCellKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const ev of amendmentEvents) {
      if (ev.status !== 'active') continue;
      for (const line of ev.lines) {
        keys.add(`${line.staffId}:${line.dutyDate}`);
      }
    }
    return keys;
  }, [amendmentEvents]);

  // Construct rule configuration
  const ruleConfig: VersionedRuleConfiguration = useMemo(() => {
    const rawConfig = (ruleVersionRow?.config as Record<string, unknown>) ?? {};
    return {
      schemaVersion: Number(rawConfig.schema_version ?? 1),
      weeklyOffPolicy: (rawConfig.weekly_off_policy as 'policy_a' | 'policy_b') ?? 'policy_b',
      maxConsecutiveDays: Number(rawConfig.max_consecutive_days ?? 6),
      consecutiveWarningThreshold: Number(rawConfig.consecutive_warning_threshold ?? 7),
      nightQualifyingCodes: (rawConfig.night_qualifying_codes as string[]) ?? [
        'ON',
        'ON1',
        'ON2',
        'PN',
        'NIGHT',
      ],
      nightSequencePatterns: (rawConfig.night_sequence_patterns as string[][]) ?? [
        ['ON1', 'ON2', 'PN'],
        ['ON1', 'PN'],
        ['ON', 'PN'],
        ['NIGHT', 'PN'],
      ],
      requestDailyOffLimit: Number(rawConfig.request_daily_off_limit ?? 3),
      requestMonthlyLimit: Number(rawConfig.request_monthly_limit ?? 10),
      requestWeekendLimit: Number(rawConfig.request_weekend_limit ?? 4),
      minRestHoursAfterNight: Number(rawConfig.min_rest_hours_after_night ?? 24),
      staffingThresholds: reconcileStaffingThresholds(mappedThresholdsRows, rawConfig),
      semantics: shiftSemanticsRows.map((s: ShiftSemanticRow) => ({
        shiftCode: s.shift_code,
        semanticClass: s.semantic_class as 'worked' | 'transparent' | 'reset' | 'unknown',
        providesCoverage: s.provides_coverage,
        nightPolicyBQualifying: s.night_policy_b_qualifying,
        displacesOffEarnsGoff: s.displaces_off_earns_goff,
      })),
    };
  }, [ruleVersionRow, mappedThresholdsRows, shiftSemanticsRows]);

  const domainPeriod: RosterPeriod = useMemo(() => {
    return {
      id: periodRow?.id ?? 1,
      periodStart: `${yyyy}-${mm}-01`,
      periodEnd: periodDates[periodDates.length - 1] ?? `${yyyy}-${mm}-31`,
      status: (periodRow?.status as 'draft' | 'published' | 'amended' | 'closed') ?? 'draft',
      revision: periodRow?.revision ?? 0,
      activeRuleVersionId: ruleVersionRow?.id,
    };
  }, [periodRow, yyyy, mm, periodDates, ruleVersionRow]);

  // Previous month deserved GOFF baseline (auto carry-forward from last month's roster rules)
  const previousMonthLabel = useMemo(() => {
    if (!prevPeriodRoster?.periodStart) return undefined;
    const [py, pm] = prevPeriodRoster.periodStart.split('-');
    return py && pm ? formatRosterPeriodLabel(py, pm) : undefined;
  }, [prevPeriodRoster]);

  const priorGoffActivitiesByStaff = useMemo(() => {
    const map = new Map<number, PriorPeriodGoffActivity[]>();
    if (moStaffList.length === 0) {
      return map;
    }

    const orderedPriorSnapshots =
      priorPeriodsHistory.length > 0
        ? priorPeriodsHistory
        : prevPeriodRoster?.periodStart &&
            prevPeriodRoster.periodStart >= GOFF_ROLLOVER_START_DATE &&
            prevPeriodRoster.periodEnd &&
            prevPeriodRoster.assignments.length > 0
          ? [
              {
                periodId: prevPeriodRoster.periodId,
                periodStart: prevPeriodRoster.periodStart,
                periodEnd: prevPeriodRoster.periodEnd,
                plannedAssignments: prevPeriodRoster.plannedAssignments ?? [],
                assignments: prevPeriodRoster.assignments,
              },
            ]
          : [];

    for (let i = 0; i < orderedPriorSnapshots.length; i += 1) {
      const snap = orderedPriorSnapshots[i];
      if (!snap || snap.periodStart < GOFF_ROLLOVER_START_DATE) continue;
      const prevSnap = i > 0 ? orderedPriorSnapshots[i - 1] : undefined;
      const activityByStaff = computePriorPeriodGoffActivity({
        periodStart: snap.periodStart,
        periodEnd: snap.periodEnd,
        people: moStaffList,
        assignments: snap.assignments,
        plannedAssignments: snap.plannedAssignments,
        adjacentAssignments: prevSnap?.assignments,
        configuration: ruleConfig,
      });

      for (const staff of moStaffList) {
        const act = activityByStaff.get(staff.id);
        if (!act) continue;
        const arr = map.get(staff.id) ?? [];
        arr.push({
          periodId: snap.periodId,
          periodStart: snap.periodStart,
          periodEnd: snap.periodEnd,
          rosterEarned: act.rosterEarned,
          rosterUsed: act.rosterUsed,
          earnedDetails: act.earnedDetails,
          usedDetails: act.usedDetails,
        });
        map.set(staff.id, arr);
      }
    }

    return map;
  }, [priorPeriodsHistory, prevPeriodRoster, moStaffList, ruleConfig]);

  const evaluatedStaffList = enrichedDisplay.staffList;

  const tableAssignments = useMemo(() => {
    if (Object.keys(pendingFastEdits).length === 0) return enrichedDisplay.assignments;
    const map = new Map<string, Assignment>();
    for (const a of enrichedDisplay.assignments) {
      map.set(`${a.staffId}:${a.dutyDate}`, a);
    }
    for (const [key, code] of Object.entries(pendingFastEdits)) {
      if (code === '') {
        map.delete(key);
      } else {
        const [sidStr, dStr] = key.split(':');
        const staffId = Number(sidStr);
        const existing = map.get(key);
        map.set(key, {
          staffId,
          dutyDate: dStr ?? '',
          shiftCode: code,
          note: existing?.note,
        });
      }
    }
    return Array.from(map.values());
  }, [enrichedDisplay.assignments, pendingFastEdits]);

  const accruedGoffCandidates = useMemo(() => {
    return detectOffDisplacementGoffAccruals(
      plannedAssignments,
      currentAssignments,
      ruleConfig.semantics ?? [],
      {
        periodStart: domainPeriod.periodStart,
        periodEnd: domainPeriod.periodEnd,
        people: evaluatedStaffList,
        adjacentAssignments: prevPeriodRoster?.assignments,
        configuration: ruleConfig,
      },
    );
  }, [
    plannedAssignments,
    currentAssignments,
    ruleConfig,
    domainPeriod.periodStart,
    domainPeriod.periodEnd,
    evaluatedStaffList,
    prevPeriodRoster?.assignments,
  ]);

  const goffBreakdownsByStaff = useMemo(() => {
    const displacementByStaff = new Map<number, number>();
    for (const c of accruedGoffCandidates) {
      displacementByStaff.set(c.staffId, (displacementByStaff.get(c.staffId) ?? 0) + 1);
    }

    const map = new Map<number, PeriodGoffBreakdown>();
    for (const staff of evaluatedStaffList) {
      map.set(
        staff.id,
        computePeriodGoffPosition({
          staffId: staff.id,
          entries: goffLedgerEntries,
          periodId: periodRow?.id,
          periodStart: domainPeriod.periodStart,
          periodEnd: domainPeriod.periodEnd,
          prevPeriodStart: prevPeriodRoster?.periodStart || undefined,
          prevAutoCarryForward: 0,
          priorPeriodActivities: priorGoffActivitiesByStaff.get(staff.id) ?? [],
          rolloverStartDate: GOFF_ROLLOVER_START_DATE,
          displacementEarns: displacementByStaff.get(staff.id) ?? 0,
        }),
      );
    }
    return map;
  }, [
    evaluatedStaffList,
    goffLedgerEntries,
    periodRow?.id,
    domainPeriod.periodStart,
    domainPeriod.periodEnd,
    prevPeriodRoster?.periodStart,
    priorGoffActivitiesByStaff,
    accruedGoffCandidates,
  ]);

  const effectiveGoffLedger = useMemo(
    () => Array.from(goffBreakdownsByStaff.values()).map((b) => b.position),
    [goffBreakdownsByStaff],
  );

  const rulesOutput = useMemo(() => {
    if (evaluatedStaffList.length === 0) return null;
    return evaluateRosterRules({
      period: domainPeriod,
      people: evaluatedStaffList,
      assignments: tableAssignments,
      adjacentAssignments: prevPeriodRoster?.assignments ?? [],
      holidays: publicHolidays as PublicHolidayEntry[],
      configuration: ruleConfig,
      ledger: effectiveGoffLedger,
      displacedOffAccruals: accruedGoffCandidates,
    });
  }, [
    domainPeriod,
    evaluatedStaffList,
    tableAssignments,
    prevPeriodRoster?.assignments,
    publicHolidays,
    ruleConfig,
    effectiveGoffLedger,
    accruedGoffCandidates,
  ]);

  const goffByStaff = useMemo(() => {
    const map = new Map<number, MemberGoffSummary>();
    const projMap = new Map((rulesOutput?.goffProjections ?? []).map((p) => [p.staffId, p]));
    const displacementDetailsByStaff = new Map<number, GoffDetailItem[]>();
    for (const c of accruedGoffCandidates) {
      const list = displacementDetailsByStaff.get(c.staffId) ?? [];
      list.push({
        kind: 'earned',
        amount: 1,
        dateLabel: formatDateDmy(c.dutyDate),
        reason: `Displaced ${c.originalShiftCode} → ${c.newShiftCode}`,
      });
      displacementDetailsByStaff.set(c.staffId, list);
    }

    for (const staff of evaluatedStaffList) {
      const breakdown = goffBreakdownsByStaff.get(staff.id);
      const baseline = breakdown?.baseline ?? 0;
      const autoBaseline = breakdown?.autoBaseline ?? 0;
      const proj = projMap.get(staff.id);
      const earnedThisMonth =
        (proj?.pendingEarns ?? 0) +
        (breakdown?.ledgerEarned ?? 0) +
        (breakdown?.displacementEarns ?? 0);
      const usedThisMonth = (proj?.draftUses ?? 0) + (breakdown?.ledgerUsed ?? 0);
      map.set(staff.id, {
        baseline,
        autoBaseline,
        isManualBaseline: breakdown?.isManualBaseline ?? false,
        earnedThisMonth,
        usedThisMonth,
        balance: proj ? proj.projectedBalance : baseline + earnedThisMonth - usedThisMonth,
        earnedDetails: [
          ...(proj?.pendingEarnDetails ?? []),
          ...(displacementDetailsByStaff.get(staff.id) ?? []),
          ...(breakdown?.ledgerEarnedDetails ?? []),
        ],
        usedDetails: [...(proj?.draftUseDetails ?? []), ...(breakdown?.ledgerUsedDetails ?? [])],
        carryForwardDetails: breakdown?.carryForwardDetails ?? [],
      });
    }
    return map;
  }, [
    evaluatedStaffList,
    goffBreakdownsByStaff,
    rulesOutput?.goffProjections,
    accruedGoffCandidates,
  ]);

  const ghkaByStaff = useMemo(() => {
    if (!isOwner || evaluatedStaffList.length === 0) return undefined;
    return computeLiveGhkaByStaff({
      periodStart: domainPeriod.periodStart,
      periodEnd: domainPeriod.periodEnd,
      staffList: evaluatedStaffList,
      currentAssignments: tableAssignments,
      publishedAssignments: publishedPhAssignmentsRaw.map((r) => ({
        staffId: r.staff_id,
        dutyDate: r.duty_date,
        shiftCode: r.shift_code,
      })),
      openingBalances: ghkaOpeningBalancesRaw.map((ob) => ({
        staffId: ob.staff_id,
        openingBalance: ob.opening_balance,
      })),
      holidays: publicHolidays as PublicHolidayEntry[],
    });
  }, [
    isOwner,
    evaluatedStaffList,
    domainPeriod.periodStart,
    domainPeriod.periodEnd,
    tableAssignments,
    publishedPhAssignmentsRaw,
    ghkaOpeningBalancesRaw,
    publicHolidays,
  ]);

  const handleSaveError = useCallback(
    (err: unknown) => {
      const errObj =
        typeof err === 'object' && err !== null
          ? (err as { message?: string; code?: string })
          : null;
      const rawMsg =
        err instanceof Error ? err.message : errObj?.message || 'Failed to save roster change';
      const code = errObj?.code ? ` (${errObj.code})` : '';
      const isRls = /row-level security|permission denied|42501|unauthorized/i.test(
        `${rawMsg} ${errObj?.code ?? ''}`,
      );
      showToast(
        isRls
          ? `Save blocked by permissions (${user?.email ?? 'no owner session'}): ${rawMsg}`
          : `Save failed${code}: ${rawMsg}`,
      );
    },
    [showToast, user?.email],
  );

  useEffect(() => {
    const err =
      upsertMutation.error ??
      deleteMutation.error ??
      batchSaveDraftMutation.error ??
      upsertEpMutation.error ??
      batchUpsertEpMutation.error;
    if (err) {
      handleSaveError(err);
    }
  }, [
    upsertMutation.error,
    deleteMutation.error,
    batchSaveDraftMutation.error,
    upsertEpMutation.error,
    batchUpsertEpMutation.error,
    handleSaveError,
  ]);

  const handleUpdateEpAssignment = (
    dutyDate: string,
    slotType: 'EP_OFFICE_HOUR' | 'EP_ONCALL' | 'EP_PASSIVE',
    names: string,
  ) => {
    if (!isOwner) return;
    if (!periodId) {
      showToast('No roster period record found for this month');
      return;
    }
    upsertEpMutation.mutate({
      dutyDate,
      slotType,
      physicianNames: names,
    });
  };

  const handleBatchUpdateEpAssignments = (
    payloads: Array<{
      dutyDate: string;
      slotType: 'EP_OFFICE_HOUR' | 'EP_ONCALL' | 'EP_PASSIVE';
      physicianNames: string;
    }>,
  ) => {
    if (!isOwner) return;
    if (!periodId) {
      showToast('No roster period record found for this month');
      return;
    }
    batchUpsertEpMutation.mutate(payloads);
  };

  const periodStartDate = `${yyyy}-${mm}-01`;
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const isMonthArrived = todayStr >= periodStartDate;

  const autoPublishAttemptedRef = useRef(false);
  useEffect(() => {
    if (
      isOwner &&
      isMonthArrived &&
      periodRow?.status === 'draft' &&
      periodRow?.id &&
      draftAssignments.length > 0 &&
      !publishMutation.isPending &&
      !autoPublishAttemptedRef.current
    ) {
      autoPublishAttemptedRef.current = true;
      publishMutation.mutate({ notes: 'Auto-enforced at month arrival' });
    }
  }, [isOwner, isMonthArrived, periodRow, draftAssignments.length, publishMutation]);

  const isLegacyReadOnly = Boolean(periodRow?.legacy_read_only);
  const isClosed = !isLegacyReadOnly && periodRow?.status === 'closed';
  const isEnforced =
    !isLegacyReadOnly &&
    !isClosed &&
    (isMonthArrived || periodRow?.status === 'published' || periodRow?.status === 'amended');
  const isPlanning = !isLegacyReadOnly && !isClosed && !isEnforced;

  const periodStatusLabel = isLegacyReadOnly
    ? 'Legacy (Read-Only)'
    : isClosed
      ? 'Closed'
      : isEnforced
        ? 'Published'
        : 'Planning';

  const isGridInteractive =
    !isLegacyReadOnly && isOwner && !isClosed && (isPlanning || viewMode === 'current');

  const handleRefreshRoster = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.rosters.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.rules.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.requests.all }),
        queryClient.invalidateQueries({ queryKey: ['roster_periods'] }),
        queryClient.invalidateQueries({ queryKey: ['public-holidays'] }),
      ]);
      showToast(
        Object.keys(pendingFastEdits).length > 0
          ? 'Roster refreshed (unsaved Fast Edits preserved) ✓'
          : 'Roster data refreshed ✓',
      );
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, queryClient, pendingFastEdits, showToast]);

  const pushUndoStep = useCallback((step: EditHistoryStep) => {
    setEditUndoStack((prev) => [...prev.slice(-(MAX_EDIT_HISTORY - 1)), step]);
    setEditRedoStack([]);
  }, []);

  const recordPersistedStep = useCallback(
    (entry: { staffId: number; dutyDate: string; prevCode?: string; nextCode?: string }) => {
      pushUndoStep({ kind: 'persisted', changes: [entry] });
    },
    [pushUndoStep],
  );

  const handleUndoStep = useCallback(() => {
    const last = editUndoStack[editUndoStack.length - 1];
    if (!last) return;
    setEditUndoStack((prev) => prev.slice(0, -1));
    setEditRedoStack((prev) => [...prev.slice(-(MAX_EDIT_HISTORY - 1)), last]);

    if (last.kind === 'staged') {
      setPendingFastEdits((prev) => {
        const next = { ...prev };
        for (const c of last.changes) {
          const key = `${c.staffId}:${c.dutyDate}`;
          if (c.prevPendingHadKey) {
            next[key] = c.prevPendingValue ?? '';
          } else {
            Reflect.deleteProperty(next, key);
          }
        }
        return next;
      });
    } else if (last.changes.length === 1) {
      const c = last.changes[0];
      if (c) {
        if (c.prevCode) {
          upsertMutation.mutate({
            staffId: c.staffId,
            dutyDate: c.dutyDate,
            shiftCode: c.prevCode,
          });
        } else {
          deleteMutation.mutate({ staffId: c.staffId, dutyDate: c.dutyDate });
        }
      }
    } else if (last.changes.length > 1) {
      const upserts: Array<{ staffId: number; dutyDate: string; shiftCode: string }> = [];
      const deletes: Array<{ staffId: number; dutyDate: string }> = [];
      for (const c of last.changes) {
        if (c.prevCode) {
          upserts.push({ staffId: c.staffId, dutyDate: c.dutyDate, shiftCode: c.prevCode });
        } else {
          deletes.push({ staffId: c.staffId, dutyDate: c.dutyDate });
        }
      }
      batchSaveDraftMutation.mutate({ upserts, deletes });
    }

    showToast(
      last.changes.length === 1 ? 'Undid 1 edit step' : `Undid ${last.changes.length} cells`,
    );
  }, [editUndoStack, upsertMutation, deleteMutation, batchSaveDraftMutation, showToast]);

  const handleRedoStep = useCallback(() => {
    const last = editRedoStack[editRedoStack.length - 1];
    if (!last) return;
    setEditRedoStack((prev) => prev.slice(0, -1));
    setEditUndoStack((prev) => [...prev.slice(-(MAX_EDIT_HISTORY - 1)), last]);

    if (last.kind === 'staged') {
      setPendingFastEdits((prev) => {
        const next = { ...prev };
        for (const c of last.changes) {
          next[`${c.staffId}:${c.dutyDate}`] = c.nextPendingValue ?? '';
        }
        return next;
      });
    } else if (last.changes.length === 1) {
      const c = last.changes[0];
      if (c) {
        if (c.nextCode) {
          upsertMutation.mutate({
            staffId: c.staffId,
            dutyDate: c.dutyDate,
            shiftCode: c.nextCode,
          });
        } else {
          deleteMutation.mutate({ staffId: c.staffId, dutyDate: c.dutyDate });
        }
      }
    } else if (last.changes.length > 1) {
      const upserts: Array<{ staffId: number; dutyDate: string; shiftCode: string }> = [];
      const deletes: Array<{ staffId: number; dutyDate: string }> = [];
      for (const c of last.changes) {
        if (c.nextCode) {
          upserts.push({ staffId: c.staffId, dutyDate: c.dutyDate, shiftCode: c.nextCode });
        } else {
          deletes.push({ staffId: c.staffId, dutyDate: c.dutyDate });
        }
      }
      batchSaveDraftMutation.mutate({ upserts, deletes });
    }

    showToast(
      last.changes.length === 1 ? 'Redid 1 edit step' : `Redid ${last.changes.length} cells`,
    );
  }, [editRedoStack, upsertMutation, deleteMutation, batchSaveDraftMutation, showToast]);

  const fastSelectedRangeKeys = useMemo(() => {
    const keys = new Set<string>();
    if (rosterEditMode !== 'fast' || !fastFocus) return keys;
    const anchor = fastAnchor ?? fastFocus;
    const minRow = Math.min(anchor.staffIdx, fastFocus.staffIdx);
    const maxRow = Math.max(anchor.staffIdx, fastFocus.staffIdx);
    const minCol = Math.min(anchor.dateIdx, fastFocus.dateIdx);
    const maxCol = Math.max(anchor.dateIdx, fastFocus.dateIdx);
    for (let r = minRow; r <= maxRow; r += 1) {
      const s = enrichedDisplay.staffList[r];
      if (!s || s.id < 0) continue;
      for (let c = minCol; c <= maxCol; c += 1) {
        const d = periodDates[c];
        if (!d) continue;
        keys.add(`${s.id}:${d}`);
      }
    }
    return keys;
  }, [rosterEditMode, fastAnchor, fastFocus, enrichedDisplay.staffList, periodDates]);

  const dirtyCellKeys = useMemo(() => new Set(Object.keys(pendingFastEdits)), [pendingFastEdits]);

  const stageFastEditForKeys = useCallback(
    (keys: Iterable<string>, shiftCode: string, options?: { skipAutoEx?: boolean }) => {
      const currentCodeMap = new Map<string, string>();
      for (const a of tableAssignments) {
        currentCodeMap.set(`${a.staffId}:${a.dutyDate}`, a.shiftCode);
      }

      const postEditMap = new Map(currentCodeMap);
      const touchedCells: Array<{ staffId: number; dutyDate: string }> = [];
      const directKeys = new Set<string>();
      const pendingTargets = new Map<
        string,
        { staffId: number; dutyDate: string; nextVal: string }
      >();

      for (const k of keys) {
        const sepIdx = k.indexOf(':');
        if (sepIdx <= 0) continue;
        const staffId = Number(k.slice(0, sepIdx));
        const dutyDate = k.slice(sepIdx + 1);
        if (!Number.isFinite(staffId) || !dutyDate) continue;

        directKeys.add(k);
        touchedCells.push({ staffId, dutyDate });
        if (shiftCode) {
          postEditMap.set(k, shiftCode);
        } else {
          postEditMap.delete(k);
        }
        pendingTargets.set(k, { staffId, dutyDate, nextVal: shiftCode });
      }

      if (!options?.skipAutoEx && touchedCells.length > 0) {
        const autoExUpdates = computeAutoExtendedUpdates({
          periodStart: domainPeriod.periodStart,
          periodEnd: domainPeriod.periodEnd,
          staffList: evaluatedStaffList,
          currentShiftMap: postEditMap,
          adjacentAssignments: prevPeriodRoster?.assignments,
          touchedCells,
          nightQualifyingCodes: ruleConfig.nightQualifyingCodes,
          semantics: ruleConfig.semantics,
        });
        for (const [k, updatedCode] of autoExUpdates.entries()) {
          const sepIdx = k.indexOf(':');
          if (sepIdx <= 0) continue;
          const staffId = Number(k.slice(0, sepIdx));
          const dutyDate = k.slice(sepIdx + 1);
          if (!Number.isFinite(staffId) || !dutyDate) continue;
          pendingTargets.set(k, { staffId, dutyDate, nextVal: updatedCode });
        }
      }

      const changes: CellHistoryDelta[] = [];
      for (const [k, target] of pendingTargets.entries()) {
        const prevCode = currentCodeMap.get(k);
        const nextCode = target.nextVal || undefined;
        const prevPendingHadKey = Object.prototype.hasOwnProperty.call(pendingFastEdits, k);
        const isConfirmingAutoRequest =
          isPlanning &&
          directKeys.has(k) &&
          Boolean(nextCode) &&
          !explicitDraftAssignmentKeys.has(k) &&
          !prevPendingHadKey;
        if ((prevCode ?? '') === (nextCode ?? '') && !isConfirmingAutoRequest) continue;

        changes.push({
          staffId: target.staffId,
          dutyDate: target.dutyDate,
          prevCode: explicitDraftAssignmentKeys.has(k) ? prevCode : undefined,
          nextCode,
          prevPendingHadKey,
          prevPendingValue: prevPendingHadKey ? pendingFastEdits[k] : undefined,
          nextPendingValue: target.nextVal,
        });
      }

      if (changes.length === 0) return;

      setPendingFastEdits((prev) => {
        const next = { ...prev };
        for (const c of changes) {
          next[`${c.staffId}:${c.dutyDate}`] = c.nextPendingValue ?? '';
        }
        return next;
      });
      pushUndoStep({ kind: 'staged', changes });
    },
    [
      isPlanning,
      explicitDraftAssignmentKeys,
      tableAssignments,
      pendingFastEdits,
      pushUndoStep,
      domainPeriod.periodStart,
      domainPeriod.periodEnd,
      evaluatedStaffList,
      prevPeriodRoster?.assignments,
      ruleConfig.nightQualifyingCodes,
      ruleConfig.semantics,
    ],
  );

  const applyDraftEditWithAutoEx = useCallback(
    (
      directChanges: ReadonlyArray<{
        staffId: number;
        dutyDate: string;
        nextCode: string;
        cellNote?: string;
      }>,
      options?: { skipAutoEx?: boolean; syncAllWeeks?: boolean },
    ): number => {
      const currentCodeMap = new Map<string, string>();
      for (const a of tableAssignments) {
        currentCodeMap.set(`${a.staffId}:${a.dutyDate}`, a.shiftCode);
      }

      const postEditMap = new Map(currentCodeMap);
      const directKeys = new Set<string>();
      const targetByKey = new Map<
        string,
        { staffId: number; dutyDate: string; nextCode: string; cellNote?: string }
      >();

      for (const c of directChanges) {
        const k = `${c.staffId}:${c.dutyDate}`;
        directKeys.add(k);
        if (c.nextCode) {
          postEditMap.set(k, c.nextCode);
        } else {
          postEditMap.delete(k);
        }
        targetByKey.set(k, { ...c });
      }

      if (!options?.skipAutoEx) {
        const autoExUpdates = computeAutoExtendedUpdates({
          periodStart: domainPeriod.periodStart,
          periodEnd: domainPeriod.periodEnd,
          staffList: evaluatedStaffList,
          currentShiftMap: postEditMap,
          adjacentAssignments: prevPeriodRoster?.assignments,
          touchedCells: options?.syncAllWeeks
            ? undefined
            : directChanges.map((c) => ({ staffId: c.staffId, dutyDate: c.dutyDate })),
          nightQualifyingCodes: ruleConfig.nightQualifyingCodes,
          semantics: ruleConfig.semantics,
        });
        for (const [k, updatedCode] of autoExUpdates.entries()) {
          const sepIdx = k.indexOf(':');
          if (sepIdx <= 0) continue;
          const staffId = Number(k.slice(0, sepIdx));
          const dutyDate = k.slice(sepIdx + 1);
          if (!Number.isFinite(staffId) || !dutyDate) continue;
          const existingDirect = targetByKey.get(k);
          targetByKey.set(k, {
            staffId,
            dutyDate,
            nextCode: updatedCode,
            cellNote: existingDirect?.cellNote,
          });
        }
      }

      const historyDeltas: CellHistoryDelta[] = [];
      const finalTargets: Array<{
        staffId: number;
        dutyDate: string;
        nextCode: string;
        cellNote?: string;
      }> = [];

      for (const [k, target] of targetByKey.entries()) {
        const prevCode = currentCodeMap.get(k);
        const nextCode = target.nextCode || undefined;
        const hasNoteUpdate = target.cellNote !== undefined;
        const isConfirmingAutoRequest =
          isPlanning &&
          directKeys.has(k) &&
          Boolean(nextCode) &&
          !explicitDraftAssignmentKeys.has(k);
        if ((prevCode ?? '') === (nextCode ?? '') && !hasNoteUpdate && !isConfirmingAutoRequest) {
          continue;
        }
        historyDeltas.push({
          staffId: target.staffId,
          dutyDate: target.dutyDate,
          prevCode: explicitDraftAssignmentKeys.has(k) ? prevCode : undefined,
          nextCode,
        });
        finalTargets.push(target);
      }

      if (finalTargets.length === 0) return 0;

      pushUndoStep({ kind: 'persisted', changes: historyDeltas });

      if (finalTargets.length === 1) {
        const single = finalTargets[0];
        if (single) {
          if (single.nextCode === '') {
            deleteMutation.mutate({ staffId: single.staffId, dutyDate: single.dutyDate });
          } else {
            upsertMutation.mutate({
              staffId: single.staffId,
              dutyDate: single.dutyDate,
              shiftCode: single.nextCode,
              ...(single.cellNote !== undefined ? { cellNote: single.cellNote } : {}),
            });
          }
        }
        return finalTargets.length;
      }

      const notedTargets = finalTargets.filter(
        (t) => t.cellNote !== undefined && t.nextCode !== '',
      );
      const batchTargets = finalTargets.filter(
        (t) => !(t.cellNote !== undefined && t.nextCode !== ''),
      );

      const upserts = batchTargets
        .filter((t) => t.nextCode !== '')
        .map((t) => ({ staffId: t.staffId, dutyDate: t.dutyDate, shiftCode: t.nextCode }));
      const deletes = batchTargets
        .filter((t) => t.nextCode === '')
        .map((t) => ({ staffId: t.staffId, dutyDate: t.dutyDate }));

      if (upserts.length > 0 || deletes.length > 0) {
        batchSaveDraftMutation.mutate({ upserts, deletes });
      }
      for (const t of notedTargets) {
        upsertMutation.mutate({
          staffId: t.staffId,
          dutyDate: t.dutyDate,
          shiftCode: t.nextCode,
          cellNote: t.cellNote,
        });
      }
      return finalTargets.length;
    },
    [
      isPlanning,
      explicitDraftAssignmentKeys,
      tableAssignments,
      domainPeriod.periodStart,
      domainPeriod.periodEnd,
      evaluatedStaffList,
      prevPeriodRoster?.assignments,
      ruleConfig.nightQualifyingCodes,
      ruleConfig.semantics,
      pushUndoStep,
      upsertMutation,
      deleteMutation,
      batchSaveDraftMutation,
    ],
  );

  const handleSyncAllExtended = useCallback(() => {
    if (!isPlanning) return;
    const currentCodeMap = new Map<string, string>();
    for (const a of tableAssignments) {
      currentCodeMap.set(`${a.staffId}:${a.dutyDate}`, a.shiftCode);
    }

    if (rosterEditMode === 'fast') {
      const autoExUpdates = computeAutoExtendedUpdates({
        periodStart: domainPeriod.periodStart,
        periodEnd: domainPeriod.periodEnd,
        staffList: evaluatedStaffList,
        currentShiftMap: currentCodeMap,
        adjacentAssignments: prevPeriodRoster?.assignments,
        nightQualifyingCodes: ruleConfig.nightQualifyingCodes,
        semantics: ruleConfig.semantics,
      });
      if (autoExUpdates.size === 0) {
        showToast('All AM/PM EX flags are already synced ✓');
        return;
      }
      const changes: CellHistoryDelta[] = [];
      for (const [k, updatedCode] of autoExUpdates.entries()) {
        const sepIdx = k.indexOf(':');
        if (sepIdx <= 0) continue;
        const staffId = Number(k.slice(0, sepIdx));
        const dutyDate = k.slice(sepIdx + 1);
        if (!Number.isFinite(staffId) || !dutyDate) continue;
        const prevPendingHadKey = Object.prototype.hasOwnProperty.call(pendingFastEdits, k);
        changes.push({
          staffId,
          dutyDate,
          prevCode: currentCodeMap.get(k),
          nextCode: updatedCode,
          prevPendingHadKey,
          prevPendingValue: prevPendingHadKey ? pendingFastEdits[k] : undefined,
          nextPendingValue: updatedCode,
        });
      }
      if (changes.length === 0) {
        showToast('All AM/PM EX flags are already synced ✓');
        return;
      }
      setPendingFastEdits((prev) => {
        const next = { ...prev };
        for (const c of changes) {
          next[`${c.staffId}:${c.dutyDate}`] = c.nextPendingValue ?? '';
        }
        return next;
      });
      pushUndoStep({ kind: 'staged', changes });
      showToast(`Synced EX on ${changes.length} AM/PM cell${changes.length === 1 ? '' : 's'} ✓`);
      return;
    }

    const updatedCount = applyDraftEditWithAutoEx([], { syncAllWeeks: true });
    showToast(
      updatedCount === 0
        ? 'All AM/PM EX flags are already synced ✓'
        : `Synced EX on ${updatedCount} AM/PM cell${updatedCount === 1 ? '' : 's'} ✓`,
    );
  }, [
    isPlanning,
    tableAssignments,
    rosterEditMode,
    domainPeriod.periodStart,
    domainPeriod.periodEnd,
    evaluatedStaffList,
    prevPeriodRoster?.assignments,
    ruleConfig.nightQualifyingCodes,
    ruleConfig.semantics,
    pendingFastEdits,
    pushUndoStep,
    applyDraftEditWithAutoEx,
    showToast,
  ]);

  const handleSaveFastEdits = useCallback(() => {
    const entries = Object.entries(pendingFastEdits);
    if (entries.length === 0 || (!periodId && (!yyyy || !mm))) return;
    const upserts: Array<{ staffId: number; dutyDate: string; shiftCode: string }> = [];
    const deletes: Array<{ staffId: number; dutyDate: string }> = [];
    for (const [key, code] of entries) {
      const [sidStr, dutyDate] = key.split(':');
      const staffId = Number(sidStr);
      if (!Number.isFinite(staffId) || !dutyDate) continue;
      if (code === '') {
        deletes.push({ staffId, dutyDate });
      } else {
        upserts.push({ staffId, dutyDate, shiftCode: code });
      }
    }
    batchSaveDraftMutation.mutate(
      { upserts, deletes },
      {
        onSuccess: () => {
          setPendingFastEdits({});
          setEditUndoStack((prev) =>
            prev.map((step) => (step.kind === 'staged' ? { ...step, kind: 'persisted' } : step)),
          );
          setEditRedoStack([]);
          showToast(`Saved ${entries.length} roster change${entries.length === 1 ? '' : 's'}`);
        },
      },
    );
  }, [pendingFastEdits, periodId, yyyy, mm, batchSaveDraftMutation, showToast]);

  useEffect(() => {
    if (
      !isTableEditEnabled ||
      viewFormat !== 'table' ||
      isFastPaletteModalOpen ||
      selectedCell ||
      isAmendModalOpen ||
      isCloseModalOpen ||
      isPdfExportModalOpen
    ) {
      return;
    }

    const onUndoRedoKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndoStep();
      } else if (lower === 'y' || (lower === 'z' && e.shiftKey)) {
        e.preventDefault();
        handleRedoStep();
      }
    };

    window.addEventListener('keydown', onUndoRedoKeyDown);
    return () => window.removeEventListener('keydown', onUndoRedoKeyDown);
  }, [
    isTableEditEnabled,
    viewFormat,
    isFastPaletteModalOpen,
    selectedCell,
    isAmendModalOpen,
    isCloseModalOpen,
    isPdfExportModalOpen,
    handleUndoStep,
    handleRedoStep,
  ]);

  useEffect(() => {
    if (
      !isTableEditEnabled ||
      rosterEditMode !== 'fast' ||
      !isPlanning ||
      viewFormat !== 'table' ||
      isFastPaletteModalOpen ||
      selectedCell ||
      isAmendModalOpen ||
      isCloseModalOpen ||
      isPdfExportModalOpen
    ) {
      return;
    }

    const KEY_TO_SHIFT: Record<string, string> = {
      a: 'AM',
      p: 'PM',
      o: 'OFF',
      '1': 'ON1',
      '2': 'ON2',
      n: 'PN',
      h: 'HKA',
      g: 'GOFF',
      m: 'MEDSB',
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.key === 'Escape') {
        setFastAnchor(null);
        setFastFocus(null);
        return;
      }

      if (!fastFocus) return;

      const maxRow = enrichedDisplay.staffList.length - 1;
      const maxCol = periodDates.length - 1;
      if (maxRow < 0 || maxCol < 0) return;

      if (
        e.key === 'ArrowUp' ||
        e.key === 'ArrowDown' ||
        e.key === 'ArrowLeft' ||
        e.key === 'ArrowRight'
      ) {
        e.preventDefault();
        const dr = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        const dc = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
        const nextFocus = {
          staffIdx: Math.max(0, Math.min(maxRow, fastFocus.staffIdx + dr)),
          dateIdx: Math.max(0, Math.min(maxCol, fastFocus.dateIdx + dc)),
        };
        setFastFocus(nextFocus);
        if (!e.shiftKey) {
          setFastAnchor(nextFocus);
        }
        return;
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        setIsFastPaletteModalOpen(true);
        return;
      }

      if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        if (fastSelectedRangeKeys.size > 0) {
          stageFastEditForKeys(fastSelectedRangeKeys, '');
        }
        return;
      }

      const mapped = KEY_TO_SHIFT[e.key.toLowerCase()];
      if (mapped && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (fastSelectedRangeKeys.size > 0) {
          stageFastEditForKeys(fastSelectedRangeKeys, mapped);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    isTableEditEnabled,
    rosterEditMode,
    isPlanning,
    viewFormat,
    isFastPaletteModalOpen,
    selectedCell,
    isAmendModalOpen,
    isCloseModalOpen,
    isPdfExportModalOpen,
    fastFocus,
    enrichedDisplay.staffList.length,
    periodDates.length,
    fastSelectedRangeKeys,
    stageFastEditForKeys,
  ]);

  const todayIsoDate = useMemo(
    () =>
      new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        timeZone: APP_TIMEZONE,
      }).format(new Date()),
    [],
  );
  const hasTodayInPeriod = periodDates.includes(todayIsoDate);
  const currentUserInStaffList = useMemo(
    () =>
      enrichedDisplay.staffList.some(
        (s) =>
          (user?.staffId != null && s.id === user.staffId) ||
          (Boolean(user?.staffCode) && s.staffCode === user?.staffCode),
      ),
    [enrichedDisplay.staffList, user],
  );
  const effectiveOnlyMyRow = isMobileViewport && onlyMyRow && currentUserInStaffList;
  const displayedGridStaffList = useMemo(() => {
    if (!effectiveOnlyMyRow) return enrichedDisplay.staffList;
    return enrichedDisplay.staffList.filter(
      (s) =>
        (user?.staffId != null && s.id === user.staffId) ||
        (Boolean(user?.staffCode) && s.staffCode === user?.staffCode),
    );
  }, [effectiveOnlyMyRow, enrichedDisplay.staffList, user]);

  if (!isPeriodValid) {
    const fallbackHref = `/rosters/${FIRST_NATIVE_ROSTER_PERIOD.year}/${FIRST_NATIVE_ROSTER_PERIOD.month}`;
    return (
      <SurfaceCard variant="solid" className="space-y-4">
        <div className="flex items-center gap-2 text-warning">
          <AlertTriangle className="h-5 w-5" strokeWidth={1.75} aria-hidden="true" />
          <h1 className="text-lg font-semibold text-text-primary">Invalid Roster Period URL</h1>
        </div>
        <p className="text-sm text-text-secondary">
          Roster URLs must specify a valid four-digit year and two-digit month (for example,{' '}
          <code className="font-mono text-text-primary">/rosters/2027/01</code>).
        </p>
        <Link
          to={fallbackHref}
          className="inline-flex min-h-11 items-center rounded-xl bg-brand-primary px-4 py-2 text-sm font-medium text-text-inverse hover:bg-brand-primary-hover"
        >
          Go to January 2027 Roster
        </Link>
      </SurfaceCard>
    );
  }

  const handleCellSelect = (
    staff: StaffRosterIdentity,
    date: string,
    currentCode?: string,
    shiftKey?: boolean,
  ) => {
    if (isLegacyReadOnly || isClosed || staff.id < 0 || !isOwner) return;
    if (!isTableEditEnabled) {
      showToast('Tap "Edit Roster" to edit');
      return;
    }

    const WORKING = new Set(['AM', 'PM', 'ON1', 'ON2', 'ON', 'ND', 'PN', 'MEDSB']);
    const parsed = stripShiftModifiers(currentCode);
    const existingAssignment = activeAssignments.find(
      (a) => a.staffId === staff.id && a.dutyDate === date,
    );
    const hasStandbyNote = /\bstandby\s*\(s\)/i.test(existingAssignment?.note?.trim() ?? '');
    const isS = parsed.isStandby || hasStandbyNote;
    const isX = parsed.isExtended;
    const clean = parsed.cleanShift;

    if (rosterEditMode === 'standby') {
      if (!clean || WORKING.has(clean)) return;
      const nextVal = `${clean}${!isS ? ' (S)' : ''}${isX ? ' (X)' : ''}`;
      const clearLegacyNote = isS && hasStandbyNote;

      if (isEnforced && viewMode === 'current') {
        void submitAmendmentMutation
          .mutateAsync({
            category: 'admin_correction',
            reason: !isS ? 'Added Standby modifier' : 'Removed Standby modifier',
            lines: [
              {
                staffId: staff.id,
                dutyDate: date,
                lineAction: 'modify',
                fromShiftCode: currentCode || clean,
                toShiftCode: nextVal,
                notes: clearLegacyNote ? '' : null,
              },
            ],
          })
          .then(() => showToast(!isS ? 'Standby (S) added ✓' : 'Standby (S) removed ✓'))
          .catch((err) => handleSaveError(err));
        return;
      }

      recordPersistedStep({
        staffId: staff.id,
        dutyDate: date,
        prevCode: currentCode,
        nextCode: nextVal,
      });
      upsertMutation.mutate({
        staffId: staff.id,
        dutyDate: date,
        shiftCode: nextVal,
        ...(clearLegacyNote ? { cellNote: '' } : {}),
      });
      return;
    }

    if (rosterEditMode === 'extended') {
      if (!WORKING.has(clean)) return;
      const nextVal = `${clean}${isS ? ' (S)' : ''}${!isX ? ' (X)' : ''}`;

      if (isEnforced && viewMode === 'current') {
        void submitAmendmentMutation
          .mutateAsync({
            category: 'admin_correction',
            reason: !isX ? 'Added Extended modifier' : 'Removed Extended modifier',
            lines: [
              {
                staffId: staff.id,
                dutyDate: date,
                lineAction: 'modify',
                fromShiftCode: currentCode || clean,
                toShiftCode: nextVal,
                notes: null,
              },
            ],
          })
          .then(() => showToast(!isX ? 'Extended (EX) added ✓' : 'Extended (EX) removed ✓'))
          .catch((err) => handleSaveError(err));
        return;
      }

      recordPersistedStep({
        staffId: staff.id,
        dutyDate: date,
        prevCode: currentCode,
        nextCode: nextVal,
      });
      upsertMutation.mutate({ staffId: staff.id, dutyDate: date, shiftCode: nextVal });
      return;
    }

    if (isEnforced && viewMode === 'current') {
      setAmendModalPrefill({
        staffId: staff.id,
        date,
        shiftCode: currentCode,
      });
      setIsAmendModalOpen(true);
      return;
    }

    if (rosterEditMode === 'fast' && isPlanning) {
      const staffIdx = enrichedDisplay.staffList.findIndex((s) => s.id === staff.id);
      const dateIdx = periodDates.indexOf(date);
      if (staffIdx >= 0 && dateIdx >= 0) {
        const nextFocus = { staffIdx, dateIdx };
        setFastFocus(nextFocus);
        const anchor = shiftKey && fastAnchor ? fastAnchor : nextFocus;
        if (!shiftKey || !fastAnchor) {
          setFastAnchor(nextFocus);
        }
        if (quickPaintCode !== null) {
          const minRow = Math.min(anchor.staffIdx, nextFocus.staffIdx);
          const maxRow = Math.max(anchor.staffIdx, nextFocus.staffIdx);
          const minCol = Math.min(anchor.dateIdx, nextFocus.dateIdx);
          const maxCol = Math.max(anchor.dateIdx, nextFocus.dateIdx);
          const keys: string[] = [];
          for (let r = minRow; r <= maxRow; r += 1) {
            const s = enrichedDisplay.staffList[r];
            if (!s || s.id < 0) continue;
            for (let c = minCol; c <= maxCol; c += 1) {
              const d = periodDates[c];
              if (d) keys.push(`${s.id}:${d}`);
            }
          }
          stageFastEditForKeys(keys, quickPaintCode);
        }
      }
      return;
    }

    if (quickPaintCode !== null) {
      applyDraftEditWithAutoEx([{ staffId: staff.id, dutyDate: date, nextCode: quickPaintCode }]);
      return;
    }

    if (isPlanning) {
      const existingNote = activeAssignments.find(
        (a) => a.staffId === staff.id && a.dutyDate === date,
      )?.note;
      setSelectedCell({ staff, date, currentCode, initialNote: existingNote });
    }
  };

  const handleJumpToIssue = (issue: RosterIssue) => {
    const weekStart = issue.weekStart;
    const targetDate =
      issue.date ||
      (weekStart ? (periodDates.find((d) => d >= weekStart) ?? periodDates[0]) : undefined);
    if (issue.staffId && targetDate) {
      const targetStaff =
        evaluatedStaffList.find((s) => s.id === issue.staffId) ??
        staffList.find((s) => s.id === issue.staffId);
      if (targetStaff) {
        const currentCode = tableAssignments.find(
          (a) => a.staffId === issue.staffId && a.dutyDate === targetDate,
        )?.shiftCode;
        handleCellSelect(targetStaff, targetDate, currentCode);
      }
    } else if (targetDate) {
      showToast(`Focused ${targetDate}`);
    }
  };

  const handleExitTableEdit = () => {
    setIsTableEditEnabled(false);
    setQuickPaintCode(null);
    setRosterEditMode('normal');
    setFastAnchor(null);
    setFastFocus(null);
  };

  const handleSaveCellNote = async (payload: {
    staff: StaffRosterIdentity;
    date: string;
    shiftCode: string;
    note: string;
  }) => {
    const trimmed = payload.note.trim();
    if (isPlanning) {
      upsertMutation.mutate(
        {
          staffId: payload.staff.id,
          dutyDate: payload.date,
          shiftCode: payload.shiftCode,
          cellNote: trimmed,
        },
        {
          onSuccess: () => showToast(trimmed ? 'Cell note saved ✓' : 'Cell note cleared ✓'),
          onError: (err) => handleSaveError(err),
        },
      );
      return;
    }
    if (isEnforced && viewMode === 'current') {
      try {
        await submitAmendmentMutation.mutateAsync({
          category: 'admin_correction',
          reason: trimmed ? 'Updated cell note' : 'Cleared cell note',
          lines: [
            {
              staffId: payload.staff.id,
              dutyDate: payload.date,
              lineAction: 'modify',
              fromShiftCode: payload.shiftCode,
              toShiftCode: payload.shiftCode,
              notes: trimmed,
            },
          ],
        });
        showToast(trimmed ? 'Cell note saved ✓' : 'Cell note cleared ✓');
      } catch (err) {
        handleSaveError(err);
      }
    }
  };

  const handleJumpToToday = () => {
    const container = rosterGridScrollRef.current;
    if (!container) return;
    const th = container.querySelector<HTMLElement>(`th[data-roster-date="${todayIsoDate}"]`);
    if (!th) return;
    const targetLeft = Math.max(0, th.offsetLeft - 116);
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ left: targetLeft, behavior: 'smooth' });
    } else {
      container.scrollLeft = targetLeft;
    }
  };

  return (
    <div className="space-y-3">
      {/* Desktop Top Header Row (Hidden on Mobile — Mobile app bar already shows "Roster" + PDF icon) */}
      <div className="sr-only lg:not-sr-only lg:flex flex-wrap items-center justify-between gap-4 border-b border-[#E7E5E4] pb-3.5">
        <div>
          <div className="text-[10px] font-extrabold uppercase tracking-[0.06em] text-[#0F766E]">
            Emergency Department Workforce
          </div>
          <h1 className="mt-0.5 text-2xl font-extrabold tracking-tight text-[#18181B]">
            {periodLabel} Roster
          </h1>
          <p className="mt-0.5 text-xs font-medium text-[#57534E]">
            {isLegacyReadOnly
              ? `Historical legacy schedule ingested from Google Sheets (Batch: ${periodRow?.import_batch_id ?? 'Rehearsal'}). Locked for auditing.`
              : 'Duty timetable, EP specialist coverage, lifecycle snapshots & shift matrix'}
          </p>
        </div>

        {/* Center Lifecycle Pill Capsule (Owner + Published / Enforced only) */}
        {!isMobileViewport && isOwner && isEnforced ? (
          <div className="flex flex-col items-center gap-1">
            <div className="inline-flex items-center gap-1 rounded-full bg-[#EFEAE1] p-1">
              <button
                type="button"
                aria-label="Live Schedule (Current)"
                onClick={() => setViewMode('current')}
                className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  viewMode === 'current'
                    ? 'bg-[#18181B] text-white shadow-xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                ⚡ Current Active
              </button>
              <button
                type="button"
                aria-label="Original Planned"
                onClick={() => setViewMode('planned')}
                className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  viewMode === 'planned'
                    ? 'bg-[#18181B] text-white shadow-xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                🔒 Original Planned
              </button>
              <button
                type="button"
                aria-label={`Changes & Audit (${amendmentEvents.length})`}
                onClick={() => setViewMode('changes')}
                className={`rounded-full px-3 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  viewMode === 'changes'
                    ? 'bg-[#18181B] text-white shadow-xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                📜 Changes &amp; Audit ({amendmentEvents.length})
              </button>
            </div>
            <span className="text-[10.5px] font-semibold text-[#78716C]">
              {viewMode === 'planned'
                ? 'Immutable baseline frozen at publication (Read-Only)'
                : viewMode === 'changes'
                  ? 'Append-only operational amendments'
                  : 'Live duty truth with active amendments'}
            </span>
          </div>
        ) : null}

        {/* Right Toolbar Actions (Prototype: Refresh + Export PDF + Close/Reopen when applicable) */}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={isRefreshing}
            onClick={() => void handleRefreshRoster()}
            aria-label="Refresh roster data"
            title="Fetch latest roster, shifts, and rules data"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#18181B] shadow-2xs hover:bg-[#FAF8F5] disabled:opacity-60 transition cursor-pointer"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-[#0F766E] ${isRefreshing ? 'animate-spin' : ''}`}
            />
            <span>{isRefreshing ? 'Updating...' : 'Refresh'}</span>
          </button>
          {isOwner && !isLegacyReadOnly && isEnforced ? (
            <button
              type="button"
              onClick={() => setIsCloseModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3 py-1.5 text-xs font-bold text-[#57534E] hover:bg-[#FAF8F5] transition cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>Close Period</span>
            </button>
          ) : null}

          {isOwner && !isLegacyReadOnly && isClosed ? (
            <button
              type="button"
              onClick={() => setIsCloseModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3 py-1.5 text-xs font-bold text-[#57534E] hover:bg-[#FAF8F5] transition cursor-pointer"
            >
              <Unlock className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>Reopen Period</span>
            </button>
          ) : null}

          {canExportRoster ? (
            <button
              type="button"
              onClick={() => setIsPdfExportModalOpen(true)}
              aria-label="PDF Export"
              title="PDF Export & Print"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#18181B] shadow-2xs hover:bg-[#FAF8F5] transition cursor-pointer"
            >
              <span>📄</span>
              <span>Export PDF</span>
            </button>
          ) : null}

          {isOwner && isEnforced && !isLegacyReadOnly ? (
            <button
              type="button"
              onClick={() => setIsBroadcastTelegramOpen(true)}
              title="Broadcast Roster Published via Telegram"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3.5 py-1.5 text-xs font-extrabold text-[#0F766E] shadow-2xs hover:bg-[#CCFBF1] transition cursor-pointer"
            >
              <span>📣</span>
              <span>Broadcast Telegram</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* Legacy Read-Only Historical Banner */}
      {isLegacyReadOnly ? (
        <div className="flex items-center gap-3 rounded-2xl border border-amber-300 bg-amber-50/90 p-3.5 text-xs text-amber-900 shadow-2xs">
          <ShieldAlert className="h-5 w-5 shrink-0 text-amber-600" />
          <div className="flex-1">
            <p className="font-bold">Historical Google Sheets Roster (Read-Only Audit Archive)</p>
            <p className="mt-0.5 text-[11px] text-amber-800">
              This schedule was ingested from legacy Google Sheets workbook (
              {periodRow?.import_batch_id ?? 'Rehearsal'}). It is preserved in read-only mode to
              safeguard historical audit evidence.
            </p>
          </div>
        </div>
      ) : null}

      {/* Slim Mobile Lifecycle Indicator (shown only when viewing Planned or Audit history) */}
      {isMobileViewport && isOwner && isEnforced && viewMode !== 'current' ? (
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] font-bold text-[#92400E] lg:hidden">
          <span className="truncate">
            {viewMode === 'planned'
              ? '🔒 Viewing Original Planned (Read-Only)'
              : `📜 Viewing Changes & Audit (${amendmentEvents.length})`}
          </span>
          <button
            type="button"
            onClick={() => setViewMode('current')}
            className="shrink-0 rounded-full bg-[#18181B] px-2.5 py-1 text-[10.5px] font-extrabold text-white cursor-pointer"
          >
            Back to Live
          </button>
        </div>
      ) : null}

      {viewMode !== 'changes' ? (
        <>
          {isMobileViewport ? (
            /* Compact 2-Row Mobile Sticky Header (No overlapping absolute buttons) */
            <div className="sticky top-[55px] z-20 -mx-1 px-1 py-1.5 bg-[#FAF8F5]/95 backdrop-blur-xs space-y-1.5">
              {/* Row 1: Flex Month Navigator + Icon Refresh + Owner Overflow Menu */}
              <div className="flex items-center gap-1.5 rounded-[16px] border border-[#E7E5E4] bg-white px-2 py-1.5 shadow-2xs">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  aria-label="Previous Month"
                  title="Previous Month"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B] hover:bg-stone-100 transition cursor-pointer active:scale-[0.94]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsMonthWheelOpen(true)}
                  title="Click to pick month"
                  className="flex-1 min-w-0 cursor-pointer rounded-xl px-1.5 py-0.5 text-center transition hover:bg-[#FAF8F5]"
                >
                  <div className="truncate text-[13.5px] font-extrabold text-[#18181B]">
                    {periodLabel} <span className="text-[10px] text-[#0F766E]">▾</span>
                  </div>
                  <div className="truncate text-[9.5px] font-semibold text-[#78716C]">
                    {periodDates.length} Days · {periodStatusLabel}
                    {isOwner && isEnforced && viewMode !== 'current'
                      ? ` · ${viewMode === 'planned' ? 'Planned' : 'Audit'}`
                      : ''}
                  </div>
                </button>

                <button
                  type="button"
                  disabled={isAtMaxAllowedMonth}
                  onClick={handleNextMonth}
                  aria-label="Next Month"
                  title={
                    isAtMaxAllowedMonth ? 'Upcoming draft months are not available' : 'Next Month'
                  }
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B] hover:bg-stone-100 transition cursor-pointer active:scale-[0.94] disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  disabled={isRefreshing}
                  onClick={() => void handleRefreshRoster()}
                  aria-label="Update roster"
                  title="Refresh latest roster data"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#0F766E] hover:bg-[#F0FDFA] disabled:opacity-50 transition cursor-pointer active:scale-[0.94]"
                >
                  <RefreshCw className={`h-4 w-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                </button>

                {isOwner ? (
                  <button
                    type="button"
                    onClick={() => setIsMobileActionsOpen(true)}
                    aria-label="More roster actions"
                    title="More roster actions"
                    className="relative inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B] hover:bg-stone-100 transition cursor-pointer active:scale-[0.94]"
                  >
                    <MoreHorizontal className="h-4 w-4" />
                    {viewMode !== 'current' || amendmentEvents.length > 0 ? (
                      <span
                        aria-hidden="true"
                        className="absolute top-1.5 right-1.5 h-2 w-2 rounded-full bg-[#0F766E] ring-1 ring-white"
                      />
                    ) : null}
                  </button>
                ) : null}
              </div>

              {/* Row 2: Compact View Switcher + Legend Popover + Rotate + Owner Edit Toggle */}
              <div className="flex items-center gap-1.5">
                <div className="relative flex-1 min-w-0 grid grid-cols-2 rounded-full bg-[#EAE4DA] p-[3px] select-none">
                  <div
                    className={`absolute top-[3px] bottom-[3px] left-[3px] w-[calc(50%-3px)] rounded-full bg-[#18181B] shadow-[0_3px_10px_rgba(0,0,0,0.16)] transition-transform duration-200 ${
                      viewFormat === 'calendar' ? 'translate-x-full' : 'translate-x-0'
                    }`}
                  />
                  <button
                    type="button"
                    id="tab-btn-table"
                    data-testid="tab-btn-table"
                    onClick={() => setViewFormat('table')}
                    className={`relative z-10 h-[30px] text-[11.5px] font-extrabold transition-colors cursor-pointer ${
                      viewFormat === 'table' ? 'text-white' : 'text-[#57534E]'
                    }`}
                  >
                    Table View
                  </button>
                  <button
                    type="button"
                    id="tab-btn-calendar"
                    data-testid="tab-btn-calendar"
                    onClick={() => setViewFormat('calendar')}
                    className={`relative z-10 h-[30px] text-[11.5px] font-extrabold transition-colors cursor-pointer ${
                      viewFormat === 'calendar' ? 'text-white' : 'text-[#57534E]'
                    }`}
                  >
                    Month<span className="sr-only"> (Calendar View)</span>
                  </button>
                </div>

                {viewFormat === 'table' ? (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label="Toggle roster legend"
                      aria-expanded={isMobileLegendOpen}
                      title="Roster legend"
                      onClick={() => setIsMobileLegendOpen((prev) => !prev)}
                      className={`inline-flex h-9 w-9 items-center justify-center rounded-full border transition cursor-pointer active:scale-[0.94] ${
                        isMobileLegendOpen
                          ? 'border-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                          : 'border-[#E7E5E4] bg-white text-[#57534E]'
                      }`}
                    >
                      <HelpCircle className="h-4 w-4" />
                    </button>

                    <button
                      type="button"
                      aria-label="Full View / Rotate"
                      title="Full View / Rotate"
                      onClick={() => setIsRotatedOverlayOpen(true)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#E7E5E4] bg-white text-[#57534E] hover:text-[#18181B] transition cursor-pointer active:scale-[0.94]"
                    >
                      <RotateCw className="h-4 w-4" />
                    </button>

                    {isOwner && !isLegacyReadOnly && !isClosed ? (
                      <button
                        type="button"
                        aria-label={isTableEditEnabled ? 'Done Editing' : 'Edit Roster'}
                        onClick={() => {
                          if (isTableEditEnabled) {
                            handleExitTableEdit();
                          } else {
                            setIsTableEditEnabled(true);
                          }
                        }}
                        className={`inline-flex h-9 items-center justify-center rounded-full px-3 text-[11px] font-extrabold shadow-2xs transition cursor-pointer active:scale-[0.96] ${
                          isTableEditEnabled
                            ? 'bg-[#18181B] text-white'
                            : 'bg-[#0F766E] text-white hover:bg-[#115E59]'
                        }`}
                      >
                        {isTableEditEnabled ? '✓ Done' : '✏️ Edit'}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Collapsible Mobile Legend Popover */}
              {viewFormat === 'table' && isMobileLegendOpen ? (
                <div
                  role="region"
                  aria-label="Roster legend"
                  className="flex items-start justify-between gap-2 rounded-[14px] border border-[#E7E5E4] bg-white px-3 py-2 shadow-sm"
                >
                  <div className="min-w-0 flex-1">
                    <RosterLegendItems />
                  </div>
                  <button
                    type="button"
                    aria-label="Close legend"
                    onClick={() => setIsMobileLegendOpen(false)}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}
            </div>
          ) : (
            /* Desktop Sticky Month Picker + View Switcher Bar */
            <div className="sticky top-0 z-20 -mx-1 px-1 py-1.5 bg-[#FAF8F5]/95 backdrop-blur-xs space-y-2">
              <div className="relative flex items-center justify-center gap-5 rounded-[16px] border border-[#E7E5E4] bg-white px-4 py-1.5 shadow-2xs">
                <button
                  type="button"
                  onClick={handlePrevMonth}
                  aria-label="Previous Month"
                  title="Previous Month"
                  className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B] hover:bg-stone-100 transition cursor-pointer active:scale-[0.92]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => setIsMonthWheelOpen(true)}
                  title="Click to pick month"
                  className="cursor-pointer rounded-xl px-3 py-0.5 text-center transition hover:bg-[#FAF8F5]"
                >
                  <div className="text-[13.5px] font-extrabold text-[#18181B]">
                    {periodLabel} <span className="text-[10px] text-[#0F766E]">▾</span>
                  </div>
                  <div className="text-[9.5px] font-semibold text-[#78716C]">
                    {periodDates.length} Days · {periodStatusLabel}
                  </div>
                </button>

                <button
                  type="button"
                  disabled={isAtMaxAllowedMonth}
                  onClick={handleNextMonth}
                  aria-label="Next Month"
                  title={
                    isAtMaxAllowedMonth ? 'Upcoming draft months are not available' : 'Next Month'
                  }
                  className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B] hover:bg-stone-100 transition cursor-pointer active:scale-[0.92] disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>

              <div className="relative grid grid-cols-2 rounded-full bg-[#EAE4DA] p-[3px] select-none">
                <div
                  className={`absolute top-[3px] bottom-[3px] left-[3px] w-[calc(50%-3px)] rounded-full bg-[#18181B] shadow-[0_3px_10px_rgba(0,0,0,0.16)] transition-transform duration-200 ${
                    viewFormat === 'calendar' ? 'translate-x-full' : 'translate-x-0'
                  }`}
                />
                <button
                  type="button"
                  id="tab-btn-table"
                  data-testid="tab-btn-table"
                  onClick={() => setViewFormat('table')}
                  className={`relative z-10 py-2 text-xs font-extrabold transition-colors cursor-pointer ${
                    viewFormat === 'table' ? 'text-white' : 'text-[#57534E]'
                  }`}
                >
                  Table View
                </button>
                <button
                  type="button"
                  id="tab-btn-calendar"
                  data-testid="tab-btn-calendar"
                  onClick={() => setViewFormat('calendar')}
                  className={`relative z-10 py-2 text-xs font-extrabold transition-colors cursor-pointer ${
                    viewFormat === 'calendar' ? 'text-white' : 'text-[#57534E]'
                  }`}
                >
                  Month<span className="sr-only"> (Calendar View)</span>
                </button>
              </div>
            </div>
          )}

          {/* Desktop Owner-Only Read-Only Protection & Quick Shift Palette Bar (Table View) */}
          {!isMobileViewport &&
          isOwner &&
          !isLegacyReadOnly &&
          !isClosed &&
          viewFormat === 'table' ? (
            isTableEditEnabled ? (
              <div className="sticky top-2 z-30 rounded-[16px] border border-[#E7E5E4] bg-[#FAF8F5]/95 backdrop-blur-xs p-3 space-y-2.5 shadow-[0_8px_22px_-8px_rgba(24,24,27,0.16)]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
                    <span className="shrink-0 text-[10px] font-extrabold uppercase text-[#57534E] mr-1">
                      Edit Mode:
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setRosterEditMode('normal');
                        setQuickPaintCode(null);
                      }}
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
                        rosterEditMode === 'normal'
                          ? 'bg-[#18181B] text-white border-[#18181B]'
                          : 'bg-white text-[#57534E] border-[#E7E5E4]'
                      }`}
                    >
                      📋 Normal Roster
                    </button>
                    {isPlanning ? (
                      <button
                        type="button"
                        onClick={() => {
                          setRosterEditMode('fast');
                          setQuickPaintCode(null);
                        }}
                        className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
                          rosterEditMode === 'fast'
                            ? 'bg-[#0F766E] text-white border-[#0F766E]'
                            : 'bg-white text-[#0F766E] border-[#99F6E4]'
                        }`}
                      >
                        ⚡ Fast Edit
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setRosterEditMode('standby');
                        setQuickPaintCode(null);
                      }}
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
                        rosterEditMode === 'standby'
                          ? 'bg-[#B45309] text-white border-[#B45309]'
                          : 'bg-white text-[#57534E] border-[#E7E5E4]'
                      }`}
                    >
                      🟡 Standby Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRosterEditMode('extended');
                        setQuickPaintCode(null);
                      }}
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
                        rosterEditMode === 'extended'
                          ? 'bg-[#0F766E] text-white border-[#0F766E]'
                          : 'bg-white text-[#57534E] border-[#E7E5E4]'
                      }`}
                    >
                      🔵 Extended Edit
                    </button>
                    {isPlanning ? (
                      <button
                        type="button"
                        onClick={handleSyncAllExtended}
                        title="Auto-apply EX to AM/PM shifts in weeks with no night shifts (and clear EX in weeks with nights)"
                        className="shrink-0 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-1 text-[10.5px] font-extrabold text-[#0F766E] hover:bg-[#CCFBF1] cursor-pointer"
                      >
                        ✨ Sync EX
                      </button>
                    ) : null}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-extrabold text-[#57534E]">
                      {rosterEditMode === 'fast'
                        ? fastSelectedRangeKeys.size > 1
                          ? `${fastSelectedRangeKeys.size} cells selected`
                          : fastFocus
                            ? 'Press A/P/O/1/2/N/H/Del or Enter'
                            : 'Click any cell to start'
                        : rosterEditMode === 'standby'
                          ? 'Tap off/leave cell to toggle (S)'
                          : rosterEditMode === 'extended'
                            ? 'Tap working cell to toggle (X)'
                            : quickPaintCode !== null
                              ? `Painting: ${quickPaintCode || 'Clear'}`
                              : 'Pick stamp or tap cell'}
                    </span>
                    {quickPaintCode !== null &&
                    (rosterEditMode === 'normal' || rosterEditMode === 'fast') ? (
                      <button
                        type="button"
                        onClick={() => setQuickPaintCode(null)}
                        className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-1 text-[10px] font-bold text-[#57534E] cursor-pointer"
                      >
                        Exit Paint
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={handleExitTableEdit}
                      className="rounded-full bg-[#18181B] px-3 py-1 text-[10.5px] font-extrabold text-white cursor-pointer"
                    >
                      ✓ Done Editing
                    </button>
                  </div>
                </div>

                {rosterEditMode === 'fast' ? (
                  <div className="space-y-2">
                    <div className="rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2 text-[11px] font-bold text-[#0F766E]">
                      Fast Editing Mode Active (Table): Click any cell and press A (AM), P (PM), O
                      (OFF), 1/2 (ON1/ON2), N (PN), H (HKA), Del (Clear), or Enter to open the Quick
                      Shift Palette. Hold Shift + Arrow Keys (or Shift + Click) to fill a multi-cell
                      range at once. Nothing is sent over the network until you click Save Changes.
                    </div>
                    <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto py-0.5 px-0.5">
                      <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wide text-[#57534E] mr-0.5">
                        Fast Palette:
                      </span>
                      {PALETTE_CODES.map((c) => {
                        const isActive = quickPaintCode === c;
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => {
                              if (fastSelectedRangeKeys.size > 0) {
                                stageFastEditForKeys(fastSelectedRangeKeys, c);
                              } else {
                                setQuickPaintCode((prev) => (prev === c ? null : c));
                              }
                            }}
                            className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold cursor-pointer transition ${getShiftToneClasses(
                              c,
                            )} ${
                              isActive
                                ? 'ring-2 ring-[#18181B] ring-offset-1 scale-[1.05] shadow-xs'
                                : 'opacity-85 hover:opacity-100'
                            }`}
                          >
                            {c}
                          </button>
                        );
                      })}
                      <button
                        type="button"
                        onClick={() => {
                          if (fastSelectedRangeKeys.size > 0) {
                            stageFastEditForKeys(fastSelectedRangeKeys, '');
                          } else {
                            setQuickPaintCode((prev) => (prev === '' ? null : ''));
                          }
                        }}
                        className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-extrabold cursor-pointer transition ${
                          quickPaintCode === ''
                            ? 'bg-[#B91C1C] text-white border-[#B91C1C] ring-2 ring-[#18181B] ring-offset-1'
                            : 'bg-white text-[#B91C1C] border-[#FECACA] hover:bg-rose-50'
                        }`}
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                ) : rosterEditMode === 'normal' ? (
                  <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto py-0.5 px-0.5">
                    <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wide text-[#57534E] mr-0.5">
                      Fast Palette:
                    </span>
                    {PALETTE_CODES.map((c) => {
                      const isActive = quickPaintCode === c;
                      return (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setQuickPaintCode((prev) => (prev === c ? null : c))}
                          className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold cursor-pointer transition ${getShiftToneClasses(
                            c,
                          )} ${
                            isActive
                              ? 'ring-2 ring-[#18181B] ring-offset-1 scale-[1.05] shadow-xs'
                              : 'opacity-85 hover:opacity-100'
                          }`}
                        >
                          {c}
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      onClick={() => setQuickPaintCode((prev) => (prev === '' ? null : ''))}
                      className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-extrabold cursor-pointer transition ${
                        quickPaintCode === ''
                          ? 'bg-[#B91C1C] text-white border-[#B91C1C] ring-2 ring-[#18181B] ring-offset-1'
                          : 'bg-white text-[#B91C1C] border-[#FECACA] hover:bg-rose-50'
                      }`}
                    >
                      Clear
                    </button>
                  </div>
                ) : rosterEditMode === 'standby' ? (
                  <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] font-bold text-[#92400E]">
                    Standby Edit Mode: Click any off/leave cell to toggle Standby (S). Working
                    shifts are dimmed.
                  </div>
                ) : (
                  <div className="rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2 text-[11px] font-bold text-[#0F766E]">
                    Extended Edit Mode: Click any working shift cell to toggle Extended (EX).
                    Non-working shifts are dimmed.
                  </div>
                )}

                {/* Undo / Redo / Sync Status Footer */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE6] pt-2">
                  {Object.keys(pendingFastEdits).length > 0 ? (
                    <div className="flex items-center gap-2">
                      <span className="text-[10.5px] font-extrabold text-[#B45309]">
                        {Object.keys(pendingFastEdits).length} unsaved change
                        {Object.keys(pendingFastEdits).length === 1 ? '' : 's'}
                      </span>
                      <button
                        type="button"
                        disabled={batchSaveDraftMutation.isPending}
                        onClick={handleSaveFastEdits}
                        className="rounded-full bg-[#0F766E] px-3 py-1 text-[10.5px] font-extrabold text-white hover:bg-[#0D9488] disabled:opacity-50 cursor-pointer"
                      >
                        {batchSaveDraftMutation.isPending ? 'Saving...' : 'Save Changes'}
                      </button>
                      <button
                        type="button"
                        disabled={batchSaveDraftMutation.isPending}
                        onClick={() => {
                          setPendingFastEdits({});
                          setEditUndoStack((prev) => prev.filter((s) => s.kind !== 'staged'));
                          setEditRedoStack((prev) => prev.filter((s) => s.kind !== 'staged'));
                          showToast('Discarded unsaved edits');
                        }}
                        className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-1 text-[10px] font-bold text-[#57534E] hover:bg-stone-100 cursor-pointer"
                      >
                        Discard All
                      </button>
                    </div>
                  ) : (
                    <span className="text-[10.5px] font-bold text-[#047857]">
                      {upsertMutation.isPending ||
                      deleteMutation.isPending ||
                      batchSaveDraftMutation.isPending
                        ? 'Saving change...'
                        : 'All changes saved ✓'}
                    </span>
                  )}
                  <div className="flex flex-wrap items-center gap-2">
                    <RosterLegendItems />
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label="Undo last edit"
                        title="Undo last step (Ctrl+Z)"
                        disabled={editUndoStack.length === 0}
                        onClick={handleUndoStep}
                        className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-0.5 text-[10px] font-extrabold text-[#18181B] hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                      >
                        ↩ Undo{editUndoStack.length > 0 ? ` (${editUndoStack.length})` : ''}
                      </button>
                      <button
                        type="button"
                        aria-label="Redo edit"
                        title="Redo step (Ctrl+Y)"
                        disabled={editRedoStack.length === 0}
                        onClick={handleRedoStep}
                        className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-0.5 text-[10px] font-extrabold text-[#18181B] hover:bg-stone-100 disabled:opacity-40 cursor-pointer"
                      >
                        ↪ Redo{editRedoStack.length > 0 ? ` (${editRedoStack.length})` : ''}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#E7E5E4] bg-[#FAF8F5] px-3.5 py-2">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 min-w-0">
                  <span className="shrink-0 text-[11px] font-bold text-[#57534E]">
                    🔒 Read-Only Protection Active ({periodStatusLabel})
                  </span>
                  <span className="hidden xl:inline text-[#D6D3D1]">|</span>
                  <RosterLegendItems />
                </div>
                <button
                  type="button"
                  onClick={() => setIsTableEditEnabled(true)}
                  className="shrink-0 rounded-full bg-[#0F766E] px-3.5 py-1 text-[11px] font-extrabold text-white shadow-2xs hover:bg-[#115E59] transition cursor-pointer"
                >
                  ✏️ Edit Roster
                </button>
              </div>
            )
          ) : !isMobileViewport && viewFormat === 'table' ? (
            <div className="rounded-[14px] border border-[#E7E5E4] bg-[#FAF8F5] px-3.5 py-2">
              <RosterLegendItems />
            </div>
          ) : null}
        </>
      ) : null}

      {/* Main Content Area */}
      {isPeriodLoading || isStaffLoading || (isEnforced && isPlannedLoading) ? (
        <SkeletonRosterWorkspace label={`Loading roster workspace for ${periodLabel}...`} />
      ) : staffList.length === 0 ? (
        <SurfaceCard variant="solid" className="p-8 text-center space-y-3">
          <ShieldAlert className="mx-auto h-8 w-8 text-warning" />
          <h2 className="text-base font-semibold text-text-primary">
            No Active Staff in Directory
          </h2>
          <p className="text-xs text-text-secondary">
            Add staff members in the Staff Directory before generating or editing the draft roster.
          </p>
          <Link
            to="/admin/staff"
            className="inline-flex items-center rounded-xl bg-brand-primary px-4 py-2 text-xs font-medium text-text-inverse hover:bg-brand-primary-hover"
          >
            Go to Staff Directory
          </Link>
        </SurfaceCard>
      ) : viewMode === 'changes' ? (
        <AmendmentHistoryList
          periodId={periodId}
          periodLabel={periodLabel}
          isOwner={isOwner}
          staffList={staffList}
          events={amendmentEvents}
          plannedAssignments={plannedAssignments}
          currentAssignments={currentAssignments}
          isLoading={isAmendmentsLoading}
          onOpenAmend={() => {
            setAmendModalPrefill(null);
            setIsAmendModalOpen(true);
          }}
        />
      ) : viewFormat === 'calendar' ? (
        <RosterCalendarView
          periodDates={periodDates}
          staffList={calendarStaffList}
          assignments={enrichedDisplay.assignments}
          epAssignments={epAssignments}
          holidays={publicHolidays as PublicHolidayEntry[]}
          isEditable={isOwner}
          periodLabel={periodLabel}
          isPublished={isEnforced || isClosed}
          statusLabel={periodStatusLabel}
          currentUserName={user?.rosterName || user?.displayName}
          currentUserId={user?.staffId}
          onOpenPdfExport={() => setIsPdfExportModalOpen(true)}
          onUpdateEpAssignment={handleUpdateEpAssignment}
          onBatchUpdateEpAssignments={handleBatchUpdateEpAssignments}
        />
      ) : (
        <div className={isMobileViewport && isTableEditEnabled ? 'pb-40 space-y-2' : 'space-y-2'}>
          {/* Mobile Quick Focus Chips: Jump to Today & My Row */}
          {isMobileViewport && (hasTodayInPeriod || currentUserInStaffList) ? (
            <div className="flex items-center gap-1.5">
              {hasTodayInPeriod ? (
                <button
                  type="button"
                  onClick={handleJumpToToday}
                  className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3 text-[11px] font-extrabold text-[#0F766E] hover:bg-[#CCFBF1] transition cursor-pointer active:scale-[0.96]"
                >
                  <CalendarDays className="h-3.5 w-3.5" />
                  <span>Today</span>
                </button>
              ) : null}
              {currentUserInStaffList ? (
                <button
                  type="button"
                  aria-pressed={effectiveOnlyMyRow}
                  onClick={() => setOnlyMyRow((prev) => !prev)}
                  className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-extrabold transition cursor-pointer active:scale-[0.96] ${
                    effectiveOnlyMyRow
                      ? 'border-[#18181B] bg-[#18181B] text-white'
                      : 'border-[#E7E5E4] bg-white text-[#57534E] hover:border-stone-400'
                  }`}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span>My Row</span>
                </button>
              ) : null}
            </div>
          ) : null}

          <RosterGrid
            periodDates={periodDates}
            staffList={displayedGridStaffList}
            assignments={tableAssignments}
            explicitAssignmentKeys={isPlanning ? explicitDraftAssignmentKeys : undefined}
            shiftDefinitions={shiftDefinitions}
            holidays={publicHolidays as PublicHolidayEntry[]}
            isEditable={isGridInteractive}
            isTableEditEnabled={isTableEditEnabled}
            rosterEditMode={rosterEditMode}
            selectedCell={
              selectedCell ? { staffId: selectedCell.staff.id, date: selectedCell.date } : null
            }
            selectedRangeKeys={fastSelectedRangeKeys}
            dirtyCellKeys={dirtyCellKeys}
            requests={enrichedDisplay.requests}
            amendedCellKeys={amendedCellKeys}
            hideLegend
            showMemberInsights={isOwner}
            goffByStaff={isOwner ? goffByStaff : undefined}
            ghkaByStaff={isOwner ? ghkaByStaff : undefined}
            memberIssues={isOwner ? rulesOutput?.issues : undefined}
            customSemantics={ruleConfig.semantics}
            onJumpToIssue={isOwner ? handleJumpToIssue : undefined}
            onSelectCell={handleCellSelect}
            onBlockedEditTap={() => showToast('Tap "Edit Roster" to edit')}
            currentUserId={user?.staffId}
            currentUserStaffCode={user?.staffCode}
            todayIsoDate={todayIsoDate}
            scrollContainerRef={rosterGridScrollRef}
            canEditCellNotes={
              isOwner && !isLegacyReadOnly && !isClosed && (isPlanning || viewMode === 'current')
            }
            isSavingCellNote={upsertMutation.isPending || submitAmendmentMutation.isPending}
            onSaveCellNote={handleSaveCellNote}
          />

          {/* Owner-Only Tallies, Admin Monthly Memo, Rules Engine & Snapshot Archive */}
          {isOwner ? (
            <>
              <RosterTallyTables
                periodDates={periodDates}
                staffList={enrichedDisplay.staffList}
                assignments={tableAssignments}
                requests={enrichedDisplay.requests}
                goffByStaff={goffByStaff}
                previousMonthLabel={
                  domainPeriod.periodStart > GOFF_ROLLOVER_START_DATE
                    ? previousMonthLabel
                    : undefined
                }
                syncedThresholds={syncedTallyThresholds}
                staffingThresholds={ruleConfig.staffingThresholds}
                holidays={publicHolidays as PublicHolidayEntry[]}
                isSavingThresholds={
                  updateRuleVersionMutation.isPending || updateStaffingThresholdsMutation.isPending
                }
                onSaveThresholds={
                  isOwner && ruleVersionRow
                    ? async (next) => {
                        try {
                          const existingConfig =
                            (ruleVersionRow.config as Record<string, unknown>) ?? {};
                          await updateStaffingThresholdsMutation.mutateAsync(
                            buildStaffingThresholdInputsFromTally(next, thresholdsRows),
                          );
                          await updateRuleVersionMutation.mutateAsync({
                            id: ruleVersionRow.id,
                            effectiveFrom: ruleVersionRow.effective_from,
                            effectiveTo: ruleVersionRow.effective_to,
                            config: {
                              ...existingConfig,
                              tally_thresholds: { ...next },
                            } as unknown as Json,
                            changeSummary: 'Synced roster alert thresholds with staffing minimums',
                          });
                          showToast('Alert thresholds synced with Rules & Policies ✓');
                        } catch (err) {
                          handleSaveError(err);
                          throw err;
                        }
                      }
                    : undefined
                }
                isSavingGoffBaseline={
                  upsertGoffBaselineMutation.isPending || deleteGoffBaselineMutation.isPending
                }
                onSaveGoffBaseline={(staffId, amount) => {
                  upsertGoffBaselineMutation.mutate(
                    { staffId, amount },
                    {
                      onSuccess: () => showToast('GOFF baseline updated ✓'),
                      onError: (err) => handleSaveError(err),
                    },
                  );
                }}
                onResetGoffBaseline={(staffId) => {
                  deleteGoffBaselineMutation.mutate(
                    { staffId },
                    {
                      onSuccess: () => showToast('GOFF baseline reset to auto carry-forward ✓'),
                      onError: (err) => handleSaveError(err),
                    },
                  );
                }}
              />

              <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-3.5 sm:p-4 shadow-[0_6px_22px_-6px_rgba(28,25,23,0.07)]">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-[#0F766E] shrink-0" />
                    <h3 className="text-[12.5px] font-extrabold text-[#18181B]">
                      Admin Monthly Memo — {periodLabel}
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    {isMemoDirty ? (
                      <span className="text-[10.5px] font-bold text-[#D97706]">Unsaved</span>
                    ) : serverMemo ? (
                      <span className="text-[10.5px] font-bold text-[#0F766E]">Saved ✓</span>
                    ) : null}
                    <button
                      type="button"
                      disabled={!isMemoDirty || updateMemoMutation.isPending}
                      onClick={() => {
                        updateMemoMutation.mutate(adminMemoDraft, {
                          onSuccess: () => showToast('Monthly admin memo saved ✓'),
                          onError: (err) => handleSaveError(err),
                        });
                      }}
                      className="rounded-full bg-[#18181B] px-3 py-1 text-[11px] font-extrabold text-white hover:bg-[#27272A] disabled:opacity-40 transition cursor-pointer"
                    >
                      {updateMemoMutation.isPending ? 'Saving...' : 'Save Memo'}
                    </button>
                  </div>
                </div>
                <textarea
                  value={adminMemoDraft}
                  onChange={(e) => setAdminMemoDraft(e.target.value)}
                  rows={2}
                  placeholder={`Private planning notes, staffing reminders, or swap memos for ${periodLabel}...`}
                  className="w-full rounded-[14px] border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-medium text-[#18181B] placeholder:text-[#A8A29E] focus:border-[#0F766E] focus:bg-white focus:outline-none resize-y"
                />
              </div>

              {rulesOutput ? (
                <RosterIssuesPanel issues={rulesOutput.issues} onSelectIssue={handleJumpToIssue} />
              ) : null}

              {periodRow ? (
                <RosterSnapshotBar
                  periodId={periodRow.id}
                  periodYear={yyyy}
                  periodMonth={mm}
                  periodStart={`${yyyy}-${mm}-01`}
                  periodRevision={periodRow.revision}
                  staffList={moStaffList}
                  assignments={activeAssignments}
                  shiftDefinitions={shiftDefinitions}
                  epAssignments={epAssignments}
                  holidays={publicHolidays as PublicHolidayEntry[]}
                  isOwner={isOwner}
                />
              ) : null}
            </>
          ) : null}
        </div>
      )}

      {/* Mobile Bottom-Docked Edit Tray (Replaces top sticky bar to prevent collisions) */}
      {isMobileViewport &&
      isOwner &&
      !isLegacyReadOnly &&
      !isClosed &&
      viewMode !== 'changes' &&
      viewFormat === 'table' &&
      isTableEditEnabled ? (
        <div
          data-testid="mobile-edit-tray"
          className="fixed bottom-0 left-0 right-0 z-[45] rounded-t-[22px] border-t border-[#E7E5E4] bg-white/98 backdrop-blur-md px-3 pt-2.5 pb-[calc(12px+env(safe-area-inset-bottom))] shadow-[0_-10px_28px_rgba(24,24,27,0.18)] space-y-2 lg:hidden"
        >
          {/* Tray Row 1: Mode Chips + Done */}
          <div className="flex items-center justify-between gap-2">
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto min-w-0">
              <button
                type="button"
                onClick={() => {
                  setRosterEditMode('normal');
                  setQuickPaintCode(null);
                }}
                className={`shrink-0 min-h-[34px] rounded-full border px-3 text-[11px] font-bold cursor-pointer ${
                  rosterEditMode === 'normal'
                    ? 'bg-[#18181B] text-white border-[#18181B]'
                    : 'bg-white text-[#57534E] border-[#E7E5E4]'
                }`}
              >
                📋 Normal
              </button>
              <button
                type="button"
                onClick={() => {
                  setRosterEditMode('standby');
                  setQuickPaintCode(null);
                }}
                className={`shrink-0 min-h-[34px] rounded-full border px-3 text-[11px] font-bold cursor-pointer ${
                  rosterEditMode === 'standby'
                    ? 'bg-[#B45309] text-white border-[#B45309]'
                    : 'bg-white text-[#57534E] border-[#E7E5E4]'
                }`}
              >
                🟡 Standby (S)
              </button>
              <button
                type="button"
                onClick={() => {
                  setRosterEditMode('extended');
                  setQuickPaintCode(null);
                }}
                className={`shrink-0 min-h-[34px] rounded-full border px-3 text-[11px] font-bold cursor-pointer ${
                  rosterEditMode === 'extended'
                    ? 'bg-[#0F766E] text-white border-[#0F766E]'
                    : 'bg-white text-[#57534E] border-[#E7E5E4]'
                }`}
              >
                🔵 Extended (EX)
              </button>
              {isPlanning ? (
                <button
                  type="button"
                  onClick={handleSyncAllExtended}
                  className="shrink-0 min-h-[34px] rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3 text-[11px] font-extrabold text-[#0F766E] cursor-pointer"
                >
                  ✨ Sync EX
                </button>
              ) : null}
            </div>
            <button
              type="button"
              aria-label="Done Editing"
              onClick={handleExitTableEdit}
              className="shrink-0 min-h-[34px] rounded-full bg-[#18181B] px-3 text-[11px] font-extrabold text-white cursor-pointer"
            >
              ✓ Done
            </button>
          </div>

          {/* Tray Row 2: 1-Tap Paint Stamps or Compact Hint */}
          {rosterEditMode === 'normal' ? (
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto py-0.5">
              {PALETTE_CODES.map((c) => {
                const isActive = quickPaintCode === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setQuickPaintCode((prev) => (prev === c ? null : c))}
                    className={`shrink-0 min-h-[34px] rounded-full px-3 text-[11px] font-extrabold cursor-pointer transition ${getShiftToneClasses(
                      c,
                    )} ${
                      isActive
                        ? 'ring-2 ring-[#18181B] ring-offset-1 scale-[1.04] shadow-xs'
                        : 'opacity-90'
                    }`}
                  >
                    {c}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setQuickPaintCode((prev) => (prev === '' ? null : ''))}
                className={`shrink-0 min-h-[34px] rounded-full border px-3 text-[11px] font-extrabold cursor-pointer transition ${
                  quickPaintCode === ''
                    ? 'bg-[#B91C1C] text-white border-[#B91C1C] ring-2 ring-[#18181B] ring-offset-1'
                    : 'bg-white text-[#B91C1C] border-[#FECACA]'
                }`}
              >
                Clear
              </button>
              {quickPaintCode !== null ? (
                <button
                  type="button"
                  onClick={() => setQuickPaintCode(null)}
                  className="shrink-0 min-h-[34px] rounded-full border border-[#E7E5E4] bg-[#FAF8F5] px-3 text-[11px] font-bold text-[#57534E] cursor-pointer"
                >
                  Exit Paint
                </button>
              ) : null}
            </div>
          ) : rosterEditMode === 'standby' ? (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-1.5 text-[11px] font-bold text-[#92400E]">
              Tap off/leave cell to toggle Standby (S)
            </div>
          ) : (
            <div className="rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3 py-1.5 text-[11px] font-bold text-[#0F766E]">
              Tap working cell to toggle Extended (EX)
            </div>
          )}

          {/* Tray Row 3: Undo/Redo + Save Status */}
          <div className="flex items-center justify-between gap-2 border-t border-[#EFECE6] pt-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label="Undo last edit"
                disabled={editUndoStack.length === 0}
                onClick={handleUndoStep}
                className="min-h-[34px] rounded-full border border-[#E7E5E4] bg-white px-3 text-[11px] font-extrabold text-[#18181B] disabled:opacity-40 cursor-pointer"
              >
                ↩ Undo{editUndoStack.length > 0 ? ` (${editUndoStack.length})` : ''}
              </button>
              <button
                type="button"
                aria-label="Redo edit"
                disabled={editRedoStack.length === 0}
                onClick={handleRedoStep}
                className="min-h-[34px] rounded-full border border-[#E7E5E4] bg-white px-3 text-[11px] font-extrabold text-[#18181B] disabled:opacity-40 cursor-pointer"
              >
                ↪ Redo{editRedoStack.length > 0 ? ` (${editRedoStack.length})` : ''}
              </button>
            </div>
            {Object.keys(pendingFastEdits).length > 0 ? (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={batchSaveDraftMutation.isPending}
                  onClick={() => {
                    setPendingFastEdits({});
                    setEditUndoStack((prev) => prev.filter((s) => s.kind !== 'staged'));
                    setEditRedoStack((prev) => prev.filter((s) => s.kind !== 'staged'));
                    showToast('Discarded unsaved edits');
                  }}
                  className="min-h-[34px] rounded-full border border-[#E7E5E4] bg-white px-2.5 text-[11px] font-bold text-[#57534E] cursor-pointer"
                >
                  Discard
                </button>
                <button
                  type="button"
                  disabled={batchSaveDraftMutation.isPending}
                  onClick={handleSaveFastEdits}
                  className="min-h-[34px] rounded-full bg-[#0F766E] px-3 text-[11px] font-extrabold text-white disabled:opacity-50 cursor-pointer"
                >
                  {batchSaveDraftMutation.isPending
                    ? 'Saving...'
                    : `Save (${Object.keys(pendingFastEdits).length})`}
                </button>
              </div>
            ) : (
              <span className="text-[11px] font-bold text-[#047857]">
                {upsertMutation.isPending ||
                deleteMutation.isPending ||
                batchSaveDraftMutation.isPending
                  ? 'Saving...'
                  : 'Saved ✓'}
              </span>
            )}
          </div>
        </div>
      ) : null}

      {/* Mobile Owner More Actions Bottom Sheet */}
      {isMobileViewport && isOwner && isMobileActionsOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Roster actions"
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/45 backdrop-blur-[2px] lg:hidden"
          onClick={() => setIsMobileActionsOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-t-[24px] bg-white p-4 pb-[calc(20px+env(safe-area-inset-bottom))] shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#EFECE6] pb-2.5">
              <div className="min-w-0">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.06em] text-[#0F766E]">
                  Owner Actions
                </div>
                <h2 className="truncate text-sm font-extrabold text-[#18181B]">
                  Roster Actions · {periodLabel}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close roster actions"
                onClick={() => setIsMobileActionsOpen(false)}
                className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isEnforced ? (
              <div className="space-y-1.5">
                <div className="text-[10px] font-extrabold uppercase tracking-[0.05em] text-[#78716C]">
                  Lifecycle View
                </div>
                <div className="grid grid-cols-1 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('current');
                      setIsMobileActionsOpen(false);
                    }}
                    className={`flex min-h-[42px] items-center justify-between rounded-2xl border px-3.5 text-xs font-extrabold cursor-pointer ${
                      viewMode === 'current'
                        ? 'border-[#18181B] bg-[#18181B] text-white'
                        : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B]'
                    }`}
                  >
                    <span>⚡ Current Active</span>
                    {viewMode === 'current' ? <span>Active</span> : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('planned');
                      setIsMobileActionsOpen(false);
                    }}
                    className={`flex min-h-[42px] items-center justify-between rounded-2xl border px-3.5 text-xs font-extrabold cursor-pointer ${
                      viewMode === 'planned'
                        ? 'border-[#18181B] bg-[#18181B] text-white'
                        : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B]'
                    }`}
                  >
                    <span>🔒 Original Planned</span>
                    {viewMode === 'planned' ? <span>Active</span> : null}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMode('changes');
                      setIsMobileActionsOpen(false);
                    }}
                    className={`flex min-h-[42px] items-center justify-between rounded-2xl border px-3.5 text-xs font-extrabold cursor-pointer ${
                      viewMode === 'changes'
                        ? 'border-[#18181B] bg-[#18181B] text-white'
                        : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#18181B]'
                    }`}
                  >
                    <span>📜 Changes &amp; Audit ({amendmentEvents.length})</span>
                    {viewMode === 'changes' ? <span>Active</span> : null}
                  </button>
                </div>
              </div>
            ) : null}

            <div className="space-y-1.5">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.05em] text-[#78716C]">
                Operations
              </div>
              <div className="space-y-1.5">
                {canExportRoster ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileActionsOpen(false);
                      setIsPdfExportModalOpen(true);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-2xl border border-[#E7E5E4] bg-white px-3.5 text-left text-xs font-extrabold text-[#18181B] hover:bg-[#FAF8F5] cursor-pointer"
                  >
                    <span>📄</span>
                    <span>Export PDF</span>
                  </button>
                ) : null}

                {isEnforced && !isLegacyReadOnly ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileActionsOpen(false);
                      setIsBroadcastTelegramOpen(true);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-2xl border border-[#99F6E4] bg-[#F0FDFA] px-3.5 text-left text-xs font-extrabold text-[#0F766E] cursor-pointer"
                  >
                    <span>📣</span>
                    <span>Broadcast Telegram</span>
                  </button>
                ) : null}

                {!isLegacyReadOnly && isEnforced ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileActionsOpen(false);
                      setIsCloseModalOpen(true);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-2xl border border-[#E7E5E4] bg-white px-3.5 text-left text-xs font-extrabold text-[#18181B] hover:bg-[#FAF8F5] cursor-pointer"
                  >
                    <CheckCircle2 className="h-4 w-4 text-[#0F766E]" />
                    <span>Close Period</span>
                  </button>
                ) : null}

                {!isLegacyReadOnly && isClosed ? (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMobileActionsOpen(false);
                      setIsCloseModalOpen(true);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-2xl border border-[#E7E5E4] bg-white px-3.5 text-left text-xs font-extrabold text-[#18181B] hover:bg-[#FAF8F5] cursor-pointer"
                  >
                    <Unlock className="h-4 w-4 text-[#0F766E]" />
                    <span>Reopen Period</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={isRefreshing}
                  onClick={() => {
                    setIsMobileActionsOpen(false);
                    void handleRefreshRoster();
                  }}
                  className="flex min-h-[44px] w-full items-center gap-2.5 rounded-2xl border border-[#E7E5E4] bg-white px-3.5 text-left text-xs font-extrabold text-[#57534E] hover:bg-[#FAF8F5] disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`h-4 w-4 text-[#0F766E] ${isRefreshing ? 'animate-spin' : ''}`}
                  />
                  <span>Refresh Latest Data</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Mobile Rotated Landscape Roster Overlay — Fits full rotated screen width with zero horizontal scroll */}
      {isRotatedOverlayOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Rotated Full Roster Landscape View"
          className="fixed inset-0 z-[70] flex items-center justify-center overflow-hidden bg-[#FAF8F5] lg:hidden"
        >
          <div className="flex h-[calc(100dvw-12px)] w-[calc(100dvh-12px)] shrink-0 rotate-90 flex-col rounded-2xl border border-[#E7E5E4] bg-white p-2 shadow-2xl">
            <div className="mb-1 flex shrink-0 items-center justify-between gap-2">
              <span className="truncate text-[11px] font-extrabold text-[#18181B]">
                {periodLabel} · Full Roster (Landscape)
              </span>
              <button
                type="button"
                onClick={() => setIsRotatedOverlayOpen(false)}
                className="shrink-0 rounded-full bg-[#18181B] px-2.5 py-0.5 text-[10px] font-extrabold text-white cursor-pointer"
              >
                ✕ Exit Rotate
              </button>
            </div>
            <div className="flex-1 overflow-y-auto overflow-x-hidden rounded-[10px] border border-[#F4EFE6]">
              <table className="w-full table-fixed border-collapse text-center">
                <thead>
                  <tr className="border-b border-[#E7E5E4] bg-[#FAF8F5]">
                    <th className="sticky top-0 z-10 w-[52px] border-r border-[#E7E5E4] bg-[#FAF8F5] px-1 py-1 text-left text-[8px] font-extrabold text-[#57534E]">
                      Staff
                    </th>
                    {periodDates.map((d) => {
                      const utcDay = new Date(`${d}T00:00:00Z`).getUTCDay();
                      const isSunday = utcDay === 0;
                      const isWeekend = utcDay === 0 || utcDay === 6;
                      const isHoliday = publicHolidays.some((h) => h.date === d);
                      return (
                        <th
                          key={d}
                          className={`sticky top-0 py-1 text-[7.5px] font-extrabold leading-none ${
                            isSunday
                              ? 'border-r-2 border-r-[#D6D3D1]'
                              : 'border-r border-r-[#F4EFE6]'
                          } ${
                            isHoliday
                              ? 'bg-[#FFE4E6] text-[#BE123C]'
                              : isWeekend
                                ? 'bg-[#FEF3C7] text-[#B45309]'
                                : 'bg-[#FAF8F5] text-[#57534E]'
                          }`}
                        >
                          {parseInt(d.slice(8, 10), 10)}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {enrichedDisplay.staffList.map((s) => {
                    const isCurrentUserRow =
                      (user?.staffId != null && s.id === user.staffId) ||
                      (Boolean(user?.staffCode) && s.staffCode === user?.staffCode);
                    return (
                      <tr
                        key={s.id}
                        data-current-user-row={isCurrentUserRow ? 'true' : undefined}
                        className={
                          isCurrentUserRow
                            ? 'border-t border-b border-[#0F766E]/40 bg-[#CCFBF1]/55 ring-1 ring-inset ring-[#0F766E]/70'
                            : 'border-b border-[#F4EFE6]'
                        }
                      >
                        <td
                          className={`truncate px-1 py-0.5 text-left text-[8px] font-extrabold ${
                            isCurrentUserRow
                              ? 'border-l-2 border-l-[#0F766E] border-r border-r-[#0F766E]/40 bg-[#CCFBF1] text-[#0F766E]'
                              : 'border-r border-[#E7E5E4] bg-white text-[#18181B]'
                          }`}
                        >
                          {s.rosterName.replace(/^Dr\.?\s+/i, '')}
                        </td>
                        {periodDates.map((d) => {
                          const isSunday = new Date(`${d}T00:00:00Z`).getUTCDay() === 0;
                          const code =
                            enrichedDisplay.assignments.find(
                              (a) => a.staffId === s.id && a.dutyDate === d,
                            )?.shiftCode ?? '';
                          return (
                            <td
                              key={d}
                              className={`p-[0.5px] ${
                                isSunday
                                  ? 'border-r-2 border-r-[#D6D3D1]'
                                  : 'border-r border-r-[#FAF8F5]'
                              } ${isCurrentUserRow ? 'bg-[#CCFBF1]/45' : ''}`}
                            >
                              <span
                                className={`block w-full truncate rounded-[3px] py-[2px] text-[6.5px] font-extrabold leading-none tracking-tighter ${getShiftToneClasses(
                                  code,
                                )}`}
                              >
                                {code || '·'}
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}

      {/* Month / Year Wheel Picker Modal */}
      {(() => {
        return (
          <MonthYearWheelModal
            isOpen={isMonthWheelOpen}
            onClose={() => setIsMonthWheelOpen(false)}
            title="Select Roster Month"
            subtitle={
              isRestrictedToCurrentAndPast
                ? 'Current & previous months only'
                : 'Current/previous = Published · Upcoming = Draft'
            }
            selectedYear={parseInt(yyyy, 10)}
            selectedMonth={parseInt(mm, 10)}
            shortcutLabel="Current"
            shortcutYear={Number(currentMalaysiaPeriod.year)}
            shortcutMonth={Number(currentMalaysiaPeriod.month)}
            maxYear={isRestrictedToCurrentAndPast ? Number(currentMalaysiaPeriod.year) : undefined}
            maxMonth={
              isRestrictedToCurrentAndPast ? Number(currentMalaysiaPeriod.month) : undefined
            }
            onSelect={(yr, mo) => handleMonthChange(String(yr), String(mo).padStart(2, '0'))}
          />
        );
      })()}

      {/* Fast Edit Quick Shift Palette Modal (Enter key in Fast Edit Mode) */}
      {(() => {
        const fastStaff = fastFocus ? enrichedDisplay.staffList[fastFocus.staffIdx] : undefined;
        const fastDate = fastFocus ? periodDates[fastFocus.dateIdx] : undefined;
        if (!isFastPaletteModalOpen || !isPlanning || !fastStaff || !fastDate) return null;
        return (
          <ShiftPickerModal
            isOpen={isFastPaletteModalOpen}
            staff={fastStaff}
            date={fastDate}
            currentCode={
              tableAssignments.find((a) => a.staffId === fastStaff.id && a.dutyDate === fastDate)
                ?.shiftCode
            }
            moNote={
              periodShiftRequests.find(
                (r) => String(r.staff_id) === String(fastStaff.id) && r.date === fastDate,
              )?.note
            }
            shiftDefinitions={shiftDefinitions}
            onClose={() => setIsFastPaletteModalOpen(false)}
            onSelectShift={(code) => {
              if (fastSelectedRangeKeys.size > 0) {
                const currentCode = fastStaff
                  ? tableAssignments.find(
                      (a) => a.staffId === fastStaff.id && a.dutyDate === fastDate,
                    )?.shiftCode
                  : undefined;
                const isManualExtendedToggleOnly =
                  fastSelectedRangeKeys.size === 1 &&
                  Boolean(currentCode) &&
                  normalizeShiftCode(currentCode).base === normalizeShiftCode(code).base &&
                  stripShiftModifiers(currentCode).isExtended !==
                    stripShiftModifiers(code).isExtended;
                stageFastEditForKeys(fastSelectedRangeKeys, code, {
                  skipAutoEx: isManualExtendedToggleOnly,
                });
              }
            }}
            onClearShift={() => {
              if (fastSelectedRangeKeys.size > 0) {
                stageFastEditForKeys(fastSelectedRangeKeys, '');
              }
            }}
          />
        );
      })()}

      {/* Shift Picker Modal (Pre-Month Planning Mode Only) */}
      {selectedCell && isPlanning ? (
        <ShiftPickerModal
          isOpen={Boolean(selectedCell)}
          staff={selectedCell.staff}
          date={selectedCell.date}
          currentCode={selectedCell.currentCode}
          initialNote={selectedCell.initialNote}
          moNote={
            periodShiftRequests.find(
              (r) =>
                String(r.staff_id) === String(selectedCell.staff.id) &&
                r.date === selectedCell.date,
            )?.note
          }
          shiftDefinitions={shiftDefinitions}
          onClose={() => setSelectedCell(null)}
          onSelectShift={(code, note) => {
            const isManualExtendedToggleOnly =
              Boolean(selectedCell.currentCode) &&
              normalizeShiftCode(selectedCell.currentCode).base === normalizeShiftCode(code).base &&
              stripShiftModifiers(selectedCell.currentCode).isExtended !==
                stripShiftModifiers(code).isExtended;
            applyDraftEditWithAutoEx(
              [
                {
                  staffId: selectedCell.staff.id,
                  dutyDate: selectedCell.date,
                  nextCode: code,
                  cellNote: note,
                },
              ],
              { skipAutoEx: isManualExtendedToggleOnly },
            );
          }}
          onClearShift={() => {
            applyDraftEditWithAutoEx([
              {
                staffId: selectedCell.staff.id,
                dutyDate: selectedCell.date,
                nextCode: '',
              },
            ]);
          }}
        />
      ) : null}

      {/* Amend Roster Modal */}
      {isAmendModalOpen ? (
        <AmendRosterModal
          isOpen={isAmendModalOpen}
          onClose={() => {
            setIsAmendModalOpen(false);
            setAmendModalPrefill(null);
          }}
          periodId={periodId}
          periodDates={periodDates}
          staffList={moStaffList}
          shiftDefinitions={shiftDefinitions}
          currentAssignments={currentAssignments}
          shiftSemantics={ruleConfig.semantics ?? []}
          initialStaffId={amendModalPrefill?.staffId}
          initialDate={amendModalPrefill?.date}
          initialShiftCode={amendModalPrefill?.shiftCode}
        />
      ) : null}

      {/* Roster PDF Export Modal */}
      {isPdfExportModalOpen && periodRow && canExportRoster ? (
        <RosterExportModal
          isOpen={isPdfExportModalOpen}
          onClose={() => setIsPdfExportModalOpen(false)}
          periodYear={yyyy}
          periodMonth={mm}
          periodStart={periodRow.period_start}
          periodRevision={periodRow.revision ?? 0}
          staffList={moStaffList}
          allStaffList={staffList}
          assignments={activeAssignments}
          shiftDefinitions={shiftDefinitions}
          epAssignments={epAssignments}
          holidays={publicHolidays as PublicHolidayEntry[]}
          allowMoOnlyLayout={allowMoOnlyExport}
        />
      ) : null}

      {/* Close / Reconcile Modal */}
      {isCloseModalOpen ? (
        <CloseReconcileModal
          isOpen={isCloseModalOpen}
          onClose={() => setIsCloseModalOpen(false)}
          periodId={periodId}
          periodLabel={periodLabel}
          isClosed={isClosed}
          plannedCount={plannedAssignments.length}
          amendmentCount={amendmentEvents.length}
          accruedGoffCandidates={accruedGoffCandidates}
          staffList={moStaffList}
        />
      ) : null}
      {isBroadcastTelegramOpen ? (
        <TelegramNotifyModal
          key={`broadcast-${periodId}`}
          isOpen={isBroadcastTelegramOpen}
          onClose={() => setIsBroadcastTelegramOpen(false)}
          mode="published_broadcast"
          periodId={periodId}
          periodLabel={periodLabel}
          staffList={moStaffList}
        />
      ) : null}
    </div>
  );
}
