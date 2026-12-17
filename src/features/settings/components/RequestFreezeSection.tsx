import { useMemo, useState } from 'react';
import { CalendarOff, Lock, Pencil, Plus, ShieldAlert, Trash2 } from 'lucide-react';
import {
  formatFreezeDateRange,
  formatFreezeScopeLabel,
  getFreezePeriodStatus,
  getMalaysiaTodayIso,
  normalizeShiftCodes,
  type RequestFreezePeriod,
  type RequestFreezeScope,
} from '@/features/requests/domain/freeze';
import { getRequestPillClasses } from '@/features/requests/requestTone';
import {
  useCreateRequestFreezePeriodMutation,
  useDeleteRequestFreezePeriodMutation,
  useRequestFreezePeriodsQuery,
  useUpdateRequestFreezePeriodMutation,
} from '@/features/requests/useRequestFreezePeriods';
import { useRequestShiftDefinitionsQuery } from '@/features/requests/useRequests';
import { Modal, SkeletonCardList, useToast } from '@/shared/ui';

const STANDARD_MO_SHIFT_CODES = ['AM', 'PM', 'ON1', 'OFF', 'AL', 'HKA', 'GHKA', 'COURSE', 'MEDSB'];
const LEGACY_HIDDEN_SHIFTS = new Set(['ON', 'NIGHT', 'ND']);

const STATUS_BADGE_MAP: Record<
  ReturnType<typeof getFreezePeriodStatus>,
  { label: string; className: string }
> = {
  active: {
    label: 'Active Now',
    className: 'border-[#FECACA] bg-[#FFE4E6] text-[#BE123C]',
  },
  upcoming: {
    label: 'Upcoming',
    className: 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]',
  },
  paused: {
    label: 'Paused',
    className: 'border-[#E7E5E4] bg-[#F5F5F4] text-[#78716C]',
  },
  expired: {
    label: 'Past',
    className: 'border-[#E7E5E4] bg-[#FAF8F5] text-[#A8A29E]',
  },
};

function computeInclusiveDays(startDate: string, endDate: string): number | null {
  if (!startDate || !endDate || endDate < startDate) return null;
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return null;
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1);
}

export function RequestFreezeSection() {
  const showToast = useToast();
  const { data: freezePeriods = [], isLoading, error } = useRequestFreezePeriodsQuery();
  const { data: dbShiftDefs = [] } = useRequestShiftDefinitionsQuery();
  const createMutation = useCreateRequestFreezePeriodMutation();
  const updateMutation = useUpdateRequestFreezePeriodMutation();
  const deleteMutation = useDeleteRequestFreezePeriodMutation();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<RequestFreezePeriod | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  // Modal form state
  const [label, setLabel] = useState('');
  const [durationMode, setDurationMode] = useState<'single' | 'range'>('single');
  const [startDate, setStartDate] = useState(() => getMalaysiaTodayIso());
  const [endDate, setEndDate] = useState(() => getMalaysiaTodayIso());
  const [scope, setScope] = useState<RequestFreezeScope>('all');
  const [selectedShiftCodes, setSelectedShiftCodes] = useState<string[]>(['OFF', 'AL']);
  const [reason, setReason] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [formError, setFormError] = useState('');

  const availableShiftCodes = useMemo(() => {
    const dbCodes = dbShiftDefs
      .filter((s) => s.is_active && !LEGACY_HIDDEN_SHIFTS.has(s.code.toUpperCase()))
      .map((s) => s.code);
    return normalizeShiftCodes([...STANDARD_MO_SHIFT_CODES, ...dbCodes]);
  }, [dbShiftDefs]);

  const todayIso = getMalaysiaTodayIso();

  const sortedRules = useMemo(() => {
    const rank: Record<ReturnType<typeof getFreezePeriodStatus>, number> = {
      active: 0,
      upcoming: 1,
      paused: 2,
      expired: 3,
    };
    return [...freezePeriods].sort((a, b) => {
      const ra = rank[getFreezePeriodStatus(a, todayIso)];
      const rb = rank[getFreezePeriodStatus(b, todayIso)];
      if (ra !== rb) return ra - rb;
      if (a.start_date !== b.start_date) return a.start_date.localeCompare(b.start_date);
      return a.id - b.id;
    });
  }, [freezePeriods, todayIso]);

  const activeLiveCount = useMemo(
    () =>
      freezePeriods.filter((rule) => {
        const st = getFreezePeriodStatus(rule, todayIso);
        return st === 'active' || st === 'upcoming';
      }).length,
    [freezePeriods, todayIso],
  );

  const openCreateModal = () => {
    const defaultDate = getMalaysiaTodayIso();
    setEditingRule(null);
    setLabel('');
    setDurationMode('single');
    setStartDate(defaultDate);
    setEndDate(defaultDate);
    setScope('all');
    setSelectedShiftCodes(['OFF', 'AL']);
    setReason('');
    setIsActive(true);
    setFormError('');
    setIsModalOpen(true);
  };

  const openEditModal = (rule: RequestFreezePeriod) => {
    setEditingRule(rule);
    setLabel(rule.label);
    setDurationMode(rule.start_date === rule.end_date ? 'single' : 'range');
    setStartDate(rule.start_date);
    setEndDate(rule.end_date);
    setScope(rule.scope);
    setSelectedShiftCodes(rule.shift_codes.length > 0 ? rule.shift_codes : ['OFF', 'AL']);
    setReason(rule.reason ?? '');
    setIsActive(rule.is_active);
    setFormError('');
    setIsModalOpen(true);
  };

  const toggleShiftCode = (code: string) => {
    setFormError('');
    setSelectedShiftCodes((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code],
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    const cleanLabel = label.trim();
    if (!cleanLabel) {
      setFormError('Please enter a freeze period label.');
      return;
    }

    const effectiveEndDate = durationMode === 'single' ? startDate : endDate;
    if (!startDate || !effectiveEndDate) {
      setFormError('Please select valid freeze dates.');
      return;
    }
    if (effectiveEndDate < startDate) {
      setFormError('End date must be on or after the start date.');
      return;
    }

    const cleanCodes = scope === 'specific' ? normalizeShiftCodes(selectedShiftCodes) : [];
    if (scope === 'specific' && cleanCodes.length === 0) {
      setFormError('Select at least one shift code to block.');
      return;
    }

    const payload = {
      label: cleanLabel,
      start_date: startDate,
      end_date: effectiveEndDate,
      scope,
      shift_codes: cleanCodes,
      reason: reason.trim() || null,
      is_active: isActive,
    };

    try {
      if (editingRule) {
        await updateMutation.mutateAsync({ id: editingRule.id, ...payload });
        showToast('Freeze period updated ✓');
      } else {
        await createMutation.mutateAsync(payload);
        showToast('Freeze period added ✓');
      }
      setIsModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save freeze period.');
    }
  };

  const handleToggleActive = async (rule: RequestFreezePeriod) => {
    try {
      await updateMutation.mutateAsync({ id: rule.id, is_active: !rule.is_active });
      showToast(rule.is_active ? 'Freeze period paused' : 'Freeze period activated ✓');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update freeze period.');
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await deleteMutation.mutateAsync(id);
      setConfirmDeleteId(null);
      showToast('Freeze period deleted');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete freeze period.');
    }
  };

  const isMutating =
    createMutation.isPending || updateMutation.isPending || deleteMutation.isPending;
  const durationDays = durationMode === 'single' ? 1 : computeInclusiveDays(startDate, endDate);

  return (
    <section
      aria-labelledby="request-freeze-heading"
      className="rounded-[22px] border border-[#E7E5E4] bg-white p-4 sm:p-6 shadow-[0_2px_10px_rgba(28,25,23,0.03)] space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[#EFECE6]">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="request-freeze-heading" className="text-[15px] font-extrabold text-[#18181B]">
              Request Freeze &amp; Blocked Dates
            </h2>
            <span
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold ${
                activeLiveCount > 0
                  ? 'border-[#FECACA] bg-[#FFE4E6] text-[#BE123C]'
                  : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#78716C]'
              }`}
            >
              <Lock className="h-3 w-3" />
              <span>
                {activeLiveCount} {activeLiveCount === 1 ? 'Active Rule' : 'Active Rules'}
              </span>
            </span>
          </div>
          <p className="mt-0.5 text-xs font-medium text-[#78716C]">
            Block MO request submissions, edits, and deletions on specific dates or date ranges.
            Owner/Admin override remains available.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-[0_2px_10px_rgba(15,118,110,0.22)] transition hover:bg-[#0D655E] cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add Freeze Period</span>
        </button>
      </div>

      {error ? (
        <div
          role="alert"
          className="rounded-[14px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-xs font-semibold text-[#B91C1C]"
        >
          {error instanceof Error ? error.message : 'Unable to load freeze periods.'}
        </div>
      ) : null}

      {isLoading ? (
        <SkeletonCardList count={2} srLabel="Loading request freeze periods..." />
      ) : sortedRules.length === 0 ? (
        <div className="rounded-[16px] border border-dashed border-[#D6D3D1] bg-[#FAF8F5] p-6 text-center space-y-1.5">
          <div className="mx-auto flex h-9 w-9 items-center justify-center rounded-full bg-white border border-[#E7E5E4] text-[#78716C]">
            <CalendarOff className="h-4 w-4" />
          </div>
          <p className="text-xs font-extrabold text-[#18181B]">No freeze periods configured</p>
          <p className="text-[11px] font-medium text-[#78716C]">
            Add a freeze date or range to block MO shift requests during festive periods, audits, or
            high-load events.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {sortedRules.map((rule) => {
            const status = getFreezePeriodStatus(rule, todayIso);
            const badge = STATUS_BADGE_MAP[status];
            const isConfirmingDelete = confirmDeleteId === rule.id;

            return (
              <div
                key={rule.id}
                className={`rounded-[16px] border p-3.5 sm:p-4 transition ${
                  status === 'active'
                    ? 'border-[#FECDD3] bg-[#FFF1F2]/55'
                    : rule.is_active
                      ? 'border-[#EFECE6] bg-[#FAF8F5]'
                      : 'border-[#EFECE6] bg-[#FAF8F5]/60 opacity-80'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[13px] font-extrabold text-[#18181B]">
                        {rule.label}
                      </span>
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-extrabold ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="rounded-full border border-[#E7E5E4] bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#57534E]">
                        {formatFreezeScopeLabel(rule)}
                      </span>
                    </div>

                    <p className="text-xs font-bold text-[#0F766E]">
                      {formatFreezeDateRange(rule.start_date, rule.end_date)}
                    </p>

                    {rule.reason ? (
                      <p className="text-[11.5px] font-medium text-[#57534E] leading-snug">
                        {rule.reason}
                      </p>
                    ) : null}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rule.is_active}
                      aria-label={`Toggle ${rule.label}`}
                      disabled={isMutating}
                      onClick={() => void handleToggleActive(rule)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-2.5 py-1 text-[11px] font-extrabold text-[#18181B] hover:bg-[#FAF8F5] disabled:opacity-50 cursor-pointer"
                    >
                      <span
                        className={`h-2 w-2 rounded-full ${
                          rule.is_active ? 'bg-[#0F766E]' : 'bg-[#A8A29E]'
                        }`}
                      />
                      <span>{rule.is_active ? 'Active' : 'Paused'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={isMutating}
                      onClick={() => openEditModal(rule)}
                      aria-label={`Edit ${rule.label}`}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#E7E5E4] bg-white px-3 py-1 text-[11px] font-extrabold text-[#18181B] hover:border-[#0F766E] hover:text-[#0F766E] disabled:opacity-50 cursor-pointer"
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Edit</span>
                    </button>

                    {isConfirmingDelete ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() => void handleDelete(rule.id)}
                          className="inline-flex min-h-[34px] items-center rounded-full bg-[#B91C1C] px-3 py-1 text-[11px] font-extrabold text-white hover:bg-[#991B1B] disabled:opacity-50 cursor-pointer"
                        >
                          Confirm?
                        </button>
                        <button
                          type="button"
                          disabled={isMutating}
                          onClick={() => setConfirmDeleteId(null)}
                          className="inline-flex min-h-[34px] items-center rounded-full border border-[#E7E5E4] bg-white px-2.5 py-1 text-[11px] font-bold text-[#57534E] hover:bg-[#FAF8F5] cursor-pointer"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isMutating}
                        onClick={() => setConfirmDeleteId(rule.id)}
                        aria-label={`Delete ${rule.label}`}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#FECACA] bg-[#FEF2F2] px-3 py-1 text-[11px] font-extrabold text-[#B91C1C] hover:bg-rose-100 disabled:opacity-50 cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Modal
        isOpen={isModalOpen}
        onClose={() => !isMutating && setIsModalOpen(false)}
        title={editingRule ? 'Edit Request Freeze Period' : 'Add Request Freeze Period'}
        description="Freeze a single date or date range so MOs cannot submit, edit, or delete matching requests."
        presentation="drawer"
        maxWidth="md"
        footer={
          <div className="flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={isMutating}
              onClick={() => setIsModalOpen(false)}
              className="rounded-full border border-[#E7E5E4] bg-white px-4 py-2 text-xs font-extrabold text-[#57534E] hover:bg-[#FAF8F5] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              form="request-freeze-form"
              disabled={isMutating}
              className="rounded-full bg-[#0F766E] px-5 py-2 text-xs font-extrabold text-white hover:bg-[#0D655E] disabled:opacity-50 cursor-pointer"
            >
              {isMutating
                ? 'Saving...'
                : editingRule
                  ? 'Save Freeze Changes'
                  : 'Create Freeze Period'}
            </button>
          </div>
        }
      >
        <form id="request-freeze-form" onSubmit={handleSave} className="space-y-4">
          <div>
            <label
              htmlFor="freeze-label"
              className="block text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#57534E] mb-1"
            >
              Rule Label *
            </label>
            <input
              id="freeze-label"
              type="text"
              maxLength={120}
              value={label}
              onChange={(e) => {
                setFormError('');
                setLabel(e.target.value);
              }}
              placeholder="e.g. Hari Raya Aidilfitri Freeze"
              className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#57534E]">
                Duration
              </span>
              {durationDays ? (
                <span className="rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#0F766E]">
                  {durationDays} {durationDays === 1 ? 'day' : 'days'}
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-[14px] bg-[#EFECE6] p-1">
              <button
                type="button"
                onClick={() => {
                  setDurationMode('single');
                  setEndDate(startDate);
                }}
                className={`rounded-[10px] py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  durationMode === 'single'
                    ? 'bg-[#18181B] text-white shadow-xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Single Date
              </button>
              <button
                type="button"
                onClick={() => {
                  setDurationMode('range');
                  if (endDate < startDate) setEndDate(startDate);
                }}
                className={`rounded-[10px] py-1.5 text-xs font-extrabold transition cursor-pointer ${
                  durationMode === 'range'
                    ? 'bg-[#18181B] text-white shadow-xs'
                    : 'text-[#57534E] hover:text-[#18181B]'
                }`}
              >
                Date Range
              </button>
            </div>

            <div
              className={`grid gap-3 ${durationMode === 'range' ? 'grid-cols-2' : 'grid-cols-1'}`}
            >
              <div>
                <label
                  htmlFor="freeze-start-date"
                  className="block text-[11px] font-bold text-[#57534E] mb-1"
                >
                  {durationMode === 'single' ? 'Freeze Date' : 'Start Date'}
                </label>
                <input
                  id="freeze-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => {
                    const nextStart = e.target.value;
                    setFormError('');
                    setStartDate(nextStart);
                    if (durationMode === 'single' || endDate < nextStart) {
                      setEndDate(nextStart);
                    }
                  }}
                  className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-extrabold text-[#18181B] focus:border-[#0F766E] focus:outline-none"
                />
              </div>

              {durationMode === 'range' ? (
                <div>
                  <label
                    htmlFor="freeze-end-date"
                    className="block text-[11px] font-bold text-[#57534E] mb-1"
                  >
                    End Date
                  </label>
                  <input
                    id="freeze-end-date"
                    type="date"
                    min={startDate}
                    value={endDate}
                    onChange={(e) => {
                      setFormError('');
                      setEndDate(e.target.value);
                    }}
                    className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-extrabold text-[#18181B] focus:border-[#0F766E] focus:outline-none"
                  />
                </div>
              ) : null}
            </div>
          </div>

          <div className="space-y-2">
            <span className="block text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#57534E]">
              Blocked Request Types
            </span>
            <div className="grid grid-cols-1 gap-2">
              {(
                [
                  {
                    id: 'all',
                    title: 'All Requests (Full Blackout)',
                    desc: 'Blocks every shift & leave request on these dates.',
                  },
                  {
                    id: 'off_group',
                    title: 'OFF / Leave Group Only',
                    desc: 'Blocks OFF, GOFF, AL, MC, EL, HKA, GHKA & COURSE; AM/PM/ON1 stay open.',
                  },
                  {
                    id: 'specific',
                    title: 'Specific Shift Codes',
                    desc: 'Choose exact shift or leave codes to freeze.',
                  },
                ] as const
              ).map((option) => {
                const selected = scope === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => {
                      setFormError('');
                      setScope(option.id);
                    }}
                    className={`rounded-[14px] border-[1.5px] px-3.5 py-2.5 text-left transition cursor-pointer ${
                      selected
                        ? 'border-[#0F766E] bg-[#F0FDFA]'
                        : 'border-[#E7E5E4] bg-[#FAF8F5] hover:border-[#A8A29E]'
                    }`}
                  >
                    <p
                      className={`text-xs font-extrabold ${
                        selected ? 'text-[#0F766E]' : 'text-[#18181B]'
                      }`}
                    >
                      {option.title}
                    </p>
                    <p className="text-[11px] font-medium text-[#57534E]">{option.desc}</p>
                  </button>
                );
              })}
            </div>

            {scope === 'specific' ? (
              <div className="rounded-[14px] border border-[#EFECE6] bg-[#FAF8F5] p-3 space-y-2">
                <p className="text-[11px] font-bold text-[#57534E]">
                  Select shift codes to block ({selectedShiftCodes.length} selected):
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {availableShiftCodes.map((code) => {
                    const isPicked = selectedShiftCodes.includes(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        aria-pressed={isPicked}
                        onClick={() => toggleShiftCode(code)}
                        className={`rounded-full px-3 py-1 text-[11px] font-extrabold transition cursor-pointer ${getRequestPillClasses(
                          code,
                        )} ${
                          isPicked
                            ? 'ring-2 ring-[#18181B] ring-offset-1'
                            : 'opacity-55 hover:opacity-100'
                        }`}
                      >
                        {code}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          <div>
            <label
              htmlFor="freeze-reason"
              className="block text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#57534E] mb-1"
            >
              Reason / MO Notice (Optional)
            </label>
            <textarea
              id="freeze-reason"
              rows={2}
              maxLength={500}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Shown to MOs when they tap a frozen date (e.g. Festive staffing protection)"
              className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-xs font-medium text-[#18181B] focus:border-[#0F766E] focus:outline-none"
            />
          </div>

          <div className="flex items-center justify-between rounded-[14px] border border-[#EFECE6] bg-[#FAF8F5] px-3.5 py-2.5">
            <div>
              <p className="text-xs font-extrabold text-[#18181B]">Rule Status</p>
              <p className="text-[11px] text-[#78716C]">
                {isActive
                  ? 'Enforced immediately for all MOs'
                  : 'Paused — saved for future activation'}
              </p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={isActive}
              aria-label="Rule Active"
              onClick={() => setIsActive((v) => !v)}
              className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-xs font-extrabold cursor-pointer ${
                isActive ? 'bg-[#0F766E] text-white' : 'bg-[#D6D3D1] text-[#57534E]'
              }`}
            >
              {isActive ? 'Active' : 'Paused'}
            </button>
          </div>

          <div className="flex items-start gap-2 rounded-[12px] border border-[#FDE68A] bg-[#FFFBEB] px-3 py-2 text-[11px] font-semibold text-[#92400E]">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
            <span>
              MOs cannot add, edit, or delete matching requests on frozen dates. Owners/Admins can
              still override from the Request Panel.
            </span>
          </div>

          {formError ? (
            <div
              role="alert"
              className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs font-semibold text-[#B91C1C]"
            >
              {formError}
            </div>
          ) : null}
        </form>
      </Modal>
    </section>
  );
}
