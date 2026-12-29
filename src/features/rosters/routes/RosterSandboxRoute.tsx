import { useCallback, useEffect, useMemo, useState } from 'react';
import { FlaskConical, Plus, RotateCcw, Trash2, UserPlus, Users } from 'lucide-react';
import { OwnerUxBoundary } from '@/platform/auth';
import {
  getShiftToneClasses,
  Modal,
  ModuleBackBar,
  SkeletonRosterWorkspace,
  stripShiftModifiers,
  useToast,
} from '@/shared/ui';
import { RosterGrid, RosterLegendItems } from '../components/RosterGrid';
import { RosterIssuesPanel } from '../components/RosterIssuesPanel';
import { RosterTallyTables } from '../components/RosterTallyTables';
import { ShiftPickerModal } from '../components/ShiftPickerModal';
import {
  fetchPeriodAssignmentsReadOnly,
  type ShiftSemanticRow,
  type StaffingThresholdRow,
  useAllRosterPeriodsQuery,
  usePublicHolidaysQuery,
  useRosterStaffQuery,
  useRuleVersionQuery,
  useShiftDefinitionsQuery,
  useShiftSemanticsQuery,
  useStaffingThresholdsQuery,
} from '../data/rosterQueries';
import { computeAutoExtendedUpdates } from '../domain/extendedShifts';
import { computeLiveGhkaByStaff } from '../domain/ghkaLive';
import { evaluateRosterRules, getDatesInRange } from '../domain/rulesEngine';
import { normalizeShiftCode } from '../domain/semantics';
import { deriveTallyThresholds, reconcileStaffingThresholds } from '../domain/thresholds';
import {
  sortStaffByWorkMode,
  type Assignment,
  type PublicHolidayEntry,
  type RosterIssue,
  type RosterPeriod,
  type StaffRosterIdentity,
  type StaffingThreshold,
  type VersionedRuleConfiguration,
} from '../domain/types';

const SANDBOX_STORAGE_KEY = 'resq.sandbox.v1.state';
const MAX_HISTORY = 50;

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

const SPAN_PRESETS = [
  { id: '28d', label: '4 Weeks (28d)', startDate: '2027-02-01', endDate: '2027-02-28' },
  { id: '30d', label: '30 Days', startDate: '2027-04-01', endDate: '2027-04-30' },
  { id: '31d', label: '31 Days', startDate: '2027-01-01', endDate: '2027-01-31' },
] as const;

const PATTERN_PRESETS = [
  { label: '2AM · 2PM · 2N · PN · OFF', seq: 'AM, AM, PM, PM, ON1, ON2, PN, OFF' },
  { label: 'AM · PM · 2N · PN · 2OFF', seq: 'AM, PM, ON1, ON2, PN, OFF, OFF' },
  { label: '5AM · 2OFF', seq: 'AM, AM, AM, AM, AM, OFF, OFF' },
] as const;

type SandboxCellEntry = {
  shiftCode: string;
  note?: string;
};

type SandboxAssignmentsMap = Record<string, SandboxCellEntry>;

export interface SandboxCustomShift {
  code: string;
  label: string;
  colorToken: string;
  semanticClass: 'worked' | 'transparent' | 'reset';
  bucket?: 'am' | 'pm' | 'night';
  nightPolicyBQualifying: boolean;
  startTime?: string;
  endTime?: string;
}

const SANDBOX_COLOR_OPTIONS = [
  { id: 'teal', label: 'Teal' },
  { id: 'sky', label: 'Sky' },
  { id: 'green', label: 'Green' },
  { id: 'amber', label: 'Amber' },
  { id: 'rose', label: 'Rose' },
  { id: 'purple', label: 'Purple' },
  { id: 'orange', label: 'Orange' },
  { id: 'slate', label: 'Slate' },
] as const;

interface PersistedSandboxState {
  startDate: string;
  endDate: string;
  label: string;
  assignments: SandboxAssignmentsMap;
  extraTrialStaff: StaffRosterIdentity[];
  hiddenStaffIds: number[];
  customShifts: SandboxCustomShift[];
}

function createDefaultSandboxState(): PersistedSandboxState {
  return {
    startDate: '2027-02-01',
    endDate: '2027-02-28',
    label: '4 Weeks (28d · Mon–Sun)',
    assignments: {},
    extraTrialStaff: [],
    hiddenStaffIds: [],
    customShifts: [],
  };
}

function readPersistedSandboxState(): PersistedSandboxState {
  try {
    const raw = window.localStorage.getItem(SANDBOX_STORAGE_KEY);
    if (!raw) return createDefaultSandboxState();
    const parsed = JSON.parse(raw) as Partial<PersistedSandboxState>;
    const defaults = createDefaultSandboxState();
    return {
      startDate:
        typeof parsed.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.startDate)
          ? parsed.startDate
          : defaults.startDate,
      endDate:
        typeof parsed.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.endDate)
          ? parsed.endDate
          : defaults.endDate,
      label: typeof parsed.label === 'string' && parsed.label ? parsed.label : defaults.label,
      assignments:
        parsed.assignments && typeof parsed.assignments === 'object' ? parsed.assignments : {},
      extraTrialStaff: Array.isArray(parsed.extraTrialStaff) ? parsed.extraTrialStaff : [],
      hiddenStaffIds: Array.isArray(parsed.hiddenStaffIds) ? parsed.hiddenStaffIds : [],
      customShifts: Array.isArray(parsed.customShifts) ? parsed.customShifts : [],
    };
  } catch {
    return createDefaultSandboxState();
  }
}

export function RosterSandboxRoute() {
  const showToast = useToast();

  // Read-only queries (zero mutation hooks used anywhere in this route)
  const { data: staffList = [], isLoading: isStaffLoading } = useRosterStaffQuery();
  const { data: rawShiftDefinitions = [] } = useShiftDefinitionsQuery();
  const { data: shiftSemanticsRows = [] } = useShiftSemanticsQuery();
  const { data: ruleVersionRow } = useRuleVersionQuery();
  const { data: thresholdsRows = [] } = useStaffingThresholdsQuery(ruleVersionRow?.id);
  const { data: publicHolidays = [] } = usePublicHolidaysQuery();
  const { data: allPeriods = [] } = useAllRosterPeriodsQuery();

  const baseShiftDefinitions = useMemo(() => {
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

  // Sandbox local state
  const [sandbox, setSandbox] = useState<PersistedSandboxState>(() => readPersistedSandboxState());
  const [undoStack, setUndoStack] = useState<SandboxAssignmentsMap[]>([]);
  const [redoStack, setRedoStack] = useState<SandboxAssignmentsMap[]>([]);

  const shiftDefinitions = useMemo(() => {
    const existingCodes = new Set(baseShiftDefinitions.map((s) => s.code.toUpperCase()));
    const extraDefs = sandbox.customShifts
      .filter((cs) => !existingCodes.has(cs.code.toUpperCase()))
      .map((cs, idx) => ({
        code: cs.code.toUpperCase(),
        label: cs.label,
        short_label: cs.code.toUpperCase(),
        color_token: cs.colorToken,
        duration_hours: null,
        start_time: cs.startTime ? `${cs.startTime}:00` : null,
        end_time: cs.endTime ? `${cs.endTime}:00` : null,
        is_active: true,
        sort_order: 200 + idx,
        created_at: '',
        updated_at: '',
      }));
    return [...baseShiftDefinitions, ...extraDefs];
  }, [baseShiftDefinitions, sandbox.customShifts]);

  const paletteEntries = useMemo(() => {
    const seen = new Set<string>(PALETTE_CODES);
    const list: Array<{ code: string; colorToken?: string }> = PALETTE_CODES.map((c) => ({
      code: c,
    }));
    for (const cs of sandbox.customShifts) {
      const upper = cs.code.toUpperCase();
      if (!seen.has(upper)) {
        seen.add(upper);
        list.push({ code: upper, colorToken: cs.colorToken });
      }
    }
    return list;
  }, [sandbox.customShifts]);

  const workingShiftCodes = useMemo(() => {
    const set = new Set(['AM', 'PM', 'ON1', 'ON2', 'ON', 'ND', 'PN', 'MEDSB']);
    for (const cs of sandbox.customShifts) {
      if (cs.semanticClass === 'worked' || cs.semanticClass === 'transparent') {
        set.add(cs.code.toUpperCase());
      }
    }
    return set;
  }, [sandbox.customShifts]);

  // New Shift creator modal state
  const [isNewShiftModalOpen, setIsNewShiftModalOpen] = useState(false);
  const [newShiftCode, setNewShiftCode] = useState('');
  const [newShiftLabel, setNewShiftLabel] = useState('');
  const [newShiftColor, setNewShiftColor] = useState<string>('teal');
  const [newShiftClass, setNewShiftClass] = useState<'worked' | 'transparent' | 'reset'>('worked');
  const [newShiftBucket, setNewShiftBucket] = useState<'am' | 'pm' | 'night' | 'none'>('pm');
  const [newShiftNightQualifying, setNewShiftNightQualifying] = useState(false);
  const [newShiftStartTime, setNewShiftStartTime] = useState('');
  const [newShiftEndTime, setNewShiftEndTime] = useState('');
  const [newShiftError, setNewShiftError] = useState<string | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(SANDBOX_STORAGE_KEY, JSON.stringify(sandbox));
    } catch {
      // Ignore storage quota/privacy restrictions
    }
  }, [sandbox]);

  // Editing controls (always unlocked in sandbox)
  const [rosterEditMode, setRosterEditMode] = useState<'normal' | 'fast' | 'standby' | 'extended'>(
    'normal',
  );
  const [quickPaintCode, setQuickPaintCode] = useState<string | null>(null);
  const [fastAnchor, setFastAnchor] = useState<{ staffIdx: number; dateIdx: number } | null>(null);
  const [fastFocus, setFastFocus] = useState<{ staffIdx: number; dateIdx: number } | null>(null);
  const [isFastPaletteModalOpen, setIsFastPaletteModalOpen] = useState(false);

  // Clone & trial helper states
  const [selectedClonePeriodId, setSelectedClonePeriodId] = useState<string>('');
  const [isCloning, setIsCloning] = useState(false);
  const [showRowManager, setShowRowManager] = useState(false);
  const [showPatternPanel, setShowPatternPanel] = useState(false);
  const [patternTarget, setPatternTarget] = useState<string>('all');
  const [patternSequence, setPatternSequence] = useState('AM, AM, PM, PM, ON1, ON2, PN, OFF');
  const [patternStaggerDays, setPatternStaggerDays] = useState<number>(2);

  // Selected cell for ShiftPickerModal
  const [selectedCell, setSelectedCell] = useState<{
    staff: StaffRosterIdentity;
    date: string;
    currentCode?: string;
    initialNote?: string;
  } | null>(null);

  const periodDates = useMemo(
    () => getDatesInRange(sandbox.startDate, sandbox.endDate),
    [sandbox.startDate, sandbox.endDate],
  );

  // Base MO list from directory (active MOs only, sorted by work mode)
  const baseMoStaffList = useMemo(
    () =>
      sortStaffByWorkMode(
        staffList.filter(
          (s) =>
            s.active !== false &&
            !/^(EP|PTPO)-/i.test(s.staffCode) &&
            !/\bADMIN-PTPO\b/i.test(s.staffGroup ?? '') &&
            !(s.staffGroup ?? '').toLowerCase().startsWith('ep |'),
        ),
      ),
    [staffList],
  );

  const hiddenSet = useMemo(() => new Set(sandbox.hiddenStaffIds), [sandbox.hiddenStaffIds]);

  const allCombinedStaff = useMemo(
    () => [...baseMoStaffList, ...sandbox.extraTrialStaff],
    [baseMoStaffList, sandbox.extraTrialStaff],
  );

  const visibleStaffList = useMemo(
    () => allCombinedStaff.filter((s) => !hiddenSet.has(s.id)),
    [allCombinedStaff, hiddenSet],
  );

  const assignmentsList: Assignment[] = useMemo(() => {
    const list: Assignment[] = [];
    for (const [key, entry] of Object.entries(sandbox.assignments)) {
      if (!entry.shiftCode) continue;
      const sepIdx = key.indexOf(':');
      if (sepIdx <= 0) continue;
      const staffId = Number(key.slice(0, sepIdx));
      const dutyDate = key.slice(sepIdx + 1);
      if (!Number.isFinite(staffId) || !dutyDate) continue;
      list.push({
        staffId,
        dutyDate,
        shiftCode: entry.shiftCode,
        note: entry.note,
      });
    }
    return list;
  }, [sandbox.assignments]);

  // Rule configuration (identical to RosterPeriodRoute, synced with Rules & Policies)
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

  const syncedTallyThresholds = useMemo(() => {
    const rawConfig = (ruleVersionRow?.config as Record<string, unknown> | undefined) ?? {};
    return deriveTallyThresholds(mappedThresholdsRows, rawConfig);
  }, [ruleVersionRow, mappedThresholdsRows]);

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
      semantics: [
        ...shiftSemanticsRows.map((s: ShiftSemanticRow) => ({
          shiftCode: s.shift_code,
          semanticClass: s.semantic_class as 'worked' | 'transparent' | 'reset' | 'unknown',
          providesCoverage: s.provides_coverage,
          nightPolicyBQualifying: s.night_policy_b_qualifying,
          displacesOffEarnsGoff: s.displaces_off_earns_goff,
        })),
        ...sandbox.customShifts.map((cs) => ({
          shiftCode: cs.code.toUpperCase(),
          semanticClass: cs.semanticClass,
          providesCoverage: cs.semanticClass === 'worked' && Boolean(cs.bucket),
          nightPolicyBQualifying: cs.nightPolicyBQualifying,
          displacesOffEarnsGoff: false,
          bucket: cs.semanticClass === 'worked' ? cs.bucket : undefined,
        })),
      ],
    };
  }, [ruleVersionRow, mappedThresholdsRows, shiftSemanticsRows, sandbox.customShifts]);

  const sandboxPeriod: RosterPeriod = useMemo(
    () => ({
      id: 0,
      periodStart: sandbox.startDate,
      periodEnd: sandbox.endDate,
      status: 'draft',
      revision: 0,
      activeRuleVersionId: ruleVersionRow?.id,
    }),
    [sandbox.startDate, sandbox.endDate, ruleVersionRow?.id],
  );

  const rulesOutput = useMemo(() => {
    if (visibleStaffList.length === 0) return null;
    return evaluateRosterRules({
      period: sandboxPeriod,
      people: visibleStaffList,
      assignments: assignmentsList,
      holidays: publicHolidays as PublicHolidayEntry[],
      configuration: ruleConfig,
    });
  }, [sandboxPeriod, visibleStaffList, assignmentsList, publicHolidays, ruleConfig]);

  const sandboxGhkaByStaff = useMemo(() => {
    if (visibleStaffList.length === 0) return undefined;
    return computeLiveGhkaByStaff({
      periodStart: periodDates[0] ?? '',
      periodEnd: periodDates[periodDates.length - 1] ?? '',
      staffList: visibleStaffList,
      currentAssignments: assignmentsList,
      holidays: publicHolidays as PublicHolidayEntry[],
    });
  }, [periodDates, visibleStaffList, assignmentsList, publicHolidays]);

  // History helpers
  const commitAssignmentsChange = useCallback(
    (updater: (prev: SandboxAssignmentsMap) => SandboxAssignmentsMap) => {
      setSandbox((prev) => {
        const nextMap = updater(prev.assignments);
        setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), prev.assignments]);
        setRedoStack([]);
        return { ...prev, assignments: nextMap };
      });
    },
    [],
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prevUndo) => {
      const last = prevUndo[prevUndo.length - 1];
      if (!last) return prevUndo;
      setSandbox((curr) => {
        setRedoStack((r) => [...r.slice(-(MAX_HISTORY - 1)), curr.assignments]);
        return { ...curr, assignments: last };
      });
      return prevUndo.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prevRedo) => {
      const last = prevRedo[prevRedo.length - 1];
      if (!last) return prevRedo;
      setSandbox((curr) => {
        setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), curr.assignments]);
        return { ...curr, assignments: last };
      });
      return prevRedo.slice(0, -1);
    });
  }, []);

  // Fast edit selected range
  const fastSelectedRangeKeys = useMemo(() => {
    const keys = new Set<string>();
    if (rosterEditMode !== 'fast' || !fastFocus) return keys;
    const anchor = fastAnchor ?? fastFocus;
    const minRow = Math.min(anchor.staffIdx, fastFocus.staffIdx);
    const maxRow = Math.max(anchor.staffIdx, fastFocus.staffIdx);
    const minCol = Math.min(anchor.dateIdx, fastFocus.dateIdx);
    const maxCol = Math.max(anchor.dateIdx, fastFocus.dateIdx);
    for (let r = minRow; r <= maxRow; r += 1) {
      const s = visibleStaffList[r];
      if (!s) continue;
      for (let c = minCol; c <= maxCol; c += 1) {
        const d = periodDates[c];
        if (d) keys.add(`${s.id}:${d}`);
      }
    }
    return keys;
  }, [rosterEditMode, fastAnchor, fastFocus, visibleStaffList, periodDates]);

  const applyShiftToKeys = useCallback(
    (
      keys: Iterable<string>,
      shiftCode: string,
      note?: string,
      options?: { skipAutoEx?: boolean },
    ) => {
      const pStart = periodDates[0] ?? '';
      const pEnd = periodDates[periodDates.length - 1] ?? '';

      commitAssignmentsChange((prev) => {
        const next = { ...prev };
        const touchedCells: Array<{ staffId: number; dutyDate: string }> = [];

        for (const k of keys) {
          const sepIdx = k.indexOf(':');
          if (sepIdx > 0) {
            const staffId = Number(k.slice(0, sepIdx));
            const dutyDate = k.slice(sepIdx + 1);
            if (Number.isFinite(staffId) && dutyDate) {
              touchedCells.push({ staffId, dutyDate });
            }
          }
          if (!shiftCode) {
            Reflect.deleteProperty(next, k);
          } else {
            const existing = next[k];
            next[k] = { shiftCode, note: note ?? existing?.note };
          }
        }

        if (!options?.skipAutoEx && touchedCells.length > 0 && pStart && pEnd) {
          const shiftMap = new Map<string, string>();
          for (const [k, v] of Object.entries(next)) {
            if (v?.shiftCode) shiftMap.set(k, v.shiftCode);
          }
          const autoExUpdates = computeAutoExtendedUpdates({
            periodStart: pStart,
            periodEnd: pEnd,
            staffList: visibleStaffList,
            currentShiftMap: shiftMap,
            touchedCells,
            nightQualifyingCodes: ruleConfig.nightQualifyingCodes,
            semantics: ruleConfig.semantics,
          });
          for (const [k, updatedCode] of autoExUpdates.entries()) {
            next[k] = { shiftCode: updatedCode, note: next[k]?.note };
          }
        }

        return next;
      });
    },
    [
      commitAssignmentsChange,
      periodDates,
      visibleStaffList,
      ruleConfig.nightQualifyingCodes,
      ruleConfig.semantics,
    ],
  );

  // Fast edit keyboard navigation
  useEffect(() => {
    if (rosterEditMode !== 'fast' || isFastPaletteModalOpen || selectedCell) {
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

      const maxRow = visibleStaffList.length - 1;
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
          applyShiftToKeys(fastSelectedRangeKeys, '');
        }
        return;
      }

      const mapped = KEY_TO_SHIFT[e.key.toLowerCase()];
      if (mapped && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        if (fastSelectedRangeKeys.size > 0) {
          applyShiftToKeys(fastSelectedRangeKeys, mapped);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    rosterEditMode,
    isFastPaletteModalOpen,
    selectedCell,
    fastFocus,
    visibleStaffList.length,
    periodDates.length,
    fastSelectedRangeKeys,
    applyShiftToKeys,
  ]);

  const handleCellSelect = (
    staff: StaffRosterIdentity,
    date: string,
    currentCode?: string,
    shiftKey?: boolean,
  ) => {
    const key = `${staff.id}:${date}`;
    const parsed = stripShiftModifiers(currentCode);
    const isS = parsed.isStandby;
    const isX = parsed.isExtended;
    const clean = parsed.cleanShift;

    if (rosterEditMode === 'standby') {
      if (!clean || workingShiftCodes.has(clean)) return;
      const nextVal = `${clean}${!isS ? ' (S)' : ''}${isX ? ' (X)' : ''}`;
      applyShiftToKeys([key], nextVal);
      return;
    }

    if (rosterEditMode === 'extended') {
      if (!workingShiftCodes.has(clean)) return;
      const nextVal = `${clean}${isS ? ' (S)' : ''}${!isX ? ' (X)' : ''}`;
      applyShiftToKeys([key], nextVal, undefined, { skipAutoEx: true });
      return;
    }

    if (rosterEditMode === 'fast') {
      const staffIdx = visibleStaffList.findIndex((s) => s.id === staff.id);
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
            const s = visibleStaffList[r];
            if (!s) continue;
            for (let c = minCol; c <= maxCol; c += 1) {
              const d = periodDates[c];
              if (d) keys.push(`${s.id}:${d}`);
            }
          }
          applyShiftToKeys(keys, quickPaintCode);
        }
      }
      return;
    }

    if (quickPaintCode !== null) {
      applyShiftToKeys([key], quickPaintCode);
      return;
    }

    const existingNote = sandbox.assignments[key]?.note;
    setSelectedCell({ staff, date, currentCode, initialNote: existingNote });
  };

  const handleClonePeriod = async () => {
    const period = allPeriods.find((p) => String(p.id) === selectedClonePeriodId);
    if (!period) return;
    setIsCloning(true);
    try {
      const loaded = await fetchPeriodAssignmentsReadOnly(period.id, period.status);
      const nextMap: SandboxAssignmentsMap = {};
      for (const a of loaded) {
        nextMap[`${a.staffId}:${a.dutyDate}`] = { shiftCode: a.shiftCode, note: a.note };
      }
      setSandbox((prev) => {
        setUndoStack((u) => [...u.slice(-(MAX_HISTORY - 1)), prev.assignments]);
        setRedoStack([]);
        return {
          ...prev,
          startDate: period.period_start,
          endDate: period.period_end,
          label: `Cloned: ${period.period_start} to ${period.period_end}`,
          assignments: nextMap,
        };
      });
      setFastAnchor(null);
      setFastFocus(null);
      showToast(`Loaded ${loaded.length} shifts into Sandbox (local trial copy only) ✓`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to clone period into sandbox');
    } finally {
      setIsCloning(false);
    }
  };

  const handleAddTrialMo = () => {
    const nextNum = sandbox.extraTrialStaff.length + 1;
    const minExtraId = sandbox.extraTrialStaff.reduce((min, s) => Math.min(min, s.id), -1000);
    const nextId = minExtraId - 1;
    const trialMo: StaffRosterIdentity = {
      id: nextId,
      staffCode: `TRIAL-${String(nextNum).padStart(2, '0')}`,
      rosterName: `Trial MO ${nextNum}`,
      displayName: `Trial MO ${nextNum}`,
      staffGroup: 'MO | Shift',
      active: true,
    };
    setSandbox((prev) => ({
      ...prev,
      extraTrialStaff: [...prev.extraTrialStaff, trialMo],
    }));
    showToast(`Added ${trialMo.rosterName} to sandbox ✓`);
  };

  const handleToggleHideStaff = (staffId: number) => {
    setSandbox((prev) => {
      const isHidden = prev.hiddenStaffIds.includes(staffId);
      return {
        ...prev,
        hiddenStaffIds: isHidden
          ? prev.hiddenStaffIds.filter((id) => id !== staffId)
          : [...prev.hiddenStaffIds, staffId],
      };
    });
  };

  const handleRemoveTrialStaff = (staffId: number) => {
    setSandbox((prev) => {
      const nextAssignments = { ...prev.assignments };
      const prefix = `${staffId}:`;
      for (const k of Object.keys(nextAssignments)) {
        if (k.startsWith(prefix)) Reflect.deleteProperty(nextAssignments, k);
      }
      return {
        ...prev,
        extraTrialStaff: prev.extraTrialStaff.filter((s) => s.id !== staffId),
        hiddenStaffIds: prev.hiddenStaffIds.filter((id) => id !== staffId),
        assignments: nextAssignments,
      };
    });
  };

  const handleApplyPattern = () => {
    const codes = patternSequence
      .split(/[\s,]+/)
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean);
    if (codes.length === 0) {
      showToast('Enter at least one shift code to apply');
      return;
    }

    const targets =
      patternTarget === 'all'
        ? visibleStaffList
        : visibleStaffList.filter((s) => String(s.id) === patternTarget);

    if (targets.length === 0) return;

    const stagger = Math.max(0, Number.isFinite(patternStaggerDays) ? patternStaggerDays : 0);
    const pStart = periodDates[0] ?? '';
    const pEnd = periodDates[periodDates.length - 1] ?? '';

    commitAssignmentsChange((prev) => {
      const next = { ...prev };
      const touchedCells: Array<{ staffId: number; dutyDate: string }> = [];
      targets.forEach((staff, rowIdx) => {
        const offset = patternTarget === 'all' ? rowIdx * stagger : 0;
        periodDates.forEach((date, dayIdx) => {
          const code = codes[(dayIdx + offset) % codes.length];
          if (code) {
            next[`${staff.id}:${date}`] = { shiftCode: code };
            touchedCells.push({ staffId: staff.id, dutyDate: date });
          }
        });
      });

      if (touchedCells.length > 0 && pStart && pEnd) {
        const shiftMap = new Map<string, string>();
        for (const [k, v] of Object.entries(next)) {
          if (v?.shiftCode) shiftMap.set(k, v.shiftCode);
        }
        const autoExUpdates = computeAutoExtendedUpdates({
          periodStart: pStart,
          periodEnd: pEnd,
          staffList: visibleStaffList,
          currentShiftMap: shiftMap,
          touchedCells,
          nightQualifyingCodes: ruleConfig.nightQualifyingCodes,
          semantics: ruleConfig.semantics,
        });
        for (const [k, updatedCode] of autoExUpdates.entries()) {
          next[k] = { shiftCode: updatedCode, note: next[k]?.note };
        }
      }
      return next;
    });

    showToast(`Applied ${codes.length}-day pattern to ${targets.length} MO(s) ✓`);
  };

  const handleSyncAllExtended = () => {
    const pStart = periodDates[0] ?? '';
    const pEnd = periodDates[periodDates.length - 1] ?? '';
    if (!pStart || !pEnd) return;

    const shiftMap = new Map<string, string>();
    for (const [k, v] of Object.entries(sandbox.assignments)) {
      if (v?.shiftCode) shiftMap.set(k, v.shiftCode);
    }
    const autoExUpdates = computeAutoExtendedUpdates({
      periodStart: pStart,
      periodEnd: pEnd,
      staffList: visibleStaffList,
      currentShiftMap: shiftMap,
      nightQualifyingCodes: ruleConfig.nightQualifyingCodes,
      semantics: ruleConfig.semantics,
    });
    if (autoExUpdates.size === 0) {
      showToast('All AM/PM EX flags are already synced ✓');
      return;
    }
    commitAssignmentsChange((prev) => {
      const next = { ...prev };
      for (const [k, updatedCode] of autoExUpdates.entries()) {
        next[k] = { shiftCode: updatedCode, note: next[k]?.note };
      }
      return next;
    });
    showToast(
      `Synced EX on ${autoExUpdates.size} AM/PM cell${autoExUpdates.size === 1 ? '' : 's'} ✓`,
    );
  };

  const handleCreateCustomShift = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = newShiftCode
      .trim()
      .toUpperCase()
      .replace(/[^A-Z0-9_]/g, '');
    if (!cleanCode) {
      setNewShiftError('Enter a shift code (e.g. MID, FLEX, R2).');
      return;
    }
    if (
      shiftDefinitions.some((d) => d.code.toUpperCase() === cleanCode) ||
      PALETTE_CODES.some((c) => c === cleanCode)
    ) {
      setNewShiftError(`Shift code "${cleanCode}" already exists.`);
      return;
    }

    const created: SandboxCustomShift = {
      code: cleanCode,
      label: newShiftLabel.trim() || `${cleanCode} (Sandbox)`,
      colorToken: newShiftColor,
      semanticClass: newShiftClass,
      bucket: newShiftClass === 'worked' && newShiftBucket !== 'none' ? newShiftBucket : undefined,
      nightPolicyBQualifying:
        newShiftClass === 'worked' && (newShiftBucket === 'night' || newShiftNightQualifying),
      startTime: newShiftStartTime.trim() || undefined,
      endTime: newShiftEndTime.trim() || undefined,
    };

    setSandbox((prev) => ({
      ...prev,
      customShifts: [...prev.customShifts, created],
    }));
    setNewShiftCode('');
    setNewShiftLabel('');
    setNewShiftStartTime('');
    setNewShiftEndTime('');
    setNewShiftError(null);
    setQuickPaintCode(cleanCode);
    setIsNewShiftModalOpen(false);
    showToast(`Added sandbox shift "${cleanCode}" ✓`);
  };

  const handleDeleteCustomShift = (code: string) => {
    const upper = code.toUpperCase();
    setSandbox((prev) => {
      const nextAssignments = { ...prev.assignments };
      for (const [k, v] of Object.entries(nextAssignments)) {
        if (stripShiftModifiers(v.shiftCode).cleanShift === upper) {
          Reflect.deleteProperty(nextAssignments, k);
        }
      }
      return {
        ...prev,
        customShifts: prev.customShifts.filter((cs) => cs.code.toUpperCase() !== upper),
        assignments: nextAssignments,
      };
    });
    if (quickPaintCode === upper) setQuickPaintCode(null);
    showToast(`Removed sandbox shift "${upper}"`);
  };

  const hasSandboxShifts = Object.keys(sandbox.assignments).length > 0;

  const handleClearAllShifts = useCallback(() => {
    if (!hasSandboxShifts) return;
    commitAssignmentsChange(() => ({}));
    setFastAnchor(null);
    setFastFocus(null);
    showToast('Cleared all sandbox shifts (Undo available)');
  }, [hasSandboxShifts, commitAssignmentsChange, showToast]);

  return (
    <OwnerUxBoundary areaName="Shift Sandbox">
      <div className="space-y-3">
        <ModuleBackBar title="Shift Sandbox" />

        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E7E5E4] pb-3.5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F766E]">
                Owner Administration
              </p>
              <span className="inline-flex items-center gap-1 rounded-full border border-[#FDE68A] bg-[#FFFBEB] px-2.5 py-0.5 text-[10px] font-extrabold text-[#92400E]">
                <FlaskConical className="h-3 w-3" />
                <span>SANDBOX MODE · Local Only (Zero DB Writes)</span>
              </span>
            </div>
            <h1 className="text-[24px] font-extrabold tracking-tight text-[#18181B]">
              Shift Sandbox
            </h1>
            <p className="text-[12.5px] font-medium text-[#78716C]">
              Trial new shift sequences, staffing counts, and rotations against live department
              rules without affecting any published or draft month.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setNewShiftError(null);
                setIsNewShiftModalOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-3 py-1.5 text-[11px] font-extrabold text-[#0F766E] hover:bg-[#CCFBF1] cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>+ New Shift</span>
            </button>
            <button
              type="button"
              onClick={handleAddTrialMo}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3 py-1.5 text-[11px] font-extrabold text-[#18181B] hover:border-stone-400 cursor-pointer"
            >
              <UserPlus className="h-3.5 w-3.5 text-[#0F766E]" />
              <span>+ Trial MO</span>
            </button>
            <button
              type="button"
              onClick={() => setShowRowManager((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-extrabold cursor-pointer ${
                showRowManager
                  ? 'border-[#18181B] bg-[#18181B] text-white'
                  : 'border-[#E7E5E4] bg-white text-[#57534E] hover:border-stone-400'
              }`}
            >
              <Users className="h-3.5 w-3.5" />
              <span>Manage Rows ({visibleStaffList.length})</span>
            </button>
            <button
              type="button"
              disabled={!hasSandboxShifts}
              onClick={handleClearAllShifts}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 py-1.5 text-[11px] font-extrabold text-[#B91C1C] hover:bg-rose-100 disabled:opacity-40 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Clear All</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setSandbox(createDefaultSandboxState());
                setUndoStack([]);
                setRedoStack([]);
                setFastAnchor(null);
                setFastFocus(null);
                showToast('Sandbox reset to clean 4-week trial');
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-3 py-1.5 text-[11px] font-extrabold text-[#57534E] hover:border-stone-400 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Sandbox</span>
            </button>
          </div>
        </div>

        {/* Trial Span Presets + Read-Only Month Cloner */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[16px] border border-[#E7E5E4] bg-white px-3.5 py-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10.5px] font-extrabold uppercase tracking-wide text-[#78716C] mr-1">
              Trial Span:
            </span>
            {SPAN_PRESETS.map((preset) => {
              const isActive =
                sandbox.startDate === preset.startDate && sandbox.endDate === preset.endDate;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setSandbox((prev) => ({
                      ...prev,
                      startDate: preset.startDate,
                      endDate: preset.endDate,
                      label: preset.label,
                    }));
                    setFastAnchor(null);
                    setFastFocus(null);
                  }}
                  className={`rounded-full border px-3 py-1 text-[11px] font-bold cursor-pointer transition ${
                    isActive
                      ? 'border-[#0F766E] bg-[#0F766E] text-white'
                      : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:border-stone-400'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
            <span className="text-[11px] font-semibold text-[#78716C] ml-1">
              ({periodDates.length} days · {sandbox.label})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <select
              aria-label="Clone real month into sandbox"
              value={selectedClonePeriodId}
              onChange={(e) => setSelectedClonePeriodId(e.target.value)}
              className="rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-2.5 py-1 text-[11px] font-bold text-[#18181B] focus:border-[#0F766E] focus:outline-none"
            >
              <option value="">Clone a real month (read-only)...</option>
              {allPeriods.map((p) => (
                <option key={p.id} value={String(p.id)}>
                  {p.period_start.slice(0, 7)} ({p.status})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!selectedClonePeriodId || isCloning}
              onClick={() => void handleClonePeriod()}
              className="rounded-full bg-[#18181B] px-3 py-1 text-[11px] font-extrabold text-white hover:bg-[#27272A] disabled:opacity-40 cursor-pointer"
            >
              {isCloning ? 'Loading...' : 'Clone Copy'}
            </button>
          </div>
        </div>

        {/* Optional Row Manager */}
        {showRowManager ? (
          <div className="rounded-[16px] border border-[#E7E5E4] bg-[#FAF8F5] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold text-[#18181B]">
                Toggle Visible MOs in Sandbox ({visibleStaffList.length}/{allCombinedStaff.length})
              </span>
              {sandbox.hiddenStaffIds.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setSandbox((prev) => ({ ...prev, hiddenStaffIds: [] }))}
                  className="text-[10.5px] font-bold text-[#0F766E] hover:underline cursor-pointer"
                >
                  Show All
                </button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {allCombinedStaff.map((s) => {
                const isHidden = hiddenSet.has(s.id);
                const isTrial = s.id <= -1000;
                return (
                  <div key={s.id} className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => handleToggleHideStaff(s.id)}
                      className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-bold cursor-pointer ${
                        isHidden
                          ? 'border-[#E7E5E4] bg-white text-[#A8A29E] line-through'
                          : 'border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]'
                      }`}
                    >
                      {s.rosterName}
                    </button>
                    {isTrial ? (
                      <button
                        type="button"
                        onClick={() => handleRemoveTrialStaff(s.id)}
                        aria-label={`Remove ${s.rosterName}`}
                        className="rounded-full px-1 text-[10px] font-extrabold text-[#B91C1C] hover:bg-[#FEE2E2] cursor-pointer"
                      >
                        ✕
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Always-Unlocked Sandbox Edit Toolbar */}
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
                📋 Normal
              </button>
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
              <button
                type="button"
                onClick={handleSyncAllExtended}
                title="Auto-apply EX to AM/PM shifts in weeks with no night shifts (and clear EX in weeks with nights)"
                className="shrink-0 rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-1 text-[10.5px] font-extrabold text-[#0F766E] hover:bg-[#CCFBF1] cursor-pointer"
              >
                ✨ Sync EX
              </button>
              <button
                type="button"
                onClick={() => setShowPatternPanel((v) => !v)}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-bold cursor-pointer ${
                  showPatternPanel
                    ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                    : 'bg-white text-[#6D28D9] border-[#DDD6FE]'
                }`}
              >
                🔁 Pattern Fill
              </button>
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
            </div>
          </div>

          {/* Optional Pattern Trial Helper */}
          {showPatternPanel ? (
            <div className="rounded-xl border border-[#DDD6FE] bg-[#F5F3FF] p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-extrabold text-[#5B21B6]">
                  Pattern Trial Helper (Local Fill)
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {PATTERN_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setPatternSequence(p.seq)}
                      className="rounded-full border border-[#DDD6FE] bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#6D28D9] hover:bg-[#EDE9FE] cursor-pointer"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                <select
                  aria-label="Pattern target doctor"
                  value={patternTarget}
                  onChange={(e) => setPatternTarget(e.target.value)}
                  className="sm:col-span-3 rounded-xl border border-[#DDD6FE] bg-white px-2.5 py-1.5 text-xs font-bold text-[#18181B]"
                >
                  <option value="all">All Visible MOs (Staggered)</option>
                  {visibleStaffList.map((s) => (
                    <option key={s.id} value={String(s.id)}>
                      {s.rosterName}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  aria-label="Pattern sequence"
                  value={patternSequence}
                  onChange={(e) => setPatternSequence(e.target.value)}
                  placeholder="e.g. AM, AM, PM, PM, ON1, ON2, PN, OFF"
                  className="sm:col-span-5 rounded-xl border border-[#DDD6FE] bg-white px-3 py-1.5 text-xs font-mono font-bold text-[#18181B]"
                />
                {patternTarget === 'all' ? (
                  <label className="sm:col-span-2 flex items-center gap-1.5 text-[11px] font-bold text-[#5B21B6]">
                    <span>Stagger:</span>
                    <input
                      type="number"
                      min={0}
                      max={14}
                      value={patternStaggerDays}
                      onChange={(e) => setPatternStaggerDays(Number(e.target.value))}
                      className="w-12 rounded-lg border border-[#DDD6FE] bg-white px-1.5 py-1 text-center text-xs font-extrabold text-[#18181B]"
                    />
                    <span>d</span>
                  </label>
                ) : (
                  <div className="sm:col-span-2" />
                )}
                <button
                  type="button"
                  onClick={handleApplyPattern}
                  className="sm:col-span-2 rounded-full bg-[#6D28D9] px-3 py-1.5 text-xs font-extrabold text-white hover:bg-[#5B21B6] cursor-pointer"
                >
                  Apply Pattern
                </button>
              </div>
            </div>
          ) : null}

          {/* Palette Bar */}
          {rosterEditMode === 'normal' || rosterEditMode === 'fast' ? (
            <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto py-0.5 px-0.5">
              <span className="shrink-0 text-[10px] font-extrabold uppercase tracking-wide text-[#57534E] mr-0.5">
                {rosterEditMode === 'fast' ? 'Fast Palette:' : 'Palette:'}
              </span>
              {paletteEntries.map((entry) => {
                const c = entry.code;
                const isActive = quickPaintCode === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      if (rosterEditMode === 'fast' && fastSelectedRangeKeys.size > 0) {
                        applyShiftToKeys(fastSelectedRangeKeys, c);
                      } else {
                        setQuickPaintCode((prev) => (prev === c ? null : c));
                      }
                    }}
                    className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-extrabold cursor-pointer transition ${getShiftToneClasses(
                      c,
                      false,
                      entry.colorToken,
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
                  setNewShiftError(null);
                  setIsNewShiftModalOpen(true);
                }}
                className="shrink-0 inline-flex items-center gap-1 rounded-full border border-dashed border-[#0F766E] bg-[#F0FDFA] px-2.5 py-1 text-[10.5px] font-extrabold text-[#0F766E] hover:bg-[#CCFBF1] cursor-pointer"
              >
                <Plus className="h-3 w-3" />
                <span>New</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  if (rosterEditMode === 'fast' && fastSelectedRangeKeys.size > 0) {
                    applyShiftToKeys(fastSelectedRangeKeys, '');
                  } else {
                    setQuickPaintCode((prev) => (prev === '' ? null : ''));
                  }
                }}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-[10.5px] font-extrabold cursor-pointer transition ${
                  quickPaintCode === ''
                    ? 'border-[#B91C1C] bg-[#FEE2E2] text-[#B91C1C] ring-2 ring-[#B91C1C] ring-offset-1'
                    : 'border-[#E7E5E4] bg-white text-[#57534E]'
                }`}
              >
                Clear
              </button>
            </div>
          ) : rosterEditMode === 'standby' ? (
            <div className="rounded-xl border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] font-bold text-[#92400E]">
              Standby Edit Mode: Click any off/leave cell to toggle Standby (S). Working shifts are
              dimmed.
            </div>
          ) : (
            <div className="rounded-xl border border-[#99F6E4] bg-[#F0FDFA] px-3 py-2 text-[11px] font-bold text-[#0F766E]">
              Extended Edit Mode: Click any working shift cell to toggle Extended (EX). Non-working
              shifts are dimmed.
            </div>
          )}

          {/* Footer: Sandbox status + Legend + Undo/Redo */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#EFECE6] pt-2">
            <span className="text-[10.5px] font-bold text-[#92400E]">
              🧪 Sandbox state saved locally in browser · Zero database impact
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <RosterLegendItems />
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  aria-label="Clear all sandbox shifts"
                  disabled={!hasSandboxShifts}
                  onClick={handleClearAllShifts}
                  className="inline-flex items-center gap-1 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-2.5 py-0.5 text-[10px] font-extrabold text-[#B91C1C] hover:bg-rose-100 disabled:opacity-40 cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>Clear All</span>
                </button>
                <button
                  type="button"
                  aria-label="Undo sandbox edit"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#57534E] disabled:opacity-40 cursor-pointer"
                >
                  ↩ {undoStack.length}
                </button>
                <button
                  type="button"
                  aria-label="Redo sandbox edit"
                  disabled={redoStack.length === 0}
                  onClick={handleRedo}
                  className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#57534E] disabled:opacity-40 cursor-pointer"
                >
                  ↪ {redoStack.length}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Main Workspace: Grid -> Shift Distribution Tally -> Rules Engine Guidance */}
        {isStaffLoading ? (
          <SkeletonRosterWorkspace label="Loading Shift Sandbox workspace..." />
        ) : (
          <>
            <RosterGrid
              periodDates={periodDates}
              staffList={visibleStaffList}
              assignments={assignmentsList}
              shiftDefinitions={shiftDefinitions}
              workingShiftCodes={workingShiftCodes}
              holidays={publicHolidays as PublicHolidayEntry[]}
              isEditable
              isTableEditEnabled
              rosterEditMode={rosterEditMode}
              selectedCell={
                selectedCell ? { staffId: selectedCell.staff.id, date: selectedCell.date } : null
              }
              selectedRangeKeys={fastSelectedRangeKeys}
              hideLegend
              showMemberInsights
              ghkaByStaff={sandboxGhkaByStaff}
              memberIssues={rulesOutput?.issues}
              customSemantics={ruleConfig.semantics}
              onJumpToIssue={(issue: RosterIssue) => {
                const weekStart = issue.weekStart;
                const targetDate =
                  issue.date ||
                  (weekStart
                    ? (periodDates.find((d) => d >= weekStart) ?? periodDates[0])
                    : undefined);
                if (issue.staffId && targetDate) {
                  const targetStaff = visibleStaffList.find((s) => s.id === issue.staffId);
                  if (targetStaff) {
                    const currentCode =
                      sandbox.assignments[`${issue.staffId}:${targetDate}`]?.shiftCode;
                    handleCellSelect(targetStaff, targetDate, currentCode);
                  }
                } else if (targetDate) {
                  showToast(`Focused ${targetDate}`);
                }
              }}
              onSelectCell={handleCellSelect}
            />

            <RosterTallyTables
              periodDates={periodDates}
              staffList={visibleStaffList}
              assignments={assignmentsList}
              syncedThresholds={syncedTallyThresholds}
              staffingThresholds={ruleConfig.staffingThresholds}
              holidays={publicHolidays as PublicHolidayEntry[]}
              customSemantics={ruleConfig.semantics}
            />

            {rulesOutput ? (
              <RosterIssuesPanel
                issues={rulesOutput.issues}
                onSelectIssue={(issue: RosterIssue) => {
                  const weekStart = issue.weekStart;
                  const targetDate =
                    issue.date ||
                    (weekStart
                      ? (periodDates.find((d) => d >= weekStart) ?? periodDates[0])
                      : undefined);
                  if (issue.staffId && targetDate) {
                    const targetStaff = visibleStaffList.find((s) => s.id === issue.staffId);
                    if (targetStaff) {
                      const currentCode =
                        sandbox.assignments[`${issue.staffId}:${targetDate}`]?.shiftCode;
                      handleCellSelect(targetStaff, targetDate, currentCode);
                    }
                  } else if (targetDate) {
                    showToast(`Focused ${targetDate}`);
                  }
                }}
              />
            ) : null}
          </>
        )}

        {/* Shift Picker Modal (Normal Mode & Guidance Jump) */}
        {selectedCell ? (
          <ShiftPickerModal
            staff={selectedCell.staff}
            date={selectedCell.date}
            currentCode={selectedCell.currentCode}
            initialNote={selectedCell.initialNote}
            shiftDefinitions={shiftDefinitions}
            workingShiftCodes={workingShiftCodes}
            isOpen={Boolean(selectedCell)}
            onClose={() => setSelectedCell(null)}
            onSelectShift={(code, note) => {
              const isManualExtendedToggleOnly =
                Boolean(selectedCell.currentCode) &&
                normalizeShiftCode(selectedCell.currentCode).base ===
                  normalizeShiftCode(code).base &&
                stripShiftModifiers(selectedCell.currentCode).isExtended !==
                  stripShiftModifiers(code).isExtended;
              applyShiftToKeys([`${selectedCell.staff.id}:${selectedCell.date}`], code, note, {
                skipAutoEx: isManualExtendedToggleOnly,
              });
            }}
            onClearShift={() => {
              applyShiftToKeys([`${selectedCell.staff.id}:${selectedCell.date}`], '');
            }}
          />
        ) : null}

        {/* Fast Edit Enter-Key Palette Modal */}
        {isFastPaletteModalOpen && fastFocus && visibleStaffList[fastFocus.staffIdx] ? (
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Fast Edit Quick Shift Palette"
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
            onClick={() => setIsFastPaletteModalOpen(false)}
          >
            <div
              className="w-full max-w-sm rounded-[22px] border border-[#E7E5E4] bg-white p-4 shadow-xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-extrabold text-[#18181B]">Quick Shift Palette</h3>
                  <p className="text-[11px] font-semibold text-[#78716C]">
                    Applying to {fastSelectedRangeKeys.size} selected cell
                    {fastSelectedRangeKeys.size === 1 ? '' : 's'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setIsFastPaletteModalOpen(false)}
                  className="rounded-full border border-[#E7E5E4] px-2.5 py-1 text-[11px] font-bold text-[#57534E] cursor-pointer"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {paletteEntries.map((entry) => (
                  <button
                    key={entry.code}
                    type="button"
                    onClick={() => {
                      if (fastSelectedRangeKeys.size > 0) {
                        applyShiftToKeys(fastSelectedRangeKeys, entry.code);
                      }
                      setIsFastPaletteModalOpen(false);
                    }}
                    className={`rounded-xl px-2 py-2 text-xs font-extrabold cursor-pointer ${getShiftToneClasses(
                      entry.code,
                      false,
                      entry.colorToken,
                    )}`}
                  >
                    {entry.code}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    if (fastSelectedRangeKeys.size > 0) {
                      applyShiftToKeys(fastSelectedRangeKeys, '');
                    }
                    setIsFastPaletteModalOpen(false);
                  }}
                  className="col-span-4 rounded-xl border border-[#FECACA] bg-[#FEF2F2] px-2 py-2 text-xs font-extrabold text-[#B91C1C] cursor-pointer"
                >
                  Clear Selected Cells
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {/* Create Sandbox Shift Modal */}
        <Modal
          isOpen={isNewShiftModalOpen}
          onClose={() => setIsNewShiftModalOpen(false)}
          title="Create Sandbox Shift"
          description="Add a temporary trial shift code locally (zero database impact)."
          maxWidth="md"
          presentation="drawer"
          footer={
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsNewShiftModalOpen(false)}
                className="rounded-full border border-[#E7E5E4] bg-white px-4 py-2 text-xs font-extrabold text-[#57534E] hover:bg-[#FAF8F5] cursor-pointer"
              >
                Close
              </button>
              <button
                type="submit"
                form="create-sandbox-shift-form"
                className="rounded-full bg-[#0F766E] px-5 py-2 text-xs font-extrabold text-white hover:bg-[#115E59] cursor-pointer"
              >
                Add Shift to Sandbox
              </button>
            </div>
          }
        >
          <form
            id="create-sandbox-shift-form"
            onSubmit={handleCreateCustomShift}
            className="space-y-4"
          >
            <div className="flex items-center justify-between rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3.5 py-2.5">
              <span className="text-xs font-bold text-[#57534E]">Live Badge Preview:</span>
              <span
                className={`rounded-lg px-3 py-1 text-xs font-extrabold ${getShiftToneClasses(
                  newShiftCode || 'NEW',
                  false,
                  newShiftColor,
                )}`}
              >
                {newShiftCode.trim().toUpperCase() || 'NEW'}
              </span>
            </div>

            {newShiftError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                {newShiftError}
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="sandbox-shift-code"
                  className="mb-1 block text-xs font-extrabold text-[#18181B]"
                >
                  Shift Code <span className="text-rose-600">*</span>
                </label>
                <input
                  id="sandbox-shift-code"
                  type="text"
                  maxLength={10}
                  value={newShiftCode}
                  onChange={(e) => {
                    setNewShiftCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''));
                    setNewShiftError(null);
                  }}
                  placeholder="e.g. MID, FLEX, R2"
                  className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-mono font-extrabold text-[#18181B] focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="sandbox-shift-label"
                  className="mb-1 block text-xs font-extrabold text-[#18181B]"
                >
                  Shift Name / Description
                </label>
                <input
                  id="sandbox-shift-label"
                  type="text"
                  value={newShiftLabel}
                  onChange={(e) => setNewShiftLabel(e.target.value)}
                  placeholder="e.g. Mid Shift (11:00–19:00)"
                  className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-semibold text-[#18181B] focus:border-[#0F766E] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="sandbox-shift-start"
                  className="mb-1 block text-xs font-extrabold text-[#18181B]"
                >
                  Start Time (Optional)
                </label>
                <input
                  id="sandbox-shift-start"
                  type="time"
                  value={newShiftStartTime}
                  onChange={(e) => setNewShiftStartTime(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-semibold text-[#18181B]"
                />
              </div>
              <div>
                <label
                  htmlFor="sandbox-shift-end"
                  className="mb-1 block text-xs font-extrabold text-[#18181B]"
                >
                  End Time (Optional)
                </label>
                <input
                  id="sandbox-shift-end"
                  type="time"
                  value={newShiftEndTime}
                  onChange={(e) => setNewShiftEndTime(e.target.value)}
                  className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-semibold text-[#18181B]"
                />
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-extrabold text-[#18181B]">
                Badge Color
              </span>
              <div className="flex flex-wrap gap-1.5">
                {SANDBOX_COLOR_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setNewShiftColor(opt.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-extrabold cursor-pointer transition ${getShiftToneClasses(
                      opt.label,
                      false,
                      opt.id,
                    )} ${newShiftColor === opt.id ? 'ring-2 ring-[#18181B] ring-offset-1' : 'opacity-80'}`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="sandbox-shift-class"
                  className="mb-1 block text-xs font-extrabold text-[#18181B]"
                >
                  Rules Classification
                </label>
                <select
                  id="sandbox-shift-class"
                  value={newShiftClass}
                  onChange={(e) =>
                    setNewShiftClass(e.target.value as 'worked' | 'transparent' | 'reset')
                  }
                  className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-bold text-[#18181B]"
                >
                  <option value="worked">Worked Duty (counts toward streak)</option>
                  <option value="transparent">Post-Night / Buffer (transparent)</option>
                  <option value="reset">Rest / Leave (resets streak)</option>
                </select>
              </div>

              {newShiftClass === 'worked' ? (
                <div>
                  <label
                    htmlFor="sandbox-shift-bucket"
                    className="mb-1 block text-xs font-extrabold text-[#18181B]"
                  >
                    Tally &amp; Coverage Bucket
                  </label>
                  <select
                    id="sandbox-shift-bucket"
                    value={newShiftBucket}
                    onChange={(e) =>
                      setNewShiftBucket(e.target.value as 'am' | 'pm' | 'night' | 'none')
                    }
                    className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-bold text-[#18181B]"
                  >
                    <option value="am">AM Coverage</option>
                    <option value="pm">PM Coverage</option>
                    <option value="night">Night Coverage</option>
                    <option value="none">No Floor Coverage (e.g. Standby)</option>
                  </select>
                </div>
              ) : null}
            </div>

            {newShiftClass === 'worked' ? (
              <label className="inline-flex items-center gap-2 text-xs font-bold text-[#57534E] cursor-pointer">
                <input
                  type="checkbox"
                  checked={newShiftBucket === 'night' || newShiftNightQualifying}
                  disabled={newShiftBucket === 'night'}
                  onChange={(e) => setNewShiftNightQualifying(e.target.checked)}
                  className="h-4 w-4 rounded border-[#D6D3D1] text-[#0F766E]"
                />
                <span>Qualifies as Night Duty for Weekly OFF (Policy B: 1 OFF)</span>
              </label>
            ) : null}

            {sandbox.customShifts.length > 0 ? (
              <div className="border-t border-[#EFECE6] pt-3 space-y-2">
                <span className="block text-[11px] font-extrabold uppercase text-[#78716C]">
                  Active Sandbox Custom Shifts ({sandbox.customShifts.length})
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {sandbox.customShifts.map((cs) => (
                    <span
                      key={cs.code}
                      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-extrabold ${getShiftToneClasses(
                        cs.code,
                        false,
                        cs.colorToken,
                      )}`}
                    >
                      <span>{cs.code}</span>
                      <button
                        type="button"
                        aria-label={`Delete sandbox shift ${cs.code}`}
                        onClick={() => handleDeleteCustomShift(cs.code)}
                        className="rounded-full px-1 text-[10px] hover:bg-black/10 cursor-pointer"
                      >
                        ✕
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            ) : null}
          </form>
        </Modal>
      </div>
    </OwnerUxBoundary>
  );
}
