import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Lock, X } from 'lucide-react';
import {
  formatFreezeDateRange,
  formatFreezeScopeLabel,
  getActiveFreezesForDate,
  getBlockingFreezeForShift,
  isDateFullyFrozen,
  type RequestFreezePeriod,
} from '../domain/freeze';
import { toIsoDate, type RequestRecord } from '../domain/quota';
import { getRequestPillClasses } from '../requestTone';
import { NewRequestForm, type RequestQuotaConfig } from './NewRequestForm';

function formatDisplayDate(date: Date) {
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatRequestTimestamp(value?: string): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface DateDetailPanelProps {
  date: Date;
  holidayName?: string;
  requests: RequestRecord[];
  freezePeriods?: RequestFreezePeriod[];
  selectedName: string;
  selectedStaffId: number;
  isOwner?: boolean;
  isWindowClosed?: boolean;
  quotaConfig?: RequestQuotaConfig;
  editingRequest?: RequestRecord | null;
  teamMembers?: Array<{
    id: number;
    roster_name: string;
    display_name: string;
    staff_code: string;
  }>;
  onClose: () => void;
  onEdit: (request: RequestRecord) => void;
  onDelete: (request: RequestRecord) => void;
  onSubmit: (payload: {
    id?: number | string;
    staffId: number;
    date: string;
    request: string;
    comment?: string;
  }) => Promise<void>;
  isSubmitting?: boolean;
  error?: string;
}

export function DateDetailPanel({
  date,
  holidayName,
  requests = [],
  freezePeriods = [],
  selectedName,
  selectedStaffId,
  isOwner = false,
  isWindowClosed = false,
  quotaConfig,
  editingRequest,
  teamMembers = [],
  onClose,
  onEdit,
  onDelete,
  onSubmit,
  isSubmitting = false,
  error = '',
}: DateDetailPanelProps) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const id = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(id);
  }, []);

  const handleClose = () => {
    setOpen(false);
    setTimeout(() => onClose?.(), 260);
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  });

  useEffect(() => {
    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, []);

  const dateKey = toIsoDate(date);
  const displayDate = formatDisplayDate(date);
  const isWeekend = date.getDay() === 0 || date.getDay() === 6;
  const activeDateFreezes = getActiveFreezesForDate(freezePeriods, dateKey);
  const isFullDateFrozen = isDateFullyFrozen(freezePeriods, dateKey);
  const editingFreeze = editingRequest
    ? getBlockingFreezeForShift(freezePeriods, dateKey, editingRequest.request)
    : null;

  const allDateRequests = requests.filter((r) => {
    const status = (r.status ?? '').toLowerCase();
    const isActive = status === 'active' || status === 'submitted' || status === 'approved';
    return isActive && toIsoDate(r.date) === dateKey;
  });

  const formInitialValues = editingRequest
    ? {
        id: editingRequest.id,
        date: editingRequest.date,
        request: editingRequest.request,
        comment: editingRequest.comment,
        name: editingRequest.name,
        staffId: editingRequest.staff_id ? Number(editingRequest.staff_id) : undefined,
      }
    : dateKey
      ? { date: dateKey }
      : null;

  return createPortal(
    <>
      <div
        className={`date-panel__backdrop${open ? ' date-panel__backdrop--open' : ''}`}
        onClick={handleClose}
        aria-hidden="true"
      />

      <div
        className={`date-panel${open ? ' date-panel--open' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={`Details for ${displayDate}`}
      >
        <div className="date-panel__handle" aria-hidden="true" />

        <div className="date-panel__header">
          <div className="min-w-0">
            <p className="date-panel__header-eyebrow">
              {editingRequest ? 'Editing Request' : 'Date Details'}
              {isWeekend ? ' · Weekend' : ''}
            </p>
            <h2 className="date-panel__header-title">{displayDate}</h2>
            {holidayName ? (
              <span className="mt-1 inline-flex items-center rounded-full border border-[#FECACA] bg-[#FFE4E6] px-2.5 py-0.5 text-[10px] font-extrabold text-[#BE123C]">
                Public Holiday: {holidayName}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="date-panel__close-btn"
            onClick={handleClose}
            aria-label="Close panel"
          >
            <X className="h-4 w-4 text-[#1C1917]" />
          </button>
        </div>

        <div className="date-panel__body">
          {activeDateFreezes.length > 0 ? (
            <div
              role="status"
              className="rounded-[16px] border border-[#FECACA] bg-[#FFF1F2] px-3.5 py-3 text-xs text-[#9F1239] space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-extrabold">
                  <Lock className="h-3.5 w-3.5 shrink-0" />
                  <span>
                    {isFullDateFrozen
                      ? 'Requests Frozen on This Date'
                      : 'Partial Request Freeze Active'}
                  </span>
                </span>
                {isOwner ? (
                  <span className="rounded-full border border-[#99F6E4] bg-[#F0FDFA] px-2 py-0.5 text-[10px] font-extrabold text-[#0F766E]">
                    Admin Override Active
                  </span>
                ) : null}
              </div>
              <ul className="space-y-1">
                {activeDateFreezes.map((rule) => (
                  <li key={rule.id} className="text-[11px] font-semibold leading-snug">
                    <span className="font-extrabold">{rule.label}</span> ·{' '}
                    <span>{formatFreezeScopeLabel(rule)}</span> ·{' '}
                    <span className="text-[#BE123C]">
                      {formatFreezeDateRange(rule.start_date, rule.end_date)}
                    </span>
                    {rule.reason ? (
                      <p className="mt-0.5 text-[11px] font-medium text-[#881337]">{rule.reason}</p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {allDateRequests.length > 0 ? (
            <div>
              <h3 className="date-panel__section-title">
                {allDateRequests.length} request
                {allDateRequests.length !== 1 ? 's' : ''} on this day
              </h3>
              <ul className="date-panel__request-list">
                {allDateRequests.map((r) => {
                  const isOwn = Boolean(
                    selectedStaffId && r.staff_id && String(r.staff_id) === String(selectedStaffId),
                  );
                  const requestFreeze = !isOwner
                    ? getBlockingFreezeForShift(freezePeriods, dateKey, r.request)
                    : null;
                  const canManage = isOwner || (isOwn && !isWindowClosed && !requestFreeze);
                  const createdLabel = formatRequestTimestamp(r.submitted_at || r.created_at);

                  return (
                    <li
                      key={r.id ?? `${r.name}-${r.date}-${r.request}`}
                      className={`date-panel__request-item ${
                        isOwn ? 'date-panel__request-item--own' : ''
                      }`}
                    >
                      <div className="date-panel__request-info flex-1">
                        <span
                          className={`date-panel__request-badge shrink-0 ${getRequestPillClasses(
                            r.request,
                          )}`}
                        >
                          {r.request}
                        </span>
                        <span className="date-panel__request-name">{r.name}</span>
                        {r.comment ? (
                          <span className="date-panel__request-comment">{r.comment}</span>
                        ) : null}
                        {createdLabel ? (
                          <span className="w-full text-[10px] font-medium text-[#78716C]">
                            Date created: {createdLabel}
                          </span>
                        ) : null}
                      </div>

                      {canManage ? (
                        <div className="date-panel__request-actions shrink-0">
                          <button
                            type="button"
                            className="date-panel__btn date-panel__btn--edit"
                            onClick={() => onEdit?.(r)}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="date-panel__btn date-panel__btn--delete"
                            onClick={() => onDelete?.(r)}
                          >
                            Delete
                          </button>
                        </div>
                      ) : isOwn && requestFreeze ? (
                        <span
                          title={`Frozen: ${requestFreeze.label}`}
                          className="shrink-0 rounded-full border border-[#FECACA] bg-[#FFE4E6] px-2 py-0.5 text-[10px] font-extrabold text-[#9F1239]"
                        >
                          🔒 Frozen
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {error ? <div className="date-panel__error">{error}</div> : null}

          {isWindowClosed ? (
            <div className="rounded-[16px] border border-[#FDE68A] bg-[#FFFBEB] px-3.5 py-3 text-xs font-semibold text-[#92400E]">
              Request submission window is currently closed. You can view existing requests, but
              adding, editing, or deleting requests is disabled until the next window opens.
            </div>
          ) : !isOwner && isFullDateFrozen ? (
            <div className="rounded-[16px] border border-[#FECACA] bg-[#FFF1F2] px-3.5 py-3 text-xs font-semibold text-[#9F1239]">
              This date is frozen for all MO requests. Adding, editing, or deleting requests is
              disabled.
            </div>
          ) : !isOwner && editingRequest && editingFreeze ? (
            <div className="rounded-[16px] border border-[#FECACA] bg-[#FFF1F2] px-3.5 py-3 text-xs font-semibold text-[#9F1239]">
              Your <span className="font-extrabold">{editingRequest.request}</span> request on{' '}
              {dateKey} is frozen ({editingFreeze.label}) and cannot be edited or deleted.
            </div>
          ) : (
            <div>
              <h3 className="date-panel__section-title">
                {editingRequest ? 'Update Request' : 'Add a Request'}
              </h3>
              <NewRequestForm
                selectedName={selectedName}
                selectedStaffId={selectedStaffId}
                isOwner={isOwner}
                quotaConfig={quotaConfig}
                initialValues={formInitialValues}
                requests={requests}
                freezePeriods={freezePeriods}
                teamMembers={teamMembers}
                onSubmit={onSubmit}
                isSubmitting={isSubmitting}
              />
            </div>
          )}
        </div>
      </div>
    </>,
    document.body,
  );
}
