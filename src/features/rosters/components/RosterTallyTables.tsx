import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Pencil,
  RotateCcw,
  Settings2,
  SlidersHorizontal,
  Users,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { type SharedTallyThresholds, useAppUiState } from '@/shared/ui';
import { getDayType } from '../domain/staffing';
import {
  getMoWorkMode,
  isStaffInServiceOnDate,
  type Assignment,
  type GoffDetailItem,
  type PublicHolidayEntry,
  type ShiftSemanticDefinition,
  type StaffRosterIdentity,
  type StaffingThreshold,
} from '../domain/types';

export type TallyThresholds = SharedTallyThresholds;

export interface MemberGoffSummary {
  baseline: number;
  autoBaseline: number;
  isManualBaseline: boolean;
  earnedThisMonth: number;
  usedThisMonth: number;
  balance: number;
  earnedDetails?: readonly GoffDetailItem[];
  usedDetails?: readonly GoffDetailItem[];
  carryForwardDetails?: readonly GoffDetailItem[];
}

interface RosterTallyTablesProps {
  periodDates: readonly string[];
  staffList: readonly StaffRosterIdentity[];
  assignments: readonly Assignment[];
  requests?: ReadonlyArray<{
    staff_id?: number | string;
    date: string;
    request: string;
  }>;
  goffByStaff?: ReadonlyMap<number, MemberGoffSummary>;
  previousMonthLabel?: string;
  onSaveGoffBaseline?: (staffId: number, amount: number) => void;
  onResetGoffBaseline?: (staffId: number) => void;
  isSavingGoffBaseline?: boolean;
  syncedThresholds?: SharedTallyThresholds;
  staffingThresholds?: readonly StaffingThreshold[];
  holidays?: readonly PublicHolidayEntry[];
  customSemantics?: readonly ShiftSemanticDefinition[];
  onSaveThresholds?: (next: SharedTallyThresholds) => void | Promise<void>;
  isSavingThresholds?: boolean;
}

function areThresholdsEqual(a: SharedTallyThresholds, b: SharedTallyThresholds): boolean {
  return (
    a.amMin === b.amMin &&
    a.pmMin === b.pmMin &&
    a.nightMin === b.nightMin &&
    a.nightMax === b.nightMax &&
    a.totalLeaveMax === b.totalLeaveMax
  );
}

function cleanShiftCode(raw?: string): string {
  return (raw || '')
    .toUpperCase()
    .replace(/\(S\)|-S|\(X\)|-X/g, '')
    .trim();
}

export function RosterTallyTables({
  periodDates,
  staffList,
  assignments,
  requests = [],
  goffByStaff,
  previousMonthLabel,
  onSaveGoffBaseline,
  onResetGoffBaseline,
  isSavingGoffBaseline = false,
  syncedThresholds,
  staffingThresholds,
  holidays,
  customSemantics,
  onSaveThresholds,
  isSavingThresholds = false,
}: RosterTallyTablesProps) {
  const { tallyThresholds, setTallyThresholds, showToast } = useAppUiState();
  const effectiveStoredThresholds = syncedThresholds ?? tallyThresholds;
  const [prevTallyThresholds, setPrevTallyThresholds] =
    useState<SharedTallyThresholds>(effectiveStoredThresholds);
  const [draftThresholds, setDraftThresholds] =
    useState<SharedTallyThresholds>(effectiveStoredThresholds);
  const [isDirty, setIsDirty] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showMemberTally, setShowMemberTally] = useState(false);
  const [editingGoffStaffId, setEditingGoffStaffId] = useState<number | null>(null);
  const [editingGoffValue, setEditingGoffValue] = useState<string>('0');
  const [hoveredGoffPopover, setHoveredGoffPopover] = useState<{
    staffId: number;
    rect: { top: number; bottom: number; left: number; width: number };
  } | null>(null);
  const [pinnedGoffPopover, setPinnedGoffPopover] = useState<{
    staffId: number;
    rect: { top: number; bottom: number; left: number; width: number };
  } | null>(null);
  const goffPopoverRef = useRef<HTMLDivElement | null>(null);
  const activeGoffPopover = pinnedGoffPopover ?? hoveredGoffPopover;

  useEffect(() => {
    if (!pinnedGoffPopover) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (goffPopoverRef.current?.contains(target)) return;
      if (target.closest('[data-goff-trigger="true"]')) return;
      setPinnedGoffPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedGoffPopover(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pinnedGoffPopover]);

  useEffect(() => {
    if (!hoveredGoffPopover) return;
    const onScroll = () => setHoveredGoffPopover(null);
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [hoveredGoffPopover]);

  if (!areThresholdsEqual(prevTallyThresholds, effectiveStoredThresholds)) {
    setPrevTallyThresholds(effectiveStoredThresholds);
    setDraftThresholds(effectiveStoredThresholds);
    setIsDirty(false);
  }

  const thresholds = isDirty ? draftThresholds : effectiveStoredThresholds;

  const getDayBucketThreshold = (date: string, bucket: 'am' | 'pm' | 'night') => {
    if (!isDirty && staffingThresholds && staffingThresholds.length > 0) {
      const dayType = getDayType(date, holidays);
      const match = staffingThresholds.find(
        (t) => t.dayType === dayType && t.shiftBucket === bucket,
      );
      if (match) {
        return {
          min: match.minStaff,
          max: Math.max(match.minStaff, match.targetStaff),
        };
      }
    }
    if (bucket === 'am') return { min: thresholds.amMin, max: thresholds.amMin };
    if (bucket === 'pm') return { min: thresholds.pmMin, max: thresholds.pmMin };
    return {
      min: thresholds.nightMin,
      max: Math.max(thresholds.nightMin, thresholds.nightMax),
    };
  };

  const dailyTally = new Map<
    string,
    { am: number; pm: number; night: number; pn: number; leave: number; empty: number }
  >();
  for (const date of periodDates) {
    dailyTally.set(date, { am: 0, pm: 0, night: 0, pn: 0, leave: 0, empty: staffList.length });
  }

  const periodDateSet = new Set(periodDates);

  const memberTally = new Map<
    number,
    {
      am: number;
      pm: number;
      night: number;
      pn: number;
      off: number;
      weekendOffDays: number;
      fullWeekendsOff: number;
      goff: number;
      al: number;
      ghka: number;
      leave: number;
      totalWorked: number;
      unassigned: number;
    }
  >();
  const weekendOffDatesByStaff = new Map<number, Set<string>>();
  for (const staff of staffList) {
    let inServiceDays = 0;
    for (const date of periodDates) {
      if (isStaffInServiceOnDate(staff, date)) {
        inServiceDays += 1;
      }
    }
    memberTally.set(staff.id, {
      am: 0,
      pm: 0,
      night: 0,
      pn: 0,
      off: 0,
      weekendOffDays: 0,
      fullWeekendsOff: 0,
      goff: 0,
      al: 0,
      ghka: 0,
      leave: 0,
      totalWorked: 0,
      unassigned: inServiceDays,
    });
    weekendOffDatesByStaff.set(staff.id, new Set<string>());
  }

  const staffById = new Map(staffList.map((s) => [s.id, s]));

  const assignedCellKeys = new Set<string>();
  const effectiveEntries: Array<{ staffId: number; dutyDate: string; shiftCode: string }> = [];

  for (const a of assignments) {
    if (a.shiftCode) {
      assignedCellKeys.add(`${a.staffId}:${a.dutyDate}`);
    }
    effectiveEntries.push({
      staffId: a.staffId,
      dutyDate: a.dutyDate,
      shiftCode: a.shiftCode,
    });
  }

  const seenRequestKeys = new Set<string>();
  for (const r of requests) {
    if (r.staff_id == null || !r.date || !r.request) continue;
    const numericStaffId = Number(r.staff_id);
    if (!Number.isFinite(numericStaffId)) continue;
    const key = `${numericStaffId}:${r.date}`;
    if (assignedCellKeys.has(key) || seenRequestKeys.has(key)) continue;
    seenRequestKeys.add(key);
    effectiveEntries.push({
      staffId: numericStaffId,
      dutyDate: r.date,
      shiftCode: r.request,
    });
  }

  const countedMemberDateKeys = new Set<string>();
  const customSemanticByCode = new Map(
    (customSemantics ?? []).map((s) => [s.shiftCode.toUpperCase(), s]),
  );

  for (const a of effectiveEntries) {
    const code = cleanShiftCode(a.shiftCode);
    const day = dailyTally.get(a.dutyDate);
    const mem = memberTally.get(a.staffId);
    const staff = staffById.get(a.staffId);
    const workMode = getMoWorkMode(staff?.staffGroup);

    const cellKey = `${a.staffId}:${a.dutyDate}`;
    if (
      mem &&
      staff &&
      code &&
      periodDateSet.has(a.dutyDate) &&
      !countedMemberDateKeys.has(cellKey) &&
      isStaffInServiceOnDate(staff, a.dutyDate)
    ) {
      countedMemberDateKeys.add(cellKey);
      mem.unassigned = Math.max(0, mem.unassigned - 1);
    }

    if (workMode === 'oh_non_clinical') {
      if (day && code) day.empty = Math.max(0, day.empty - 1);
      continue;
    }

    let isAm = code === 'AM' || code === 'AMX' || (workMode === 'oh_clinical' && code === 'OH');
    let isPm = code === 'PM' || code === 'PMX';
    let isNight =
      code === 'ND' || code === 'NIGHT' || code === 'ON' || code === 'ON1' || code === 'ON2';
    let isPostNight = code === 'PN';
    const isOff = code === 'OFF';
    const isGoff = code === 'GOFF';
    let isLeave =
      !(workMode === 'oh_clinical' && code === 'OH') &&
      [
        'AL',
        'EL',
        'MC',
        'HKA',
        'GHKA',
        'COURSE',
        'OH',
        'COURT',
        'LEAVE',
        'CR_LEAVE',
        'MATERNITY',
        'UNPAID',
      ].includes(code);

    const customSem =
      !isAm && !isPm && !isNight && !isPostNight && !isOff && !isGoff && !isLeave
        ? customSemanticByCode.get(code)
        : undefined;
    let isCustomWorkedNoBucket = false;
    if (customSem) {
      if (customSem.bucket === 'am') isAm = true;
      else if (customSem.bucket === 'pm') isPm = true;
      else if (customSem.bucket === 'night') isNight = true;
      else if (customSem.semanticClass === 'transparent') isPostNight = true;
      else if (customSem.semanticClass === 'worked') isCustomWorkedNoBucket = true;
      else if (customSem.semanticClass === 'reset') isLeave = true;
    }

    if (day) {
      if (isAm) day.am += 1;
      else if (isPm) day.pm += 1;
      else if (isNight) day.night += 1;
      else if (isPostNight) day.pn += 1;
      else if (isOff || isGoff || isLeave) day.leave += 1;
      if (code) day.empty = Math.max(0, day.empty - 1);
    }

    if (mem) {
      if (isAm) {
        mem.am += 1;
        mem.totalWorked += 1;
      } else if (isPm) {
        mem.pm += 1;
        mem.totalWorked += 1;
      } else if (code === 'MEDSB' || isCustomWorkedNoBucket) {
        mem.totalWorked += 1;
      } else if (isNight) {
        mem.night += 1;
        mem.totalWorked += 1;
      } else if (isPostNight) {
        mem.pn += 1;
      } else if (isOff) {
        mem.off += 1;
      } else if (isGoff) {
        mem.goff += 1;
      } else if (isLeave) {
        mem.leave += 1;
        if (code === 'AL') mem.al += 1;
        if (code === 'GHKA') mem.ghka += 1;
      }

      if (periodDateSet.has(a.dutyDate) && (isOff || isGoff || isLeave)) {
        const utcDay = new Date(`${a.dutyDate}T00:00:00Z`).getUTCDay();
        if (utcDay === 0 || utcDay === 6) {
          weekendOffDatesByStaff.get(a.staffId)?.add(a.dutyDate);
        }
      }
    }
  }

  for (const [staffId, mem] of memberTally.entries()) {
    const offDates = weekendOffDatesByStaff.get(staffId);
    if (!offDates || offDates.size === 0) continue;
    mem.weekendOffDays = offDates.size;
    for (const satDate of periodDates) {
      const d = new Date(`${satDate}T00:00:00Z`);
      if (d.getUTCDay() !== 6) continue;
      d.setUTCDate(d.getUTCDate() + 1);
      const sunDate = d.toISOString().slice(0, 10);
      if (periodDateSet.has(sunDate) && offDates.has(satDate) && offDates.has(sunDate)) {
        mem.fullWeekendsOff += 1;
      }
    }
  }

  const updateDraftField = (field: keyof SharedTallyThresholds, rawValue: string) => {
    setDraftThresholds((prev) => ({ ...prev, [field]: Math.max(0, Number(rawValue) || 0) }));
    setIsDirty(true);
  };

  const handleSaveThresholds = async () => {
    setTallyThresholds(draftThresholds);
    if (onSaveThresholds) {
      try {
        await onSaveThresholds(draftThresholds);
        setIsDirty(false);
      } catch {
        // Keep dirty state so the user can retry if remote sync failed.
      }
      return;
    }
    setIsDirty(false);
    showToast('Alert thresholds saved & synced with Rules & Policies ✓');
  };

  return (
    <div className="space-y-3 pt-1">
      {/* 1. Daily Shift Distribution Tally */}
      <div className="overflow-hidden rounded-[22px] border border-[#E7E5E4] bg-white shadow-[0_6px_22px_-6px_rgba(28,25,23,0.07)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E7E5E4] bg-[#FAFAF9] px-4 py-2.5">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="text-[13px] font-extrabold text-[#1C1917]">
              📊 Shift Distribution Tally
            </span>
            <span className="text-[11px] font-semibold text-[#78716C]">
              · Daily duty staffing totals &amp; alert guidance
            </span>
          </div>
          <button
            type="button"
            onClick={() => setShowSettings(!showSettings)}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold transition cursor-pointer ${
              showSettings
                ? 'bg-[#18181B] text-white border-[#18181B]'
                : 'bg-white text-[#57534E] border-[#E7E5E4] hover:border-stone-400'
            }`}
          >
            <Settings2 className="h-3.5 w-3.5" />
            <span>Alert Thresholds</span>
          </button>
        </div>

        {/* Thresholds Config Panel (Persisted & Synced to Rules & Policies) */}
        {showSettings ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#FDE68A] bg-[#FFFBEB] px-4 py-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-1.5 font-extrabold text-[#92400E]">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>Guidance Thresholds:</span>
              </span>
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-[#78716C]">
                <span>AM Min</span>
                <input
                  type="number"
                  min="0"
                  value={draftThresholds.amMin}
                  onChange={(e) => updateDraftField('amMin', e.target.value)}
                  className="h-7 w-11 rounded-md border border-[#D6D3D1] bg-white px-1.5 text-center text-xs font-extrabold text-[#1C1917]"
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-[#78716C]">
                <span>PM Min</span>
                <input
                  type="number"
                  min="0"
                  value={draftThresholds.pmMin}
                  onChange={(e) => updateDraftField('pmMin', e.target.value)}
                  className="h-7 w-11 rounded-md border border-[#D6D3D1] bg-white px-1.5 text-center text-xs font-extrabold text-[#1C1917]"
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-[#78716C]">
                <span>Night Min</span>
                <input
                  type="number"
                  min="0"
                  value={draftThresholds.nightMin}
                  onChange={(e) => updateDraftField('nightMin', e.target.value)}
                  className="h-7 w-11 rounded-md border border-[#D6D3D1] bg-white px-1.5 text-center text-xs font-extrabold text-[#1C1917]"
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-[#78716C]">
                <span>Night Max</span>
                <input
                  type="number"
                  min="0"
                  value={draftThresholds.nightMax}
                  onChange={(e) => updateDraftField('nightMax', e.target.value)}
                  className="h-7 w-11 rounded-md border border-[#D6D3D1] bg-white px-1.5 text-center text-xs font-extrabold text-[#1C1917]"
                />
              </label>
              <label className="inline-flex items-center gap-1 text-[11px] font-bold text-[#78716C]">
                <span>Leave Max</span>
                <input
                  type="number"
                  min="0"
                  value={draftThresholds.totalLeaveMax}
                  onChange={(e) => updateDraftField('totalLeaveMax', e.target.value)}
                  className="h-7 w-11 rounded-md border border-[#D6D3D1] bg-white px-1.5 text-center text-xs font-extrabold text-[#1C1917]"
                />
              </label>
            </div>

            <div className="flex items-center gap-2">
              <span
                className={`rounded-full px-2.5 py-0.5 text-[10px] font-extrabold ${
                  isDirty ? 'tone-am' : 'tone-leave'
                }`}
              >
                {isDirty ? 'Unsaved edits' : 'Synced ✓'}
              </span>
              <Link
                to="/admin/rules"
                className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-1 text-[10.5px] font-bold text-[#57534E] hover:border-stone-400 hover:text-[#18181B]"
              >
                Rules &amp; Policies ↗
              </Link>
              <button
                type="button"
                disabled={isSavingThresholds}
                onClick={() => void handleSaveThresholds()}
                className="rounded-full bg-[#0F766E] px-3 py-1 text-[11px] font-extrabold text-white hover:bg-[#115E59] disabled:opacity-60 cursor-pointer"
              >
                {isSavingThresholds ? 'Saving...' : 'Save'}
              </button>
            </div>
          </div>
        ) : null}

        {/* Tally Matrix */}
        <div className="overflow-x-auto lg:overflow-hidden">
          <table className="w-max min-w-full lg:w-full lg:table-fixed border-collapse text-center text-[10px]">
            <thead>
              <tr className="border-b border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] font-extrabold">
                <th className="sticky left-0 z-10 w-[108px] min-w-[98px] bg-[#FAF8F5] px-2.5 py-2 text-center border-r border-[#E7E5E4]">
                  Bucket
                </th>
                {periodDates.map((date) => {
                  const dayNum = parseInt(date.slice(8, 10), 10);
                  const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
                  return (
                    <th
                      key={date}
                      className={`min-w-[26px] lg:min-w-0 py-1.5 px-0.5 text-center font-extrabold ${
                        isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'
                      }`}
                    >
                      {dayNum}
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody className="text-[10px]">
              {/* Row AM */}
              <tr className="border-b border-[#F4EFE6]">
                <td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-center font-extrabold text-[#9A3412] border-r border-[#E7E5E4] whitespace-nowrap">
                  <span>☀️ AM (≥{thresholds.amMin})</span>
                  <span className="sr-only">AM Shift</span>
                </td>
                {periodDates.map((date) => {
                  const count = dailyTally.get(date)?.am ?? 0;
                  const amMin = getDayBucketThreshold(date, 'am').min;
                  const isBelow = count < amMin;
                  const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
                  return (
                    <td
                      key={date}
                      className={`py-1.5 px-0.5 text-center font-extrabold tabular-nums ${
                        isBelow ? 'bg-[#FEF2F2] text-[#DC2626]' : 'text-[#1C1917]'
                      } ${isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'}`}
                      title={isBelow ? `Alert: Below AM minimum of ${amMin}` : undefined}
                    >
                      {count}
                      {isBelow ? '⚠' : ''}
                    </td>
                  );
                })}
              </tr>

              {/* Row PM */}
              <tr className="border-b border-[#F4EFE6]">
                <td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-center font-extrabold text-[#0F766E] border-r border-[#E7E5E4] whitespace-nowrap">
                  <span>🌇 PM (≥{thresholds.pmMin})</span>
                  <span className="sr-only">PM Shift</span>
                </td>
                {periodDates.map((date) => {
                  const count = dailyTally.get(date)?.pm ?? 0;
                  const pmMin = getDayBucketThreshold(date, 'pm').min;
                  const isBelow = count < pmMin;
                  const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
                  return (
                    <td
                      key={date}
                      className={`py-1.5 px-0.5 text-center font-extrabold tabular-nums ${
                        isBelow ? 'bg-[#FEF2F2] text-[#DC2626]' : 'text-[#1C1917]'
                      } ${isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'}`}
                      title={isBelow ? `Alert: Below PM minimum of ${pmMin}` : undefined}
                    >
                      {count}
                      {isBelow ? '⚠' : ''}
                    </td>
                  );
                })}
              </tr>

              {/* Row Night */}
              <tr className="border-b border-[#F4EFE6]">
                <td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-center font-extrabold text-[#3730A3] border-r border-[#E7E5E4] whitespace-nowrap">
                  <span>
                    🌙 Night ({thresholds.nightMin}–{thresholds.nightMax})
                  </span>
                  <span className="sr-only">Night Duty</span>
                </td>
                {periodDates.map((date) => {
                  const count = dailyTally.get(date)?.night ?? 0;
                  const nightLim = getDayBucketThreshold(date, 'night');
                  const isBelow = count < nightLim.min;
                  const isAbove = count > nightLim.max;
                  const isAlert = isBelow || isAbove;
                  const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
                  return (
                    <td
                      key={date}
                      className={`py-1.5 px-0.5 text-center font-extrabold tabular-nums ${
                        isAlert ? 'bg-[#FEF2F2] text-[#DC2626]' : 'text-[#1C1917]'
                      } ${isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'}`}
                      title={
                        isBelow
                          ? `Alert: Below Night minimum of ${nightLim.min}`
                          : isAbove
                            ? `Alert: Exceeds Night maximum of ${nightLim.max}`
                            : undefined
                      }
                    >
                      {count}
                      {isAlert ? '⚠' : ''}
                    </td>
                  );
                })}
              </tr>

              {/* Row Post Night */}
              <tr className="border-b border-[#F4EFE6]">
                <td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-center font-extrabold text-[#6D28D9] border-r border-[#E7E5E4] whitespace-nowrap">
                  <span>😴 Post Night (PN)</span>
                  <span className="sr-only">Post Night</span>
                </td>
                {periodDates.map((date) => {
                  const count = dailyTally.get(date)?.pn ?? 0;
                  const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
                  return (
                    <td
                      key={date}
                      className={`py-1.5 px-0.5 text-center font-bold tabular-nums text-[#57534E] ${
                        isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'
                      }`}
                    >
                      {count}
                    </td>
                  );
                })}
              </tr>

              {/* Row Total Leave */}
              <tr className="border-b border-[#F4EFE6]">
                <td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-center font-extrabold text-[#166534] border-r border-[#E7E5E4] whitespace-nowrap">
                  <span>🌴 Leave (≤{thresholds.totalLeaveMax})</span>
                  <span className="sr-only">Total Leave</span>
                </td>
                {periodDates.map((date) => {
                  const count = dailyTally.get(date)?.leave ?? 0;
                  const isAbove = count > thresholds.totalLeaveMax;
                  const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
                  return (
                    <td
                      key={date}
                      className={`py-1.5 px-0.5 text-center font-bold tabular-nums ${
                        isAbove ? 'bg-[#FFF1F2] text-[#BE123C]' : 'text-[#57534E]'
                      } ${isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'}`}
                      title={
                        isAbove
                          ? `Alert: Exceeds Total Leave maximum of ${thresholds.totalLeaveMax}`
                          : undefined
                      }
                    >
                      {count}
                    </td>
                  );
                })}
              </tr>

              {/* Row Unassigned */}
              <tr>
                <td className="sticky left-0 z-10 bg-white px-2 py-1.5 text-center font-bold text-[#78716C] border-r border-[#E7E5E4] whitespace-nowrap">
                  ○ Unassigned
                </td>
                {periodDates.map((date) => {
                  const count = dailyTally.get(date)?.empty ?? 0;
                  const isSunday = new Date(`${date}T00:00:00Z`).getUTCDay() === 0;
                  return (
                    <td
                      key={date}
                      className={`py-1.5 px-0.5 text-center font-bold tabular-nums ${
                        count > 0 ? 'text-[#D97706]' : 'text-[#A8A29E]'
                      } ${isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'}`}
                    >
                      {count}
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* 2. Individual Member Shift Tally Card (Expandable) */}
      <div className="overflow-hidden rounded-[22px] border border-[#E7E5E4] bg-white shadow-[0_6px_22px_-6px_rgba(28,25,23,0.07)]">
        <button
          type="button"
          onClick={() => setShowMemberTally(!showMemberTally)}
          className={`flex w-full items-center justify-between bg-[#FAFAF9] px-4 py-2.5 text-left cursor-pointer ${
            showMemberTally ? 'border-b border-[#E7E5E4]' : ''
          }`}
        >
          <div className="flex items-center gap-2">
            {showMemberTally ? (
              <ChevronDown className="h-4 w-4 text-[#57534E]" />
            ) : (
              <ChevronRight className="h-4 w-4 text-[#57534E]" />
            )}
            <span className="inline-flex items-center gap-1.5 text-[13px] font-extrabold text-[#1C1917]">
              <Users className="h-4 w-4 text-[#0F766E] shrink-0" />
              <span>Individual Member Shift Tally</span>
            </span>
            <span className="text-[11px] font-semibold text-[#78716C]">
              ({staffList.length} members · Monthly workload distribution)
            </span>
          </div>
          <span className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-0.5 text-[10.5px] font-bold text-[#57534E]">
            {showMemberTally ? 'Collapse' : 'Expand'}
          </span>
        </button>

        {showMemberTally ? (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-center text-[11px]">
              <thead className="sticky top-0 z-10 bg-[#FAF8F5] text-[#57534E] font-extrabold">
                <tr className="border-b border-[#E7E5E4]">
                  <th className="sticky left-0 bg-[#FAF8F5] px-3 py-2 text-left border-r border-[#E7E5E4]">
                    Doctor Name
                  </th>
                  <th className="px-2 py-2">Code</th>
                  <th className="px-2 py-2 text-[#B45309]">AM</th>
                  <th className="px-2 py-2 text-[#0F766E]">PM</th>
                  <th className="px-2 py-2 text-[#3730A3]">NIGHT</th>
                  <th className="px-2 py-2 text-[#6D28D9]">PN</th>
                  <th className="px-2 py-2 text-[#0F766E]">
                    <span className="sr-only">Total</span>Worked
                  </th>
                  <th className="px-2 py-2 text-[#15803D]">OFF</th>
                  <th
                    className="px-2 py-2 text-[#0F766E]"
                    title="Weekend days off (Sat/Sun: OFF, GOFF, or Leave) and complete Sat+Sun weekends off"
                  >
                    Wknd OFF
                  </th>
                  {goffByStaff ? (
                    <th
                      className="px-2 py-2 text-[#57534E]"
                      title={
                        previousMonthLabel
                          ? `Carry-forward GOFF baseline from ${previousMonthLabel} (click any value to adjust)`
                          : 'Carry-forward GOFF baseline (click any value to adjust)'
                      }
                    >
                      GOFF Base
                    </th>
                  ) : null}
                  <th
                    className="px-2 py-2 text-[#6D28D9]"
                    title="Realtime GOFF balance (Baseline + Earned this month - Used this month)"
                  >
                    GOFF
                  </th>
                  <th className="px-2 py-2 text-[#0369A1]">AL</th>
                  <th className="px-2 py-2 text-[#047857]">GHKA</th>
                  <th className="px-2 py-2 text-[#BE123C]">Leaves</th>
                  <th
                    className="px-2 py-2 text-[#D97706]"
                    title="Remaining unassigned in-service days in this period"
                  >
                    Unassigned
                  </th>
                  <th className="px-3 py-2">Guidance Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F4EFE6]">
                {staffList.map((staff) => {
                  const stats = memberTally.get(staff.id) ?? {
                    am: 0,
                    pm: 0,
                    night: 0,
                    pn: 0,
                    off: 0,
                    weekendOffDays: 0,
                    fullWeekendsOff: 0,
                    goff: 0,
                    al: 0,
                    ghka: 0,
                    leave: 0,
                    totalWorked: 0,
                    unassigned: periodDates.length,
                  };
                  const isHighNight = stats.night >= 7;
                  const isLowWorked = stats.totalWorked > 0 && stats.totalWorked < 15;

                  return (
                    <tr key={staff.id} className="hover:bg-[#FAF8F5]">
                      <td className="sticky left-0 bg-white px-3 py-2 text-left font-extrabold text-[#18181B] border-r border-[#E7E5E4]">
                        {staff.rosterName}
                      </td>
                      <td className="px-2 py-2 font-mono text-[10px] text-[#78716C]">
                        {staff.staffCode}
                      </td>
                      <td className="px-2 py-2 font-extrabold text-[#B45309] tabular-nums">
                        {stats.am}
                      </td>
                      <td className="px-2 py-2 font-extrabold text-[#0F766E] tabular-nums">
                        {stats.pm}
                      </td>
                      <td
                        className={`px-2 py-2 font-extrabold tabular-nums ${
                          isHighNight ? 'text-[#DC2626]' : 'text-[#3730A3]'
                        }`}
                      >
                        {stats.night}
                      </td>
                      <td className="px-2 py-2 font-bold text-[#6D28D9] tabular-nums">
                        {stats.pn}
                      </td>
                      <td className="px-2 py-2 font-extrabold bg-[#F0FDFA] text-[#0F766E] tabular-nums">
                        {stats.totalWorked}
                      </td>
                      <td className="px-2 py-2 font-bold text-[#15803D] tabular-nums">
                        {stats.off}
                      </td>
                      <td
                        className="px-2 py-2 tabular-nums"
                        title={`${stats.weekendOffDays} weekend day(s) off (Sat/Sun) · ${stats.fullWeekendsOff} full Sat+Sun weekend(s) off`}
                      >
                        {stats.weekendOffDays > 0 ? (
                          <div className="inline-flex flex-col items-center leading-tight">
                            <span className="font-extrabold text-[#0F766E]">
                              {stats.weekendOffDays}d
                            </span>
                            <span className="text-[9px] font-semibold text-[#78716C]">
                              {stats.fullWeekendsOff} full
                            </span>
                          </div>
                        ) : (
                          <span className="font-bold text-[#A8A29E]">0</span>
                        )}
                      </td>
                      {goffByStaff ? (
                        <td className="px-2 py-1.5 tabular-nums">
                          {(() => {
                            const g = goffByStaff.get(staff.id) ?? {
                              baseline: 0,
                              autoBaseline: 0,
                              isManualBaseline: false,
                              earnedThisMonth: 0,
                              usedThisMonth: stats.goff,
                              balance: -stats.goff,
                            };
                            if (editingGoffStaffId === staff.id && onSaveGoffBaseline) {
                              return (
                                <div className="inline-flex items-center gap-1">
                                  <input
                                    type="number"
                                    value={editingGoffValue}
                                    onChange={(e) => setEditingGoffValue(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        const parsed = parseInt(editingGoffValue, 10);
                                        if (Number.isFinite(parsed)) {
                                          onSaveGoffBaseline(staff.id, parsed);
                                        }
                                        setEditingGoffStaffId(null);
                                      } else if (e.key === 'Escape') {
                                        setEditingGoffStaffId(null);
                                      }
                                    }}
                                    className="w-11 rounded border border-[#0F766E] bg-white px-1 py-0.5 text-center text-[10.5px] font-extrabold text-[#18181B]"
                                    aria-label={`Edit GOFF baseline for ${staff.rosterName}`}
                                    autoFocus
                                  />
                                  <button
                                    type="button"
                                    disabled={isSavingGoffBaseline}
                                    onClick={() => {
                                      const parsed = parseInt(editingGoffValue, 10);
                                      if (Number.isFinite(parsed)) {
                                        onSaveGoffBaseline(staff.id, parsed);
                                      }
                                      setEditingGoffStaffId(null);
                                    }}
                                    className="rounded bg-[#0F766E] p-0.5 text-white hover:opacity-90 cursor-pointer"
                                    aria-label="Save GOFF baseline"
                                  >
                                    <Check className="h-3 w-3" />
                                  </button>
                                  {g.isManualBaseline && onResetGoffBaseline ? (
                                    <button
                                      type="button"
                                      disabled={isSavingGoffBaseline}
                                      onClick={() => {
                                        onResetGoffBaseline(staff.id);
                                        setEditingGoffStaffId(null);
                                      }}
                                      title={`Reset to auto rollover (${g.autoBaseline})`}
                                      className="rounded bg-[#F5F3FF] p-0.5 text-[#6D28D9] hover:bg-[#EDE9FE] cursor-pointer"
                                      aria-label="Reset GOFF baseline to auto"
                                    >
                                      <RotateCcw className="h-3 w-3" />
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => setEditingGoffStaffId(null)}
                                    className="rounded bg-[#F5F5F4] p-0.5 text-[#57534E] hover:bg-[#E7E5E4] cursor-pointer"
                                    aria-label="Cancel GOFF baseline edit"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              );
                            }
                            return (
                              <button
                                type="button"
                                disabled={!onSaveGoffBaseline}
                                onClick={() => {
                                  if (!onSaveGoffBaseline) return;
                                  setEditingGoffStaffId(staff.id);
                                  setEditingGoffValue(String(g.baseline));
                                }}
                                title={
                                  g.isManualBaseline
                                    ? `Manual override: ${g.baseline} (auto from ${previousMonthLabel || 'previous month'} closing balance: ${g.autoBaseline}). Click to edit or reset.`
                                    : `Auto carry-forward from ${previousMonthLabel || 'previous month'} closing balance: ${g.autoBaseline}. Click to override.`
                                }
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold transition ${
                                  g.isManualBaseline
                                    ? 'border-[#C4B5FD] bg-[#F5F3FF] text-[#6D28D9]'
                                    : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E]'
                                } ${onSaveGoffBaseline ? 'cursor-pointer hover:border-[#0F766E]' : 'cursor-default'}`}
                              >
                                <span>{g.baseline}</span>
                                {onSaveGoffBaseline ? (
                                  <Pencil className="h-2.5 w-2.5 opacity-60" />
                                ) : null}
                              </button>
                            );
                          })()}
                        </td>
                      ) : null}
                      <td className="px-2 py-2 font-bold text-[#6D28D9] tabular-nums">
                        {goffByStaff
                          ? (() => {
                              const g = goffByStaff.get(staff.id);
                              if (!g) return stats.goff;
                              const balClass =
                                g.balance < 0
                                  ? 'bg-[#FEF2F2] text-[#B91C1C] border-[#FECACA]'
                                  : g.balance > 0
                                    ? 'bg-[#F3E8FF] text-[#6B21A8] border-[#D8B4FE]'
                                    : 'bg-[#F5F5F4] text-[#57534E] border-[#E7E5E4]';
                              const isPopoverOpen = activeGoffPopover?.staffId === staff.id;
                              return (
                                <button
                                  type="button"
                                  data-goff-trigger="true"
                                  aria-label={`GOFF breakdown for ${staff.rosterName}`}
                                  aria-expanded={isPopoverOpen}
                                  onMouseEnter={(e) => {
                                    if (pinnedGoffPopover) return;
                                    const r = e.currentTarget.getBoundingClientRect();
                                    setHoveredGoffPopover({
                                      staffId: staff.id,
                                      rect: {
                                        top: r.top,
                                        bottom: r.bottom,
                                        left: r.left,
                                        width: r.width,
                                      },
                                    });
                                  }}
                                  onMouseLeave={() => {
                                    setHoveredGoffPopover((prev) =>
                                      prev?.staffId === staff.id ? null : prev,
                                    );
                                  }}
                                  onClick={(e) => {
                                    const r = e.currentTarget.getBoundingClientRect();
                                    setHoveredGoffPopover(null);
                                    setPinnedGoffPopover((prev) =>
                                      prev?.staffId === staff.id
                                        ? null
                                        : {
                                            staffId: staff.id,
                                            rect: {
                                              top: r.top,
                                              bottom: r.bottom,
                                              left: r.left,
                                              width: r.width,
                                            },
                                          },
                                    );
                                  }}
                                  className="inline-flex flex-col items-center leading-tight cursor-pointer focus:outline-none"
                                >
                                  <span
                                    className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10.5px] font-extrabold ${balClass} ${
                                      isPopoverOpen ? 'ring-2 ring-[#6D28D9]/30' : ''
                                    }`}
                                  >
                                    {g.balance > 0 ? `+${g.balance}` : g.balance}
                                  </span>
                                  {g.earnedThisMonth > 0 || g.usedThisMonth > 0 ? (
                                    <span className="mt-0.5 text-[9px] font-semibold text-[#78716C]">
                                      {g.earnedThisMonth > 0 ? `+${g.earnedThisMonth}` : ''}
                                      {g.earnedThisMonth > 0 && g.usedThisMonth > 0 ? ' / ' : ''}
                                      {g.usedThisMonth > 0 ? `-${g.usedThisMonth}` : ''}
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })()
                          : stats.goff}
                      </td>
                      <td className="px-2 py-2 font-bold text-[#0369A1] tabular-nums">
                        {stats.al}
                      </td>
                      <td className="px-2 py-2 font-bold text-[#047857] tabular-nums">
                        {stats.ghka}
                      </td>
                      <td className="px-2 py-2 font-bold text-[#BE123C] tabular-nums">
                        {stats.leave}
                      </td>
                      <td
                        className={`px-2 py-2 tabular-nums ${
                          stats.unassigned > 0
                            ? 'bg-[#FFFBEB] font-extrabold text-[#D97706]'
                            : 'font-bold text-[#A8A29E]'
                        }`}
                      >
                        {stats.unassigned}
                      </td>
                      <td className="px-3 py-2">
                        {isHighNight ? (
                          <span className="inline-flex items-center gap-1 rounded-full tone-nd px-2 py-0.5 text-[10px] font-bold">
                            ⚠ Heavy Night
                          </span>
                        ) : isLowWorked ? (
                          <span className="inline-flex items-center gap-1 rounded-full tone-am px-2 py-0.5 text-[10px] font-bold">
                            Low Shifts
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full tone-leave px-2 py-0.5 text-[10px] font-bold">
                            ✓ Balanced
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </div>

      {activeGoffPopover && goffByStaff
        ? (() => {
            const staff = staffList.find((s) => s.id === activeGoffPopover.staffId);
            const g = goffByStaff.get(activeGoffPopover.staffId);
            if (!staff || !g) return null;

            const isPinned = pinnedGoffPopover?.staffId === activeGoffPopover.staffId;
            const popoverWidth = 276;
            const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
            const rawLeft =
              activeGoffPopover.rect.left + activeGoffPopover.rect.width / 2 - popoverWidth / 2;
            const clampedLeft = Math.max(8, Math.min(viewportWidth - popoverWidth - 8, rawLeft));
            const placeBelow = activeGoffPopover.rect.top < 220;
            const topPos = placeBelow
              ? activeGoffPopover.rect.bottom + 8
              : activeGoffPopover.rect.top - 8;

            const earnedItems = g.earnedDetails ?? [];
            const usedItems = g.usedDetails ?? [];
            const carryItems = !g.isManualBaseline ? (g.carryForwardDetails ?? []) : [];

            return createPortal(
              <div
                ref={goffPopoverRef}
                role="dialog"
                aria-label={`GOFF breakdown for ${staff.rosterName}`}
                style={{
                  position: 'fixed',
                  left: `${clampedLeft}px`,
                  top: `${topPos}px`,
                  transform: placeBelow ? 'none' : 'translateY(-100%)',
                  width: `${popoverWidth}px`,
                }}
                className={`z-[60] max-w-[calc(100vw-16px)] rounded-2xl border border-[#E7E5E4] bg-white p-3 text-left text-[11px] shadow-[0_14px_34px_-8px_rgba(28,25,23,0.24)] ${
                  isPinned ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-[#F5F5F4] pb-1.5">
                  <div className="font-extrabold text-[#18181B] truncate">
                    {staff.rosterName} — GOFF Breakdown
                  </div>
                  {isPinned ? (
                    <button
                      type="button"
                      onClick={() => setPinnedGoffPopover(null)}
                      className="rounded-full p-0.5 text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#18181B] cursor-pointer"
                      aria-label="Close GOFF breakdown"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : null}
                </div>

                <div className="mt-1.5 flex items-center justify-between rounded-lg bg-[#FAF8F5] px-2 py-1 text-[10px] font-bold text-[#57534E]">
                  <span>
                    Base: <strong className="text-[#18181B]">{g.baseline}</strong> (
                    {g.isManualBaseline ? 'Manual' : 'Auto'})
                  </span>
                  <span>
                    Balance:{' '}
                    <strong className={g.balance < 0 ? 'text-[#B91C1C]' : 'text-[#6B21A8]'}>
                      {g.balance > 0 ? `+${g.balance}` : g.balance}
                    </strong>
                  </span>
                </div>

                <div className="mt-2 space-y-2 max-h-60 overflow-y-auto pr-0.5">
                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wide text-[#047857]">
                      Earned this month (+{g.earnedThisMonth})
                    </div>
                    {earnedItems.length > 0 ? (
                      <ul className="mt-1 space-y-1">
                        {earnedItems.map((item, idx) => (
                          <li
                            key={`e-${idx}-${item.dateLabel}`}
                            className="flex items-start justify-between gap-2 text-[10.5px]"
                          >
                            <div className="min-w-0">
                              <span className="font-bold text-[#18181B]">{item.dateLabel}</span>
                              <span className="text-[#78716C]"> · {item.reason}</span>
                            </div>
                            <span className="shrink-0 font-extrabold text-[#047857] tabular-nums">
                              +{item.amount}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="mt-0.5 text-[10px] text-[#A8A29E]">None this month</div>
                    )}
                  </div>

                  <div>
                    <div className="text-[10px] font-extrabold uppercase tracking-wide text-[#6D28D9]">
                      Used this month (-{g.usedThisMonth})
                    </div>
                    {usedItems.length > 0 ? (
                      <ul className="mt-1 space-y-1">
                        {usedItems.map((item, idx) => (
                          <li
                            key={`u-${idx}-${item.dateLabel}`}
                            className="flex items-start justify-between gap-2 text-[10.5px]"
                          >
                            <div className="min-w-0">
                              <span className="font-bold text-[#18181B]">{item.dateLabel}</span>
                              <span className="text-[#78716C]"> · {item.reason}</span>
                            </div>
                            <span className="shrink-0 font-extrabold text-[#6D28D9] tabular-nums">
                              -{item.amount}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="mt-0.5 text-[10px] text-[#A8A29E]">None this month</div>
                    )}
                  </div>

                  {carryItems.length > 0 ? (
                    <div className="border-t border-[#F5F5F4] pt-1.5">
                      <div className="text-[10px] font-extrabold uppercase tracking-wide text-[#78716C]">
                        Prior month activity (rollover)
                      </div>
                      <ul className="mt-1 space-y-1">
                        {carryItems.map((item, idx) => (
                          <li
                            key={`c-${idx}-${item.dateLabel}`}
                            className="flex items-start justify-between gap-2 text-[10px] text-[#57534E]"
                          >
                            <div className="min-w-0">
                              <span className="font-bold">{item.dateLabel}</span>
                              <span className="text-[#78716C]"> · {item.reason}</span>
                            </div>
                            <span
                              className={`shrink-0 font-extrabold tabular-nums ${
                                item.kind === 'earned' ? 'text-[#047857]' : 'text-[#6D28D9]'
                              }`}
                            >
                              {item.kind === 'earned' ? `+${item.amount}` : `-${item.amount}`}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              </div>,
              document.body,
            );
          })()
        : null}
    </div>
  );
}
