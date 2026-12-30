import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { getShiftToneClasses, stripShiftModifiers, useIsMobileViewport } from '@/shared/ui';
import type { ShiftDefinitionRow } from '../data/rosterQueries';
import type { MemberGhkaSummary } from '../domain/ghkaLive';
import { computeMemberShiftTallies } from '../domain/memberTallies';
import {
  getMoWorkMode,
  isStaffInServiceOnDate,
  type Assignment,
  type PublicHolidayEntry,
  type RosterIssue,
  type ShiftSemanticDefinition,
  type StaffRosterIdentity,
} from '../domain/types';
import type { MemberGoffSummary } from './RosterTallyTables';

export interface RosterGridProps {
  periodDates: readonly string[];
  staffList: readonly StaffRosterIdentity[];
  assignments: readonly Assignment[];
  shiftDefinitions: readonly ShiftDefinitionRow[];
  holidays: readonly PublicHolidayEntry[];
  isEditable: boolean;
  isTableEditEnabled?: boolean;
  rosterEditMode?: 'normal' | 'fast' | 'standby' | 'extended';
  onSelectCell: (
    staff: StaffRosterIdentity,
    date: string,
    currentCode?: string,
    shiftKey?: boolean,
  ) => void;
  onBlockedEditTap?: () => void;
  selectedCell?: { staffId: number; date: string } | null;
  selectedRangeKeys?: ReadonlySet<string>;
  requests?: ReadonlyArray<{
    staff_id?: number | string;
    date: string;
    request: string;
    note?: string;
  }>;
  amendedCellKeys?: ReadonlySet<string>;
  dirtyCellKeys?: ReadonlySet<string>;
  explicitAssignmentKeys?: ReadonlySet<string>;
  workingShiftCodes?: ReadonlySet<string>;
  hideLegend?: boolean;
  showMemberInsights?: boolean;
  goffByStaff?: ReadonlyMap<number, MemberGoffSummary>;
  ghkaByStaff?: ReadonlyMap<number, MemberGhkaSummary>;
  memberIssues?: readonly RosterIssue[];
  customSemantics?: readonly ShiftSemanticDefinition[];
  onJumpToIssue?: (issue: RosterIssue) => void;
  currentUserId?: number | null;
  currentUserStaffCode?: string | null;
  todayIsoDate?: string;
  scrollContainerRef?: RefObject<HTMLDivElement | null>;
  canEditCellNotes?: boolean;
  isSavingCellNote?: boolean;
  onSaveCellNote?: (payload: {
    staff: StaffRosterIdentity;
    date: string;
    shiftCode: string;
    note: string;
  }) => Promise<void> | void;
}

export function RosterLegendItems() {
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[10px] font-bold text-[#57534E]">
      <span className="inline-flex items-center gap-1.5">
        <span className="inline-block h-2.5 w-2.5 rounded-[3px] bg-[#0F766E]" />
        <span>Solid Fill = Requested Shift (Honored)</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#D97706]" />
        <span>Override</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#0284C7]" />
        <span>MO Comment</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="inline-block h-1.5 w-1.5 rounded-full bg-[#7C3AED]" />
        <span>Admin Note</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="font-extrabold text-[#E11D48]">Δ</span>
        <span>Amended</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="rounded-[3px] bg-[#D97706] px-1 text-[7.5px] font-extrabold text-white">
          S
        </span>
        <span>Standby</span>
      </span>
      <span className="inline-flex items-center gap-1">
        <span className="rounded-[3px] bg-[#0F766E] px-1 text-[7.5px] font-extrabold text-white">
          EX
        </span>
        <span>Extended</span>
      </span>
    </div>
  );
}

const WORKING_SHIFTS = new Set(['AM', 'PM', 'ON1', 'ON2', 'ON', 'ND', 'PN', 'MEDSB']);

export function RosterGrid({
  periodDates,
  staffList,
  assignments,
  shiftDefinitions,
  holidays,
  isEditable,
  isTableEditEnabled = false,
  rosterEditMode = 'normal',
  onSelectCell,
  onBlockedEditTap: _onBlockedEditTap,
  selectedCell,
  selectedRangeKeys,
  requests = [],
  amendedCellKeys,
  dirtyCellKeys,
  explicitAssignmentKeys,
  workingShiftCodes,
  hideLegend = false,
  showMemberInsights = false,
  goffByStaff,
  ghkaByStaff,
  memberIssues,
  customSemantics,
  onJumpToIssue,
  currentUserId,
  currentUserStaffCode,
  todayIsoDate,
  scrollContainerRef,
  canEditCellNotes = false,
  isSavingCellNote = false,
  onSaveCellNote,
}: RosterGridProps) {
  const isMobileViewport = useIsMobileViewport(1023);
  const shiftDefMap = new Map(shiftDefinitions.map((d) => [d.code.toUpperCase(), d]));
  const effectiveWorkingShifts = workingShiftCodes ?? WORKING_SHIFTS;

  const memberTallyMap = useMemo(() => {
    if (!showMemberInsights) return null;
    return computeMemberShiftTallies({
      periodDates,
      staffList,
      assignments,
      requests,
      customSemantics,
    });
  }, [showMemberInsights, periodDates, staffList, assignments, requests, customSemantics]);

  const issuesByStaff = useMemo(() => {
    const map = new Map<number, RosterIssue[]>();
    if (!showMemberInsights || !memberIssues) return map;
    const rank = { error: 0, warning: 1, info: 2 } as const;
    for (const issue of memberIssues) {
      if (issue.staffId == null) continue;
      const list = map.get(issue.staffId) ?? [];
      list.push(issue);
      map.set(issue.staffId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => rank[a.severity] - rank[b.severity]);
    }
    return map;
  }, [showMemberInsights, memberIssues]);

  const [hoveredStaffPopover, setHoveredStaffPopover] = useState<{
    staffId: number;
    rect: { top: number; bottom: number; left: number; right: number; width: number };
  } | null>(null);
  const [pinnedStaffPopover, setPinnedStaffPopover] = useState<{
    staffId: number;
    rect: { top: number; bottom: number; left: number; right: number; width: number };
  } | null>(null);
  const insightPopoverRef = useRef<HTMLDivElement | null>(null);
  const insightBodyScrollRef = useRef<HTMLDivElement | null>(null);
  const activeStaffPopover = showMemberInsights
    ? (pinnedStaffPopover ?? hoveredStaffPopover)
    : null;

  const [inspectedCell, setInspectedCell] = useState<{
    staffId: number;
    date: string;
    rect: { top: number; bottom: number; left: number; right: number; width: number };
  } | null>(null);
  const [cellNoteDraft, setCellNoteDraft] = useState('');
  const cellInspectorRef = useRef<HTMLDivElement | null>(null);
  const activeInspectedCell = !isTableEditEnabled ? inspectedCell : null;

  useEffect(() => {
    if (!activeInspectedCell) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (cellInspectorRef.current?.contains(target)) return;
      if (target.closest('[data-cell-key]')) return;
      setInspectedCell(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setInspectedCell(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [activeInspectedCell]);

  useEffect(() => {
    if (!isMobileViewport || (!pinnedStaffPopover && !activeInspectedCell)) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isMobileViewport, pinnedStaffPopover, activeInspectedCell]);

  useEffect(() => {
    if (!pinnedStaffPopover) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (insightPopoverRef.current?.contains(target)) return;
      if (target.closest('[data-staff-insight-trigger="true"]')) return;
      setPinnedStaffPopover(null);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedStaffPopover(null);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [pinnedStaffPopover]);

  useEffect(() => {
    if (!hoveredStaffPopover) return;
    const onScroll = () => setHoveredStaffPopover(null);
    window.addEventListener('scroll', onScroll, true);
    return () => window.removeEventListener('scroll', onScroll, true);
  }, [hoveredStaffPopover]);

  // Map assignments by `staffId:date`
  const cellMap = new Map<string, Assignment>();
  for (const a of assignments) {
    cellMap.set(`${a.staffId}:${a.dutyDate}`, a);
  }

  // Map requests by `staffId:date`
  const requestMap = new Map<string, { request: string; note?: string }>();
  for (const r of requests) {
    if (r.staff_id != null && r.date && r.request) {
      requestMap.set(`${r.staff_id}:${r.date}`, {
        request: r.request.toUpperCase().trim(),
        note: r.note,
      });
    }
  }

  // Prototype adaptive mobile row height
  const rowTargetH =
    staffList.length <= 15 ? 36 : Math.max(27, Math.floor(540 / Math.max(1, staffList.length)));
  const cellH = Math.max(22, rowTargetH - 5);
  const cellPadY = Math.max(2, Math.floor((rowTargetH - 18) / 2));

  return (
    <div className="space-y-2">
      {/* Prototype Matrix Card */}
      <div
        ref={scrollContainerRef}
        className="overflow-x-auto lg:overflow-x-clip rounded-[20px] border border-[#E7E5E4] bg-white shadow-[0_6px_22px_-6px_rgba(28,25,23,0.07)]"
      >
        <table className="w-max min-w-full lg:w-full lg:table-fixed border-collapse text-center">
          <thead>
            <tr className="border-b border-[#E7E5E4] bg-[#FAF8F5] text-[9.5px] font-extrabold text-[#57534E]">
              <th
                scope="col"
                className="sticky top-0 lg:top-[102px] left-0 z-20 w-[108px] min-w-[96px] bg-[#FAF8F5] px-2.5 py-2 text-left font-extrabold text-[#57534E] border-r border-[#E7E5E4]"
              >
                Staff Member
              </th>

              {periodDates.map((date) => {
                const dayNum = parseInt(date.slice(8, 10), 10);
                const d = new Date(`${date}T00:00:00Z`);
                const utcDay = d.getUTCDay();
                const dayName = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][utcDay];
                const isWeekend = utcDay === 0 || utcDay === 6;
                const isSunday = utcDay === 0;
                const holiday = holidays.find((h) => h.date === date);
                const isToday = Boolean(todayIsoDate && date === todayIsoDate);

                return (
                  <th
                    key={date}
                    scope="col"
                    data-roster-date={date}
                    title={
                      holiday ? `${date}: ${holiday.name}` : isWeekend ? `${date}: Weekend` : date
                    }
                    className={`sticky top-0 lg:top-[102px] z-10 min-w-[38px] lg:min-w-0 py-1.5 px-0.5 text-center font-extrabold ${
                      isToday ? 'border-t-2 border-t-[#0F766E]' : ''
                    } ${
                      holiday
                        ? 'bg-[#FFE4E6] text-[#BE123C]'
                        : isToday
                          ? 'bg-[#F0FDFA] text-[#0F766E]'
                          : isWeekend
                            ? 'bg-[#FEF3C7] text-[#B45309]'
                            : 'bg-[#FAF8F5] text-[#57534E]'
                    } ${
                      isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'
                    }`}
                  >
                    <div className="text-[10px] font-extrabold leading-tight">{dayNum}</div>
                    <div
                      className={`text-[7px] font-extrabold leading-tight ${
                        holiday
                          ? 'text-[#E11D48]'
                          : isToday
                            ? 'text-[#0F766E]'
                            : isWeekend
                              ? 'text-[#D97706]'
                              : 'text-[#A8A29E]'
                      }`}
                    >
                      {holiday ? 'PH' : dayName}
                    </div>
                  </th>
                );
              })}
            </tr>
          </thead>

          <tbody>
            {staffList.map((staff) => {
              const rosterName =
                staff.rosterName ||
                (staff as unknown as { roster_name?: string }).roster_name ||
                'Staff';
              const staffCode =
                staff.staffCode || (staff as unknown as { staff_code?: string }).staff_code || '';
              const staffGroup =
                staff.staffGroup ||
                (staff as unknown as { staff_group?: string }).staff_group ||
                '';

              const staffIssues = showMemberInsights ? (issuesByStaff.get(staff.id) ?? []) : [];
              const errorCount = staffIssues.filter((i) => i.severity === 'error').length;
              const warningCount = staffIssues.filter((i) => i.severity === 'warning').length;
              const isInsightOpen = activeStaffPopover?.staffId === staff.id;
              const isCurrentUserRow =
                (currentUserId != null && staff.id === currentUserId) ||
                (Boolean(currentUserStaffCode) && staffCode === currentUserStaffCode);

              return (
                <tr
                  key={staff.id}
                  data-staff-id={staff.id}
                  data-current-user-row={isCurrentUserRow ? 'true' : undefined}
                  className="border-b border-[#F4EFE6] hover:bg-[#FAF8F5]/60 transition-colors"
                >
                  <th
                    scope="row"
                    title={
                      showMemberInsights
                        ? undefined
                        : `${rosterName}${staffCode ? ` · ${staffCode}` : ''}${staffGroup ? ` · ${staffGroup}` : ''}`
                    }
                    style={{ paddingTop: cellPadY, paddingBottom: cellPadY }}
                    className={`sticky left-0 z-10 w-[112px] min-w-[100px] px-2.5 text-left text-[11.5px] font-extrabold border-r border-[#E7E5E4] ${
                      isCurrentUserRow
                        ? 'border-l-[3px] border-l-[#0F766E] bg-[#F0FDFA] text-[#0F766E]'
                        : 'bg-white text-[#18181B]'
                    } ${showMemberInsights ? '' : 'truncate'}`}
                  >
                    {showMemberInsights ? (
                      <button
                        type="button"
                        data-staff-insight-trigger="true"
                        aria-label={`Inspect ${rosterName} tally and guidance`}
                        aria-expanded={isInsightOpen}
                        onMouseEnter={(e) => {
                          if (isMobileViewport || pinnedStaffPopover) return;
                          const r = e.currentTarget.getBoundingClientRect();
                          setHoveredStaffPopover({
                            staffId: staff.id,
                            rect: {
                              top: r.top,
                              bottom: r.bottom,
                              left: r.left,
                              right: r.right,
                              width: r.width,
                            },
                          });
                        }}
                        onMouseLeave={() => {
                          if (isMobileViewport) return;
                          setHoveredStaffPopover((prev) =>
                            prev?.staffId === staff.id ? null : prev,
                          );
                        }}
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          setInspectedCell(null);
                          setHoveredStaffPopover(null);
                          setPinnedStaffPopover((prev) =>
                            prev?.staffId === staff.id
                              ? null
                              : {
                                  staffId: staff.id,
                                  rect: {
                                    top: r.top,
                                    bottom: r.bottom,
                                    left: r.left,
                                    right: r.right,
                                    width: r.width,
                                  },
                                },
                          );
                        }}
                        className={`flex w-full items-center justify-between gap-1 text-left cursor-pointer rounded-md px-0.5 transition focus:outline-none ${
                          isInsightOpen ? 'text-[#0F766E]' : 'hover:text-[#0F766E]'
                        }`}
                      >
                        <span className="truncate">{rosterName}</span>
                        {errorCount > 0 ? (
                          <span className="shrink-0 inline-flex items-center rounded-full border border-[#FECACA] bg-[#FEE2E2] px-1.5 py-0 text-[9px] font-extrabold text-[#B91C1C] tabular-nums">
                            {errorCount}
                          </span>
                        ) : warningCount > 0 ? (
                          <span className="shrink-0 inline-flex items-center rounded-full border border-[#FDE68A] bg-[#FEF3C7] px-1.5 py-0 text-[9px] font-extrabold text-[#B45309] tabular-nums">
                            {warningCount}
                          </span>
                        ) : null}
                      </button>
                    ) : (
                      rosterName
                    )}
                  </th>

                  {periodDates.map((date) => {
                    const d = new Date(`${date}T00:00:00Z`);
                    const utcDay = d.getUTCDay();
                    const isWeekend = utcDay === 0 || utcDay === 6;
                    const isSunday = utcDay === 0;
                    const holiday = holidays.find((h) => h.date === date);

                    const cellKey = `${staff.id}:${date}`;
                    const assignment = cellMap.get(cellKey);
                    const shiftCode = assignment?.shiftCode;
                    const parsed = stripShiftModifiers(shiftCode);
                    const reqEntry = requestMap.get(cellKey);
                    const isAutoRequest = Boolean(
                      parsed.cleanShift &&
                      reqEntry?.request &&
                      explicitAssignmentKeys &&
                      !explicitAssignmentKeys.has(cellKey) &&
                      !dirtyCellKeys?.has(cellKey),
                    );
                    const isPendingRequest =
                      Boolean(!parsed.cleanShift && reqEntry?.request) || isAutoRequest;
                    const displayShiftCode =
                      shiftCode || (isPendingRequest ? reqEntry?.request : undefined);
                    const displayParsed = stripShiftModifiers(displayShiftCode);
                    const isHonoredRequest = Boolean(
                      !isAutoRequest &&
                      reqEntry &&
                      parsed.cleanShift &&
                      parsed.cleanShift === reqEntry.request,
                    );
                    const isOverride = Boolean(
                      reqEntry && parsed.cleanShift && parsed.cleanShift !== reqEntry.request,
                    );
                    const hasMoNote = Boolean(reqEntry?.note && reqEntry.note.trim());
                    const trimmedAdminNote = assignment?.note?.trim() ?? '';
                    const hasStandbyNote = /\bstandby\s*\(s\)/i.test(trimmedAdminNote);
                    const isStandby = parsed.isStandby || hasStandbyNote;
                    const isDisplayStandby = displayParsed.isStandby || hasStandbyNote;
                    const hasAdminNote = Boolean(
                      trimmedAdminNote && !/^standby\s*\(s\)$/i.test(trimmedAdminNote),
                    );
                    const isAmended = Boolean(amendedCellKeys?.has(`${staff.id}:${date}`));
                    const isDirty = Boolean(dirtyCellKeys?.has(`${staff.id}:${date}`));
                    const isSelected =
                      (selectedCell?.staffId === staff.id && selectedCell?.date === date) ||
                      Boolean(selectedRangeKeys?.has(`${staff.id}:${date}`));

                    const isWorking = effectiveWorkingShifts.has(parsed.cleanShift);
                    const isOutOfService = !isStaffInServiceOnDate(staff, date) && !shiftCode;
                    const isCellDisabled =
                      isOutOfService ||
                      (isEditable &&
                        isTableEditEnabled &&
                        ((rosterEditMode === 'standby' && (!parsed.cleanShift || isWorking)) ||
                          (rosterEditMode === 'extended' && !isWorking)));

                    const tdBg = holiday
                      ? 'bg-[#FFF5F6]'
                      : isWeekend
                        ? 'bg-[#FFFDF2]'
                        : 'bg-transparent';

                    const tipParts: string[] = [];
                    tipParts.push(
                      isOutOfService
                        ? `${rosterName} on ${date}: Not in service${
                            staff.startDate && date < staff.startDate
                              ? ` (starts ${staff.startDate})`
                              : staff.endDate && date > staff.endDate
                                ? ` (ended ${staff.endDate})`
                                : ''
                          }`
                        : shiftCode && !isAutoRequest
                          ? `${rosterName} on ${date}: ${shiftCode}`
                          : isPendingRequest
                            ? `${rosterName} on ${date}: Requested ${reqEntry?.request} (Auto-applied)`
                            : `${rosterName} on ${date}: No assignment`,
                    );
                    if (isHonoredRequest) {
                      tipParts.push(`Request Honored: ${reqEntry?.request}`);
                    }
                    if (isOverride) {
                      tipParts.push(
                        `Override: Requested ${reqEntry?.request} → Assigned ${parsed.cleanShift || 'None'}`,
                      );
                    }
                    if (hasMoNote) tipParts.push(`MO Note: ${reqEntry?.note}`);
                    if (isStandby) tipParts.push('Standby (S)');
                    if (hasAdminNote) tipParts.push(`Admin Note: ${assignment?.note}`);
                    if (isAmended) tipParts.push('Post-publication amendment');
                    if (isDirty) tipParts.push('Unsaved edit');

                    const modOutlineClass = isDirty
                      ? 'outline outline-[1.5px] outline-dashed outline-[#E06D53]'
                      : isStandby && parsed.isExtended
                        ? 'outline outline-[1.5px] outline-dashed outline-[#0F766E]'
                        : isStandby
                          ? 'outline outline-[1.5px] outline-[#D97706]'
                          : parsed.isExtended
                            ? 'outline outline-[1.5px] outline-[#0F766E]'
                            : isPendingRequest
                              ? 'outline outline-[1px] outline-dashed outline-[#0F766E]/55 opacity-85'
                              : '';

                    return (
                      <td
                        key={date}
                        data-cell-key={`${staff.id}:${date}`}
                        onClick={(e) => {
                          if (isEditable && isTableEditEnabled) {
                            if (isCellDisabled) return;
                            onSelectCell(staff, date, shiftCode, e.shiftKey);
                            return;
                          }
                          setPinnedStaffPopover(null);
                          setHoveredStaffPopover(null);
                          setCellNoteDraft(hasAdminNote ? trimmedAdminNote : '');
                          const r = e.currentTarget.getBoundingClientRect();
                          setInspectedCell({
                            staffId: staff.id,
                            date,
                            rect: {
                              top: r.top,
                              bottom: r.bottom,
                              left: r.left,
                              right: r.right,
                              width: r.width,
                            },
                          });
                        }}
                        className={`${tdBg} p-[1.5px] text-center transition-colors ${
                          isSunday ? 'border-r-2 border-r-[#D6D3D1]' : 'border-r border-r-[#F4EFE6]'
                        } ${isSelected ? 'ring-2 ring-[#0F766E] ring-inset z-10' : ''} ${
                          isEditable && isTableEditEnabled
                            ? isCellDisabled
                              ? 'cursor-not-allowed'
                              : 'cursor-pointer'
                            : !isOutOfService
                              ? 'cursor-pointer'
                              : ''
                        }`}
                      >
                        <div
                          title={tipParts.join('\n')}
                          style={{ height: cellH }}
                          className={`relative flex items-center justify-center rounded-[6px] tracking-tight transition-transform overflow-hidden font-extrabold text-[10.5px] sm:text-[11px] lg:text-[10.5px] ${
                            isOutOfService
                              ? 'bg-[#F5F5F4] text-[#A8A29E] opacity-55'
                              : getShiftToneClasses(
                                  displayShiftCode,
                                  isHonoredRequest,
                                  shiftDefMap.get(displayParsed.cleanShift)?.color_token,
                                )
                          } ${modOutlineClass} ${
                            isCellDisabled
                              ? isOutOfService
                                ? ''
                                : 'opacity-35'
                              : isEditable && isTableEditEnabled
                                ? 'hover:scale-[1.04] active:scale-[0.96]'
                                : ''
                          }`}
                        >
                          {hasAdminNote ? (
                            <span
                              aria-hidden="true"
                              className="absolute top-[2px] left-[2px] h-[4.5px] w-[4.5px] rounded-full bg-[#7C3AED]"
                            />
                          ) : null}
                          {hasMoNote ? (
                            <span
                              aria-hidden="true"
                              className="absolute top-[2px] right-[2px] h-[4.5px] w-[4.5px] rounded-full bg-[#0284C7]"
                            />
                          ) : null}
                          {isHonoredRequest ? (
                            <span
                              aria-hidden="true"
                              className="absolute bottom-[2px] right-[2px] h-[4.5px] w-[4.5px] rounded-full bg-[#16A34A]"
                            />
                          ) : isOverride ? (
                            <span
                              aria-hidden="true"
                              className="absolute bottom-[2px] right-[2px] h-[4.5px] w-[4.5px] rounded-full bg-[#D97706]"
                            />
                          ) : null}
                          {isAmended ? (
                            <span
                              aria-hidden="true"
                              className="absolute bottom-[1px] left-[2px] text-[6px] font-extrabold text-[#E11D48] leading-none"
                            >
                              Δ
                            </span>
                          ) : null}
                          <span>{isOutOfService ? '—' : displayParsed.cleanShift || '·'}</span>
                          {isDisplayStandby ? (
                            <span className="ml-0.5 rounded-[3px] bg-[#D97706] px-[2.5px] text-[7.5px] font-extrabold text-white leading-tight">
                              S
                            </span>
                          ) : null}
                          {displayParsed.isExtended ? (
                            <span className="ml-0.5 rounded-[3px] bg-[#0F766E] px-[2.5px] text-[7.5px] font-extrabold text-white leading-tight">
                              EX
                            </span>
                          ) : null}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Inline Prototype Legend Bar */}
      {!hideLegend ? (
        <div className="rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2">
          <RosterLegendItems />
        </div>
      ) : null}

      {activeStaffPopover && memberTallyMap
        ? (() => {
            const staff = staffList.find((s) => s.id === activeStaffPopover.staffId);
            if (!staff) return null;
            const rosterName =
              staff.rosterName ||
              (staff as unknown as { roster_name?: string }).roster_name ||
              'Staff';
            const staffCode =
              staff.staffCode || (staff as unknown as { staff_code?: string }).staff_code || '';
            const workMode = getMoWorkMode(staff.staffGroup);
            const workModeLabel =
              workMode === 'oh_non_clinical'
                ? 'OH Non-Clinical'
                : workMode === 'oh_clinical'
                  ? 'OH Clinical'
                  : 'Shift';
            const stats = memberTallyMap.get(staff.id) ?? {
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
            const g = goffByStaff?.get(staff.id);
            const ghka = ghkaByStaff?.get(staff.id);
            const staffIssues = issuesByStaff.get(staff.id) ?? [];
            const errCount = staffIssues.filter((i) => i.severity === 'error').length;
            const warnCount = staffIssues.filter((i) => i.severity === 'warning').length;
            const isPinned = pinnedStaffPopover?.staffId === staff.id;

            const popoverWidth = 332;
            const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
            const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
            const useMobileSheet = isMobileViewport || viewportWidth < 640;

            const currentStaffIdx = staffList.findIndex((s) => s.id === staff.id);
            const canCycleStaff = staffList.length > 1 && currentStaffIdx >= 0;
            const handleCycleStaff = (delta: -1 | 1) => {
              if (!canCycleStaff) return;
              const nextIdx = (currentStaffIdx + delta + staffList.length) % staffList.length;
              const nextStaff = staffList[nextIdx];
              if (!nextStaff) return;
              setPinnedStaffPopover((prev) => ({
                staffId: nextStaff.id,
                rect: prev?.rect ?? activeStaffPopover.rect,
              }));
              if (insightBodyScrollRef.current) {
                insightBodyScrollRef.current.scrollTop = 0;
              }
            };

            const leftPos = Math.max(
              8,
              Math.min(activeStaffPopover.rect.right + 8, viewportWidth - popoverWidth - 8),
            );
            const topPos = Math.max(8, Math.min(activeStaffPopover.rect.top, viewportHeight - 420));

            const insightHeader = (
              <div
                className={`flex items-start justify-between gap-2 border-b border-[#F5F5F4] ${
                  useMobileSheet ? 'shrink-0 px-4 pt-2.5 pb-2.5' : 'pb-2'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12.5px] font-extrabold text-[#18181B] truncate">
                      {rosterName}
                    </span>
                    {staffCode ? (
                      <span className="font-mono text-[10px] font-bold text-[#78716C]">
                        {staffCode}
                      </span>
                    ) : null}
                    <span className="rounded-full bg-[#F5F5F4] px-2 py-0.5 text-[9.5px] font-bold text-[#57534E]">
                      {workModeLabel}
                    </span>
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isHighNight ? (
                    <span className="rounded-full bg-[#FEF2F2] px-2 py-0.5 text-[9.5px] font-extrabold text-[#DC2626]">
                      Heavy Night
                    </span>
                  ) : isLowWorked ? (
                    <span className="rounded-full tone-am px-2 py-0.5 text-[9.5px] font-bold">
                      Low Shifts
                    </span>
                  ) : (
                    <span className="rounded-full tone-leave px-2 py-0.5 text-[9.5px] font-bold">
                      ✓ Balanced
                    </span>
                  )}
                  {useMobileSheet && canCycleStaff ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCycleStaff(-1)}
                        aria-label="Previous staff member"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B] cursor-pointer"
                      >
                        <ChevronLeft className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCycleStaff(1)}
                        aria-label="Next staff member"
                        className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:text-[#18181B] cursor-pointer"
                      >
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </>
                  ) : null}
                  {isPinned || useMobileSheet ? (
                    <button
                      type="button"
                      onClick={() => setPinnedStaffPopover(null)}
                      className={`inline-flex items-center justify-center rounded-full text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#18181B] cursor-pointer ${
                        useMobileSheet ? 'h-8 w-8 border border-[#E7E5E4] bg-[#FAF8F5]' : 'p-0.5'
                      }`}
                      aria-label="Close member insights"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <span className="text-[9px] font-semibold text-[#A8A29E]">Click to pin</span>
                  )}
                </div>
              </div>
            );

            const insightBody = (
              <div
                ref={insightBodyScrollRef}
                className={
                  useMobileSheet
                    ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-3 pb-[calc(20px+env(safe-area-inset-bottom))] space-y-2.5'
                    : 'mt-2 space-y-2.5 max-h-[65vh] overflow-y-auto pr-0.5'
                }
              >
                {/* Shift Tally Grid */}
                <div>
                  <div className="grid grid-cols-4 gap-1.5 text-center">
                    <div className="rounded-lg bg-[#E5EED8] px-1.5 py-1">
                      <div className="text-[9px] font-bold text-[#2D4A22]">AM</div>
                      <div className="text-[12px] font-extrabold text-[#2D4A22] tabular-nums">
                        {stats.am}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#FEF9C3] px-1.5 py-1">
                      <div className="text-[9px] font-bold text-[#854D0E]">PM</div>
                      <div className="text-[12px] font-extrabold text-[#854D0E] tabular-nums">
                        {stats.pm}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#FEE2E2] px-1.5 py-1">
                      <div className="text-[9px] font-bold text-[#B91C1C]">Night</div>
                      <div className="text-[12px] font-extrabold text-[#B91C1C] tabular-nums">
                        {stats.night}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#FCE7F1] px-1.5 py-1">
                      <div className="text-[9px] font-bold text-[#9D174D]">PN</div>
                      <div className="text-[12px] font-extrabold text-[#9D174D] tabular-nums">
                        {stats.pn}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#F0FDFA] border border-[#CCFBF1] px-1.5 py-1">
                      <div className="text-[9px] font-bold text-[#0F766E]">Worked</div>
                      <div className="text-[12px] font-extrabold text-[#0F766E] tabular-nums">
                        {stats.totalWorked}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#F0FDF4] px-1.5 py-1">
                      <div className="text-[9px] font-bold text-[#15803D]">OFF</div>
                      <div className="text-[12px] font-extrabold text-[#15803D] tabular-nums">
                        {stats.off}
                      </div>
                    </div>
                    <div className="rounded-lg bg-[#FAF8F5] px-1.5 py-1">
                      <div className="text-[9px] font-bold text-[#57534E]">Wknd OFF</div>
                      <div className="text-[11px] font-extrabold text-[#0F766E] tabular-nums">
                        {stats.weekendOffDays}d · {stats.fullWeekendsOff}f
                      </div>
                    </div>
                    <div
                      className={`rounded-lg px-1.5 py-1 ${
                        stats.unassigned > 0 ? 'bg-[#FFFBEB]' : 'bg-[#FAF8F5]'
                      }`}
                    >
                      <div className="text-[9px] font-bold text-[#78716C]">Unassigned</div>
                      <div
                        className={`text-[12px] font-extrabold tabular-nums ${
                          stats.unassigned > 0 ? 'text-[#D97706]' : 'text-[#A8A29E]'
                        }`}
                      >
                        {stats.unassigned}
                      </div>
                    </div>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] font-bold text-[#57534E]">
                    <span className="rounded-full bg-[#F0F9FF] px-2 py-0.5 text-[#0369A1]">
                      AL: {stats.al}
                    </span>
                    <span className="rounded-full bg-[#ECFDF5] px-2 py-0.5 text-[#047857]">
                      GHKA: {stats.ghka}
                    </span>
                    <span className="rounded-full bg-[#FFF1F2] px-2 py-0.5 text-[#BE123C]">
                      Leaves: {stats.leave}
                    </span>
                    {!g ? (
                      <span className="rounded-full bg-[#F5F3FF] px-2 py-0.5 text-[#6D28D9]">
                        GOFF: {stats.goff}
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* GOFF Summary */}
                {g ? (
                  <div className="rounded-xl border border-[#EDE9FE] bg-[#FAF8FF] p-2 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-bold text-[#57534E]">
                      <span>
                        GOFF Base: <strong className="text-[#18181B]">{g.baseline}</strong> (
                        {g.isManualBaseline ? 'Manual' : 'Auto'})
                      </span>
                      <span>
                        Balance:{' '}
                        <strong className={g.balance < 0 ? 'text-[#B91C1C]' : 'text-[#6B21A8]'}>
                          {g.balance > 0 ? `+${g.balance}` : g.balance}
                        </strong>
                      </span>
                    </div>
                    {(g.earnedDetails?.length ?? 0) > 0 || (g.usedDetails?.length ?? 0) > 0 ? (
                      <ul className="space-y-0.5 text-[10px]">
                        {(g.earnedDetails ?? []).map((item, idx) => (
                          <li
                            key={`ge-${idx}-${item.dateLabel}`}
                            className="flex items-start justify-between gap-2"
                          >
                            <span className="text-[#18181B]">
                              <strong>{item.dateLabel}</strong> ·{' '}
                              <span className="text-[#78716C]">{item.reason}</span>
                            </span>
                            <span className="shrink-0 font-extrabold text-[#047857]">
                              +{item.amount}
                            </span>
                          </li>
                        ))}
                        {(g.usedDetails ?? []).map((item, idx) => (
                          <li
                            key={`gu-${idx}-${item.dateLabel}`}
                            className="flex items-start justify-between gap-2"
                          >
                            <span className="text-[#18181B]">
                              <strong>{item.dateLabel}</strong> ·{' '}
                              <span className="text-[#78716C]">{item.reason}</span>
                            </span>
                            <span className="shrink-0 font-extrabold text-[#6D28D9]">
                              -{item.amount}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {!g.isManualBaseline && (g.carryForwardDetails?.length ?? 0) > 0 ? (
                      <div className="border-t border-[#EDE9FE] pt-1 text-[9.5px] text-[#78716C]">
                        Rollover:{' '}
                        {(g.carryForwardDetails ?? [])
                          .map(
                            (c) => `${c.kind === 'earned' ? '+' : '-'}${c.amount} (${c.dateLabel})`,
                          )
                          .join(', ')}
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Live GHKA Summary */}
                {ghka ? (
                  <div className="rounded-xl border border-[#CCFBF1] bg-[#F0FDFA]/70 p-2 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-bold text-[#57534E]">
                      <span>
                        GHKA Base: <strong className="text-[#18181B]">{ghka.baseBalance}</strong>{' '}
                        <span className="text-[9px] text-[#0F766E]">(Live)</span>
                      </span>
                      <span>
                        Balance:{' '}
                        <strong
                          className={
                            ghka.balance < 0
                              ? 'text-[#B91C1C]'
                              : ghka.balance > 0
                                ? 'text-[#047857]'
                                : 'text-[#57534E]'
                          }
                        >
                          {ghka.balance > 0 ? `+${ghka.balance}` : ghka.balance}
                        </strong>
                      </span>
                    </div>
                    {ghka.usedDetails.length > 0 ? (
                      <ul className="space-y-0.5 text-[10px]">
                        {ghka.usedDetails.map((item, idx) => (
                          <li
                            key={`ghka-u-${idx}-${item.dateLabel}`}
                            className="flex items-start justify-between gap-2"
                          >
                            <span className="text-[#18181B]">
                              <strong>{item.dateLabel}</strong> ·{' '}
                              <span className="text-[#78716C]">{item.reason}</span>
                            </span>
                            <span className="shrink-0 font-extrabold text-[#BE123C]">
                              -{item.amount}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {ghka.earnedDetails.length > 0 ? (
                      <div className="border-t border-[#CCFBF1] pt-1 space-y-0.5 text-[9.5px]">
                        <div className="font-bold text-[#0F766E]">
                          For future months (+{ghka.earnedThisMonth}, not usable this month):
                        </div>
                        <ul className="space-y-0.5 text-[10px]">
                          {ghka.earnedDetails.map((item, idx) => (
                            <li
                              key={`ghka-e-${idx}-${item.dateLabel}`}
                              className="flex items-start justify-between gap-2"
                            >
                              <span className="text-[#18181B]">
                                <strong>{item.dateLabel}</strong> ·{' '}
                                <span className="text-[#78716C]">{item.reason}</span>
                              </span>
                              <span className="shrink-0 font-extrabold text-[#047857]">
                                +{item.amount}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}

                {/* Per-Individual Rules Guidance */}
                {memberIssues !== undefined ? (
                  <div className="border-t border-[#F5F5F4] pt-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-extrabold uppercase tracking-wide text-[#57534E]">
                        Rules Guidance
                      </span>
                      <div className="flex items-center gap-1 text-[9.5px] font-extrabold">
                        {errCount > 0 ? (
                          <span className="rounded-full bg-[#FEE2E2] px-1.5 py-0.5 text-[#B91C1C]">
                            {errCount}E
                          </span>
                        ) : null}
                        {warnCount > 0 ? (
                          <span className="rounded-full bg-[#FEF3C7] px-1.5 py-0.5 text-[#B45309]">
                            {warnCount}W
                          </span>
                        ) : null}
                      </div>
                    </div>

                    {staffIssues.length === 0 ? (
                      <div className="rounded-lg bg-[#F0FDF4] px-2.5 py-1.5 text-[10.5px] font-bold text-[#15803D]">
                        ✓ No rule issues
                      </div>
                    ) : (
                      <ul className="space-y-1">
                        {staffIssues.map((issue) => {
                          const sevClass =
                            issue.severity === 'error'
                              ? 'border-[#FECACA] bg-[#FEF2F2] text-[#991B1B]'
                              : issue.severity === 'warning'
                                ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                                : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E]';
                          const canJump = Boolean(
                            isPinned && onJumpToIssue && (issue.date || issue.weekStart),
                          );
                          return (
                            <li
                              key={issue.id}
                              className={`rounded-lg border px-2 py-1.5 text-[10px] leading-snug ${sevClass}`}
                            >
                              <div className="flex items-start justify-between gap-2">
                                <span>{issue.message}</span>
                                {canJump ? (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onJumpToIssue?.(issue);
                                      setPinnedStaffPopover(null);
                                    }}
                                    className="shrink-0 rounded bg-white/90 px-1.5 py-0.5 text-[9.5px] font-extrabold text-[#0F766E] border border-[#CCFBF1] hover:bg-white cursor-pointer"
                                  >
                                    Jump →
                                  </button>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                ) : null}
              </div>
            );

            if (useMobileSheet) {
              return createPortal(
                <div
                  className="fixed inset-0 z-[70] flex items-end justify-center bg-black/45 backdrop-blur-[2px]"
                  onClick={() => setPinnedStaffPopover(null)}
                >
                  <div
                    ref={insightPopoverRef}
                    role="dialog"
                    aria-modal="true"
                    aria-label={`${rosterName} tally and guidance`}
                    onClick={(e) => e.stopPropagation()}
                    className="flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] border-t border-[#E7E5E4] bg-white text-left text-[11px] shadow-2xl"
                  >
                    <div className="pt-2 shrink-0">
                      <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3D1]" />
                    </div>
                    {insightHeader}
                    {insightBody}
                  </div>
                </div>,
                document.body,
              );
            }

            return createPortal(
              <div
                ref={insightPopoverRef}
                role="dialog"
                aria-label={`${rosterName} tally and guidance`}
                style={{
                  position: 'fixed',
                  left: `${leftPos}px`,
                  top: `${topPos}px`,
                  width: `${popoverWidth}px`,
                }}
                className={`z-[60] flex max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] flex-col rounded-2xl border border-[#E7E5E4] bg-white p-3 text-left text-[11px] shadow-[0_16px_38px_-8px_rgba(24,24,27,0.26)] ${
                  isPinned ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                {insightHeader}
                {insightBody}
              </div>,
              document.body,
            );
          })()
        : null}

      {/* Shift Cell Inspector (Normal Non-Editing Mode: View & Edit/Add Comments) */}
      {activeInspectedCell
        ? (() => {
            const staff = staffList.find((s) => s.id === activeInspectedCell.staffId);
            if (!staff) return null;
            const date = activeInspectedCell.date;
            const rosterName =
              staff.rosterName ||
              (staff as unknown as { roster_name?: string }).roster_name ||
              'Staff';
            const staffCode =
              staff.staffCode || (staff as unknown as { staff_code?: string }).staff_code || '';
            const cellKey = `${staff.id}:${date}`;
            const assignment = cellMap.get(cellKey);
            const shiftCode = assignment?.shiftCode;
            const parsed = stripShiftModifiers(shiftCode);
            const reqEntry = requestMap.get(cellKey);
            const isAutoRequest = Boolean(
              parsed.cleanShift &&
              reqEntry?.request &&
              explicitAssignmentKeys &&
              !explicitAssignmentKeys.has(cellKey) &&
              !dirtyCellKeys?.has(cellKey),
            );
            const isPendingRequest =
              Boolean(!parsed.cleanShift && reqEntry?.request) || isAutoRequest;
            const displayShiftCode =
              shiftCode || (isPendingRequest ? reqEntry?.request : undefined) || '';
            const displayParsed = stripShiftModifiers(displayShiftCode);
            const isHonoredRequest = Boolean(
              !isAutoRequest &&
              reqEntry &&
              parsed.cleanShift &&
              parsed.cleanShift === reqEntry.request,
            );
            const isOverride = Boolean(
              reqEntry && parsed.cleanShift && parsed.cleanShift !== reqEntry.request,
            );
            const hasMoNote = Boolean(reqEntry?.note && reqEntry.note.trim());
            const trimmedAdminNote = assignment?.note?.trim() ?? '';
            const hasStandbyNote = /\bstandby\s*\(s\)/i.test(trimmedAdminNote);
            const isDisplayStandby = displayParsed.isStandby || hasStandbyNote;
            const hasAdminNote = Boolean(
              trimmedAdminNote && !/^standby\s*\(s\)$/i.test(trimmedAdminNote),
            );
            const initialEditableNote = hasAdminNote ? trimmedAdminNote : '';
            const isAmended = Boolean(amendedCellKeys?.has(cellKey));
            const isOutOfService = !isStaffInServiceOnDate(staff, date) && !shiftCode;
            const holiday = holidays.find((h) => h.date === date);
            const dateLabel = new Date(`${date}T00:00:00Z`).toLocaleDateString('en-US', {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            });

            const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1024;
            const viewportHeight = typeof window !== 'undefined' ? window.innerHeight : 768;
            const useMobileSheet = isMobileViewport || viewportWidth < 640;
            const popoverWidth = 320;
            const leftPos = Math.max(
              8,
              Math.min(activeInspectedCell.rect.left, viewportWidth - popoverWidth - 8),
            );
            const placeAbove = activeInspectedCell.rect.bottom > viewportHeight - 280;
            const topPos = placeAbove
              ? Math.max(8, activeInspectedCell.rect.top - 8)
              : Math.min(activeInspectedCell.rect.bottom + 6, viewportHeight - 280);

            const inspectorHeader = (
              <div
                className={`flex items-start justify-between gap-2 border-b border-[#F5F5F4] ${
                  useMobileSheet ? 'shrink-0 px-4 pt-2.5 pb-2.5' : 'pb-2'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12.5px] font-extrabold text-[#18181B] truncate">
                      {rosterName}
                    </span>
                    {staffCode ? (
                      <span className="font-mono text-[10px] font-bold text-[#78716C]">
                        {staffCode}
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold text-[#78716C]">
                    <span>{dateLabel}</span>
                    {holiday ? (
                      <span className="rounded-full bg-[#FFE4E6] px-2 py-0.5 text-[9.5px] font-extrabold text-[#BE123C]">
                        PH · {holiday.name}
                      </span>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close shift details"
                  onClick={() => setInspectedCell(null)}
                  className={`inline-flex shrink-0 items-center justify-center rounded-full text-[#78716C] hover:bg-[#F5F5F4] hover:text-[#18181B] cursor-pointer ${
                    useMobileSheet ? 'h-8 w-8 border border-[#E7E5E4] bg-[#FAF8F5]' : 'p-0.5'
                  }`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );

            const inspectorBody = (
              <div
                className={
                  useMobileSheet
                    ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain touch-pan-y px-4 py-3 pb-[calc(20px+env(safe-area-inset-bottom))] space-y-3'
                    : 'mt-2.5 space-y-2.5 max-h-[60vh] overflow-y-auto pr-0.5'
                }
              >
                {/* Shift Summary */}
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className={`inline-flex items-center rounded-lg px-2.5 py-1 text-xs font-extrabold ${
                      isOutOfService
                        ? 'bg-[#F5F5F4] text-[#78716C]'
                        : getShiftToneClasses(
                            displayShiftCode,
                            isHonoredRequest,
                            shiftDefMap.get(displayParsed.cleanShift)?.color_token,
                          )
                    }`}
                  >
                    {isOutOfService ? 'Not in service' : displayShiftCode || 'Unassigned'}
                  </span>
                  {isDisplayStandby ? (
                    <span className="rounded-full bg-[#FEF3C7] px-2 py-0.5 text-[10px] font-extrabold text-[#92400E]">
                      Standby (S)
                    </span>
                  ) : null}
                  {displayParsed.isExtended ? (
                    <span className="rounded-full bg-[#CCFBF1] px-2 py-0.5 text-[10px] font-extrabold text-[#0F766E]">
                      Extended (EX)
                    </span>
                  ) : null}
                  {isAmended ? (
                    <span className="rounded-full bg-[#FFE4E6] px-2 py-0.5 text-[10px] font-extrabold text-[#BE123C]">
                      Δ Amended
                    </span>
                  ) : null}
                </div>

                {/* Request Status */}
                {reqEntry ? (
                  <div
                    className={`rounded-xl border px-3 py-2 text-[11px] font-bold ${
                      isOverride
                        ? 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                        : 'border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D]'
                    }`}
                  >
                    {isOverride
                      ? `Override: Requested ${reqEntry.request} → Assigned ${parsed.cleanShift || 'None'}`
                      : isPendingRequest
                        ? `Requested ${reqEntry.request} (Auto-applied)`
                        : `✓ Request Honored: ${reqEntry.request}`}
                  </div>
                ) : null}

                {/* MO Request Comment */}
                {hasMoNote ? (
                  <div className="rounded-xl border border-[#BAE6FD] bg-[#F0F9FF] px-3 py-2 space-y-0.5">
                    <div className="text-[9.5px] font-extrabold uppercase tracking-wide text-[#0369A1]">
                      MO Comment
                    </div>
                    <p className="text-xs font-medium text-[#0C4A6E] whitespace-pre-wrap break-words">
                      {reqEntry?.note}
                    </p>
                  </div>
                ) : null}

                {/* Admin Note / Comment */}
                {canEditCellNotes && onSaveCellNote ? (
                  displayShiftCode ? (
                    <div className="space-y-1.5">
                      <label
                        htmlFor="cell-inspector-admin-note"
                        className="block text-[10px] font-extrabold uppercase tracking-wide text-[#6D28D9]"
                      >
                        Admin Note / Comment
                      </label>
                      <textarea
                        id="cell-inspector-admin-note"
                        rows={3}
                        value={cellNoteDraft}
                        onChange={(e) => setCellNoteDraft(e.target.value)}
                        placeholder="Add a note or comment for this shift..."
                        className="w-full rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-medium text-[#18181B] placeholder:text-[#A8A29E] focus:border-[#0F766E] focus:bg-white focus:outline-none resize-y"
                      />
                      <div className="flex items-center justify-end gap-2">
                        {hasAdminNote || cellNoteDraft.trim().length > 0 ? (
                          <button
                            type="button"
                            disabled={isSavingCellNote}
                            onClick={async () => {
                              setCellNoteDraft('');
                              if (hasAdminNote) {
                                await onSaveCellNote({
                                  staff,
                                  date,
                                  shiftCode: displayShiftCode,
                                  note: '',
                                });
                              }
                            }}
                            className="min-h-[34px] rounded-full border border-[#E7E5E4] bg-white px-3 text-[11px] font-bold text-[#57534E] hover:bg-stone-100 disabled:opacity-50 cursor-pointer"
                          >
                            Clear
                          </button>
                        ) : null}
                        <button
                          type="button"
                          disabled={
                            isSavingCellNote || cellNoteDraft.trim() === initialEditableNote
                          }
                          onClick={async () => {
                            await onSaveCellNote({
                              staff,
                              date,
                              shiftCode: displayShiftCode,
                              note: cellNoteDraft.trim(),
                            });
                            setInspectedCell(null);
                          }}
                          className="min-h-[34px] rounded-full bg-[#0F766E] px-4 text-[11px] font-extrabold text-white hover:bg-[#115E59] disabled:opacity-45 cursor-pointer"
                        >
                          {isSavingCellNote ? 'Saving...' : 'Save Note'}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] px-3 py-2 text-[11px] font-semibold text-[#78716C]">
                      Assign a shift in Edit mode first to add an admin note.
                    </div>
                  )
                ) : hasAdminNote ? (
                  <div className="rounded-xl border border-[#DDD6FE] bg-[#F5F3FF] px-3 py-2 space-y-0.5">
                    <div className="text-[9.5px] font-extrabold uppercase tracking-wide text-[#6D28D9]">
                      Admin Note
                    </div>
                    <p className="text-xs font-medium text-[#4C1D95] whitespace-pre-wrap break-words">
                      {trimmedAdminNote}
                    </p>
                  </div>
                ) : !hasMoNote ? (
                  <div className="text-[11px] font-semibold text-[#A8A29E]">
                    No comments or notes on this shift.
                  </div>
                ) : null}
              </div>
            );

            if (useMobileSheet) {
              return createPortal(
                <div
                  className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 backdrop-blur-[2px]"
                  onClick={() => setInspectedCell(null)}
                >
                  <div
                    ref={cellInspectorRef}
                    role="region"
                    aria-label={`${rosterName} shift details`}
                    data-testid="cell-inspector-popover"
                    onClick={(e) => e.stopPropagation()}
                    className="flex max-h-[80dvh] w-full max-w-lg flex-col overflow-hidden rounded-t-[24px] border-t border-[#E7E5E4] bg-white text-left text-[11px] shadow-2xl"
                  >
                    <div className="pt-2 shrink-0">
                      <div className="mx-auto h-1 w-10 rounded-full bg-[#D6D3D1]" />
                    </div>
                    {inspectorHeader}
                    {inspectorBody}
                  </div>
                </div>,
                document.body,
              );
            }

            return createPortal(
              <div
                ref={cellInspectorRef}
                role="region"
                aria-label={`${rosterName} shift details`}
                data-testid="cell-inspector-popover"
                style={{
                  position: 'fixed',
                  left: `${leftPos}px`,
                  top: `${topPos}px`,
                  transform: placeAbove ? 'translateY(-100%)' : 'none',
                  width: `${popoverWidth}px`,
                }}
                className="z-[60] flex max-h-[calc(100vh-16px)] max-w-[calc(100vw-16px)] flex-col rounded-2xl border border-[#E7E5E4] bg-white p-3 text-left text-[11px] shadow-[0_16px_38px_-8px_rgba(24,24,27,0.26)]"
              >
                {inspectorHeader}
                {inspectorBody}
              </div>,
              document.body,
            );
          })()
        : null}
    </div>
  );
}
