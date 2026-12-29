import { useState, type ReactNode } from 'react';
import { Link, useInRouterContext, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CheckCircle2,
  ExternalLink,
  IdCard,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  Phone,
  RefreshCw,
  ShieldAlert,
  Unlock,
  User,
} from 'lucide-react';
import { useAuth } from '@/platform/auth';
import type { Json } from '@/platform/supabase/database.types';
import {
  useRuleVersionQuery,
  useUpdateRuleVersionMutation,
} from '@/features/rosters/data/rosterQueries';
import { ModuleBackBar, SkeletonProfileView, StatusBadge, useToast } from '@/shared/ui';
import {
  TELEGRAM_BOT_USERNAME,
  useCreateTelegramLinkMutation,
  useMyProfileQuery,
  useUnlinkTelegramMutation,
  useUpdateMyProfileMutation,
  type MyProfileData,
  type UpdateProfilePayload,
} from './useMyProfile';
import {
  combineRegistrationAndApc,
  computeProfileCompletion,
  formatMalaysiaPhone,
  formatMyIc,
  isValidMalaysiaPhone,
  isValidOnboardingStepId,
  parseIcBirthday,
  readCachedStaffNumber,
  splitRegistrationAndApc,
  writeCachedStaffNumber,
  type OnboardingStepId,
  type ProfileFieldKey,
} from './profileCompletion';

function SafeLink({
  to,
  className,
  children,
}: {
  to: string;
  className: string;
  children: ReactNode;
}) {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return (
      <Link to={to} className={className}>
        {children}
      </Link>
    );
  }
  return (
    <a href={`#${to}`} className={className}>
      {children}
    </a>
  );
}

function FieldLockControl({
  field,
  isOwner,
  isLocked,
  disabled,
  onToggle,
}: {
  field: ProfileFieldKey;
  isOwner: boolean;
  isLocked: boolean;
  disabled?: boolean;
  onToggle: (field: ProfileFieldKey) => void;
}) {
  if (isOwner) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={() => onToggle(field)}
        title={isLocked ? 'Unlock this field for staff' : 'Lock this field for staff'}
        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[9.5px] font-extrabold transition cursor-pointer disabled:opacity-50 ${
          isLocked
            ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
            : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:bg-[#EFECE6]'
        }`}
      >
        {isLocked ? <Lock className="h-2.5 w-2.5" /> : <Unlock className="h-2.5 w-2.5" />}
        {isLocked ? 'Locked' : 'Unlocked'}
      </button>
    );
  }
  if (isLocked) {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[9.5px] font-bold text-amber-800">
        <Lock className="h-2.5 w-2.5" />
        Locked by admin
      </span>
    );
  }
  return null;
}

function TelegramNotificationsCard({
  profile,
  isRefreshingProfile,
  onRefetchProfile,
  pendingTelegramUrl,
  setPendingTelegramUrl,
  embedded = false,
}: {
  profile: MyProfileData;
  isRefreshingProfile: boolean;
  onRefetchProfile: () => Promise<unknown>;
  pendingTelegramUrl: string | null;
  setPendingTelegramUrl: (url: string | null) => void;
  embedded?: boolean;
}) {
  const updateProfileMutation = useUpdateMyProfileMutation();
  const createTelegramLinkMutation = useCreateTelegramLinkMutation();
  const unlinkTelegramMutation = useUnlinkTelegramMutation();
  const showToast = useToast();

  const telegramLinked = Boolean(profile.telegram_chat_id);
  const telegramAlertsEnabled = profile.telegram_alerts_enabled ?? true;

  return (
    <div
      className={
        embedded
          ? 'space-y-3.5'
          : 'rounded-[22px] border border-[#E7E5E4] bg-white p-4 sm:p-5 space-y-3.5 shadow-[0_2px_10px_rgba(28,25,23,0.03)]'
      }
    >
      <div className="flex items-center justify-between border-b border-[#EFECE6] pb-3">
        <div className="flex items-center gap-2">
          <Bell className="h-4 w-4 text-[#0F766E]" />
          <h3 className="text-[14px] font-extrabold text-[#18181B]">
            Notifications &amp; Telegram
          </h3>
        </div>
        <span
          className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${
            telegramLinked
              ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
              : 'border-[#E7E5E4] bg-[#F5F5F4] text-[#78716C]'
          }`}
        >
          {telegramLinked ? '✓ Linked' : 'Not Linked'}
        </span>
      </div>

      <div className="space-y-2.5 text-xs">
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#EFECE6] bg-[#FAF8F5] px-3 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <MessageSquare className="h-4 w-4 text-[#0F766E] shrink-0" />
            <div className="min-w-0">
              <div className="font-extrabold text-[#18181B]">Telegram Duty Alerts</div>
              <div className="text-[10.5px] font-semibold text-[#78716C]">
                {telegramLinked
                  ? profile.telegram_username
                    ? `Linked as ${profile.telegram_username}`
                    : 'Roster publications & amendment pings'
                  : `Link @${TELEGRAM_BOT_USERNAME} for duty alerts`}
              </div>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={telegramAlertsEnabled}
            aria-label="Toggle Telegram Duty Alerts"
            disabled={updateProfileMutation.isPending}
            onClick={() => {
              void updateProfileMutation
                .mutateAsync({ telegram_alerts_enabled: !telegramAlertsEnabled })
                .then(() => {
                  showToast(
                    !telegramAlertsEnabled ? 'Telegram alerts enabled' : 'Telegram alerts paused',
                  );
                })
                .catch((err) => {
                  showToast(
                    err instanceof Error ? err.message : 'Failed to update alert preference',
                  );
                });
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer disabled:opacity-60 ${
              telegramAlertsEnabled ? 'bg-[#0F766E]' : 'bg-[#D6D3D1]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow-xs transition-transform ${
                telegramAlertsEnabled ? 'translate-x-[22px]' : 'translate-x-0.5'
              }`}
            />
          </button>
        </div>

        {telegramLinked ? (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-[#A7F3D0] bg-[#ECFDF5]/60 px-3 py-2">
            <span className="text-[11px] font-semibold text-[#065F46]">
              Connected to @{TELEGRAM_BOT_USERNAME}
            </span>
            <button
              type="button"
              disabled={unlinkTelegramMutation.isPending}
              onClick={() => {
                void unlinkTelegramMutation
                  .mutateAsync()
                  .then(() => {
                    setPendingTelegramUrl(null);
                    showToast('Telegram unlinked');
                  })
                  .catch((err) => {
                    showToast(err instanceof Error ? err.message : 'Failed to unlink');
                  });
              }}
              className="rounded-full border border-rose-200 bg-white px-2.5 py-1 text-[10px] font-extrabold text-rose-700 hover:bg-rose-50 cursor-pointer disabled:opacity-50"
            >
              {unlinkTelegramMutation.isPending ? 'Unlinking...' : 'Unlink'}
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={createTelegramLinkMutation.isPending}
                onClick={() => {
                  void createTelegramLinkMutation
                    .mutateAsync()
                    .then(({ url }) => {
                      setPendingTelegramUrl(url);
                      window.open(url, '_blank', 'noopener,noreferrer');
                    })
                    .catch((err) => {
                      showToast(
                        err instanceof Error ? err.message : 'Failed to generate Telegram link',
                      );
                    });
                }}
                className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F766E] px-3 py-2 text-[11.5px] font-extrabold text-white shadow-xs hover:bg-[#0D655E] transition cursor-pointer disabled:opacity-60"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>
                  {createTelegramLinkMutation.isPending
                    ? 'Generating Link...'
                    : `Link Telegram (@${TELEGRAM_BOT_USERNAME})`}
                </span>
              </button>
              <button
                type="button"
                disabled={isRefreshingProfile}
                onClick={() => void onRefetchProfile()}
                title="Refresh Telegram link status"
                aria-label="Refresh Telegram link status"
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E] hover:bg-[#EFECE6] cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingProfile ? 'animate-spin' : ''}`} />
              </button>
            </div>
            {pendingTelegramUrl ? (
              <div className="rounded-xl border border-[#E7E5E4] bg-[#FAF8F5] px-3 py-2 text-[10.5px] text-[#57534E] space-y-1">
                <p className="font-semibold">
                  Tap <strong>Start</strong> in Telegram, then tap Refresh above.
                </p>
                <a
                  href={pendingTelegramUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-extrabold text-[#0F766E] hover:underline"
                >
                  Open @{TELEGRAM_BOT_USERNAME} directly →
                </a>
              </div>
            ) : null}
          </div>
        )}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-[#78716C]">Status</div>
            <div className="mt-0.5 font-extrabold text-[#18181B]">
              {profile.directory.employment_status.toUpperCase()}
            </div>
          </div>
          <div className="rounded-xl border border-[#EFECE6] bg-[#FAF8F5] px-3 py-2">
            <div className="text-[10px] font-bold uppercase text-[#78716C]">Verification</div>
            <div className="mt-0.5 font-extrabold text-[#0F766E]">
              {profile.verification_status.toUpperCase()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function AccountSessionCard({ onSignOut }: { onSignOut?: () => Promise<void> }) {
  return (
    <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-4 sm:p-5 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-[13.5px] font-extrabold text-[#18181B]">Account Session</p>
          <p className="text-[11px] font-medium text-[#78716C]">Signed in via Supabase Auth</p>
        </div>
        <button
          type="button"
          onClick={() => void onSignOut?.()}
          className="inline-flex items-center gap-1.5 rounded-full border border-rose-200 bg-rose-50 px-3.5 py-1.5 text-xs font-extrabold text-rose-700 transition hover:bg-rose-100 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );
}

function ProfileWorkspace({
  profile,
  initialDisplayName,
  isOwner,
  lockedFields,
  isSavingLocks,
  onToggleLock,
  requestedStep,
  isRefreshingProfile,
  onRefetchProfile,
  onSignOut,
}: {
  profile: MyProfileData;
  initialDisplayName: string;
  isOwner: boolean;
  lockedFields: Set<ProfileFieldKey>;
  isSavingLocks: boolean;
  onToggleLock: (field: ProfileFieldKey) => void;
  requestedStep: string | null;
  isRefreshingProfile: boolean;
  onRefetchProfile: () => Promise<unknown>;
  onSignOut?: () => Promise<void>;
}) {
  const updateMutation = useUpdateMyProfileMutation();
  const showToast = useToast();
  const parsedCreds = splitRegistrationAndApc(profile.registration_number);

  const [fullName, setFullName] = useState(profile.full_name || '');
  const [displayName, setDisplayName] = useState(
    initialDisplayName || profile.directory.roster_name,
  );
  const [staffNumber, setStaffNumber] = useState(
    () => profile.staff_number || readCachedStaffNumber(profile.staff_id),
  );
  const [icNumber, setIcNumber] = useState(profile.ic_number || '');
  const [phone, setPhone] = useState(() => formatMalaysiaPhone(profile.phone || ''));
  const [registrationNumber, setRegistrationNumber] = useState(parsedCreds.mmc);
  const [apcNumber, setApcNumber] = useState(parsedCreds.apc);
  const [pendingTelegramUrl, setPendingTelegramUrl] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const completion = computeProfileCompletion(profile, readCachedStaffNumber(profile.staff_id));
  const validRequestedStep =
    isValidOnboardingStepId(requestedStep) && completion.steps.some((s) => s.id === requestedStep)
      ? requestedStep
      : null;

  const [viewMode, setViewMode] = useState<'guided' | 'all'>(() => {
    if (validRequestedStep) return 'guided';
    return completion.isComplete ? 'all' : 'guided';
  });

  const [activeStepId, setActiveStepId] = useState<OnboardingStepId>(
    () => validRequestedStep ?? completion.nextStepId,
  );
  const [syncedRequestedStep, setSyncedRequestedStep] = useState(validRequestedStep);
  if (validRequestedStep !== syncedRequestedStep) {
    setSyncedRequestedStep(validRequestedStep);
    if (validRequestedStep) {
      setViewMode('guided');
      setActiveStepId(validRequestedStep);
      setSuccessMessage(null);
      setErrorMessage(null);
    }
  }

  const activeStepIndex = Math.max(
    0,
    completion.steps.findIndex((s) => s.id === activeStepId),
  );
  const activeStep = completion.steps[activeStepIndex] ?? completion.steps[0];
  if (!activeStep) {
    return null;
  }
  const currentStep = activeStep;
  const nextStep = completion.steps[activeStepIndex + 1] ?? null;
  const prevStep = activeStepIndex > 0 ? (completion.steps[activeStepIndex - 1] ?? null) : null;

  const isFieldDisabled = (field: ProfileFieldKey) => !isOwner && lockedFields.has(field);

  function selectStep(stepId: OnboardingStepId) {
    setActiveStepId(stepId);
    setSuccessMessage(null);
    setErrorMessage(null);
  }

  function renderIdentityFields(compact: boolean) {
    return (
      <>
        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="profile-fullname"
              className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#57534E]"
            >
              Full Registered Name <span className="text-rose-500">*</span>
            </label>
            <FieldLockControl
              field="full_name"
              isOwner={isOwner}
              isLocked={lockedFields.has('full_name')}
              disabled={isSavingLocks}
              onToggle={onToggleLock}
            />
          </div>
          {!compact && (
            <p className="text-[10.5px] italic text-[#78716C] mb-1.5">
              For use in official roster and GHKA memo
            </p>
          )}
          <div className="relative">
            <User className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
            <input
              id="profile-fullname"
              type="text"
              required
              disabled={isFieldDisabled('full_name')}
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-white py-2.5 pl-10 pr-3.5 text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none disabled:bg-[#FAF8F5] disabled:text-[#78716C]"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between gap-1.5 mb-1">
              <label
                htmlFor="profile-displayname"
                className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#57534E]"
              >
                Display Name
              </label>
              <FieldLockControl
                field="display_name"
                isOwner={isOwner}
                isLocked={lockedFields.has('display_name')}
                disabled={isSavingLocks}
                onToggle={onToggleLock}
              />
            </div>
            <input
              id="profile-displayname"
              type="text"
              disabled={isFieldDisabled('display_name')}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-white py-2.5 px-3 text-xs sm:text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none disabled:bg-[#FAF8F5] disabled:text-[#78716C]"
            />
          </div>
          <div>
            <label
              htmlFor="profile-rostername"
              className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#57534E] mb-1"
            >
              Roster Name
            </label>
            <input
              id="profile-rostername"
              type="text"
              value={profile.directory.roster_name}
              disabled
              className="w-full rounded-[12px] border-[1.5px] border-[#EFECE6] bg-[#FAF8F5] py-2.5 px-3 text-xs sm:text-sm font-bold text-[#78716C]"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="profile-staffnumber"
              className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#57534E]"
            >
              Staff Number
            </label>
            <FieldLockControl
              field="staff_number"
              isOwner={isOwner}
              isLocked={lockedFields.has('staff_number')}
              disabled={isSavingLocks}
              onToggle={onToggleLock}
            />
          </div>
          <div className="relative">
            <IdCard className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
            <input
              id="profile-staffnumber"
              type="text"
              disabled={isFieldDisabled('staff_number')}
              value={staffNumber}
              onChange={(e) => setStaffNumber(e.target.value)}
              placeholder="e.g. A05412 (Hospital Staff ID)"
              className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-white py-2.5 pl-9 pr-3 text-xs sm:text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none disabled:bg-[#FAF8F5] disabled:text-[#78716C]"
            />
          </div>
        </div>
      </>
    );
  }

  function renderCredentialsFields() {
    return (
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-[0.04em] text-[#78716C]">
            Professional Registration
          </span>
          <FieldLockControl
            field="registration_number"
            isOwner={isOwner}
            isLocked={lockedFields.has('registration_number')}
            disabled={isSavingLocks}
            onToggle={onToggleLock}
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="profile-mmc"
              className="block text-[10.5px] font-bold uppercase tracking-[0.04em] text-[#57534E] mb-1"
            >
              Malaysian Medical Council (MMC) Registration Number
            </label>
            <div className="relative">
              <IdCard className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
              <input
                id="profile-mmc"
                type="text"
                disabled={isFieldDisabled('registration_number')}
                value={registrationNumber}
                onChange={(e) => setRegistrationNumber(e.target.value)}
                placeholder="MMC 12345"
                className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-white py-2.5 pl-9 pr-2.5 text-xs sm:text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none disabled:bg-[#FAF8F5] disabled:text-[#78716C]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="profile-apc"
              className="block text-[10.5px] font-bold uppercase tracking-[0.04em] text-[#57534E] mb-1"
            >
              Annual Practicing Certificate (APC) Number
            </label>
            <div className="relative">
              <IdCard className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
              <input
                id="profile-apc"
                type="text"
                disabled={isFieldDisabled('registration_number')}
                value={apcNumber}
                onChange={(e) => setApcNumber(e.target.value)}
                placeholder="APC 2027-44102"
                className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-white py-2.5 pl-9 pr-2.5 text-xs sm:text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none disabled:bg-[#FAF8F5] disabled:text-[#78716C]"
              />
            </div>
          </div>
        </div>
      </div>
    );
  }

  function renderContactFields() {
    return (
      <>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="flex items-center justify-between gap-1.5 mb-1">
              <label
                htmlFor="profile-ic"
                className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#57534E]"
              >
                I.C. Number
              </label>
              <FieldLockControl
                field="ic_number"
                isOwner={isOwner}
                isLocked={lockedFields.has('ic_number')}
                disabled={isSavingLocks}
                onToggle={onToggleLock}
              />
            </div>
            <input
              id="profile-ic"
              type="tel"
              inputMode="numeric"
              disabled={isFieldDisabled('ic_number')}
              value={icNumber}
              onChange={(e) => setIcNumber(formatMyIc(e.target.value))}
              placeholder="940512-10-5421"
              className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-white py-2.5 px-3 text-xs sm:text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none disabled:bg-[#FAF8F5] disabled:text-[#78716C]"
            />
          </div>
          <div>
            <label
              htmlFor="profile-dob"
              className="block text-[10.5px] font-bold uppercase tracking-[0.06em] text-[#57534E] mb-1"
            >
              Birthday (Auto)
            </label>
            <input
              id="profile-dob"
              type="text"
              value={parseIcBirthday(icNumber)}
              disabled
              className="w-full rounded-[12px] border-[1.5px] border-[#EFECE6] bg-[#FAF8F5] py-2.5 px-3 text-xs sm:text-sm font-extrabold text-[#0F766E]"
            />
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label
              htmlFor="profile-phone"
              className="block text-[11px] font-bold uppercase tracking-[0.06em] text-[#57534E]"
            >
              Contact Phone Number
            </label>
            <FieldLockControl
              field="phone"
              isOwner={isOwner}
              isLocked={lockedFields.has('phone')}
              disabled={isSavingLocks}
              onToggle={onToggleLock}
            />
          </div>
          <p className="text-[10.5px] text-[#78716C] mb-1.5">
            Used for urgent operational contact (012-345 6789 or 011-1234 5678).
          </p>
          <div className="relative">
            <Phone className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
            <input
              id="profile-phone"
              type="tel"
              inputMode="numeric"
              disabled={isFieldDisabled('phone')}
              value={phone}
              onChange={(e) => setPhone(formatMalaysiaPhone(e.target.value))}
              onBlur={() => setPhone((prev) => formatMalaysiaPhone(prev))}
              placeholder="012-345 6789"
              className="w-full rounded-[12px] border-[1.5px] border-[#E7E5E4] bg-white py-2.5 pl-10 pr-3.5 text-sm font-semibold text-[#18181B] focus:border-[#0F766E] focus:outline-none disabled:bg-[#FAF8F5] disabled:text-[#78716C]"
            />
          </div>
        </div>
      </>
    );
  }

  async function handleSaveAllProfile(e: React.FormEvent) {
    e.preventDefault();
    setSuccessMessage(null);
    setErrorMessage(null);

    if (!isFieldDisabled('full_name') && !fullName.trim()) {
      setErrorMessage('Full name is required.');
      return;
    }

    const formattedPhone = formatMalaysiaPhone(phone);
    if (
      !isFieldDisabled('phone') &&
      formattedPhone.trim() &&
      !isValidMalaysiaPhone(formattedPhone)
    ) {
      setErrorMessage(
        'Please enter a valid 10- or 11-digit phone number (e.g. 012-345 6789 or 011-1234 5678), or leave it blank.',
      );
      return;
    }

    const combinedRegistration = combineRegistrationAndApc(
      registrationNumber,
      apcNumber,
      parsedCreds.hasTelegramTag,
    );

    const payload: UpdateProfilePayload = {};
    if (!isFieldDisabled('full_name')) {
      payload.full_name = fullName;
    }
    if (!isFieldDisabled('display_name') && displayName.trim() !== initialDisplayName.trim()) {
      payload.display_name = displayName.trim();
    }
    if (!isFieldDisabled('phone')) {
      payload.phone = formattedPhone;
    }
    if (!isFieldDisabled('registration_number')) {
      payload.registration_number = combinedRegistration;
    }
    if (!isFieldDisabled('staff_number')) {
      payload.staff_number = staffNumber;
    }
    if (!isFieldDisabled('ic_number')) {
      payload.ic_number = icNumber;
    }

    try {
      writeCachedStaffNumber(profile.staff_id, staffNumber);
      await updateMutation.mutateAsync(payload);
      setPhone(formattedPhone);
      setSuccessMessage('Your profile contact details have been updated.');
      showToast('Profile details saved ✓');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to update profile.');
    }
  }

  async function handleSaveStepAndContinue(e: React.FormEvent) {
    e.preventDefault();
    setSuccessMessage(null);
    setErrorMessage(null);

    const payload: UpdateProfilePayload = {};

    if (currentStep.id === 'identity') {
      if (!isFieldDisabled('full_name') && !fullName.trim()) {
        setErrorMessage('Full name is required.');
        return;
      }
      if (!isFieldDisabled('full_name')) {
        payload.full_name = fullName;
      }
      if (!isFieldDisabled('display_name') && displayName.trim() !== initialDisplayName.trim()) {
        payload.display_name = displayName.trim();
      }
      if (!isFieldDisabled('staff_number')) {
        payload.staff_number = staffNumber;
      }
    } else if (currentStep.id === 'contact') {
      const formattedPhone = formatMalaysiaPhone(phone);
      if (
        !isFieldDisabled('phone') &&
        formattedPhone.trim() &&
        !isValidMalaysiaPhone(formattedPhone)
      ) {
        setErrorMessage(
          'Please enter a valid 10- or 11-digit phone number (e.g. 012-345 6789 or 011-1234 5678), or leave it blank for now.',
        );
        return;
      }
      if (!isFieldDisabled('ic_number')) {
        payload.ic_number = icNumber;
      }
      if (!isFieldDisabled('phone')) {
        payload.phone = formattedPhone;
      }
    } else if (currentStep.id === 'credentials') {
      if (!isFieldDisabled('registration_number')) {
        payload.registration_number = combineRegistrationAndApc(
          registrationNumber,
          apcNumber,
          parsedCreds.hasTelegramTag,
        );
      }
    }

    try {
      if (currentStep.id === 'identity') {
        writeCachedStaffNumber(profile.staff_id, staffNumber);
      }
      if (Object.keys(payload).length > 0) {
        await updateMutation.mutateAsync(payload);
        if (currentStep.id === 'contact') {
          setPhone(formatMalaysiaPhone(phone));
        }
        showToast('Step saved ✓');
      }
      if (nextStep) {
        setActiveStepId(nextStep.id);
      } else {
        setSuccessMessage('Progress saved.');
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Failed to save step.');
    }
  }

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* 2. Profile Setup Progress & Mode Switcher */}
      <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-4 sm:p-5 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.06em] text-[#0F766E]">
                Profile Setup Progress
              </span>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-extrabold tabular-nums ${
                  completion.isComplete
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                    : 'border-[#FDE68A] bg-[#FFFBEB] text-[#92400E]'
                }`}
              >
                {completion.completedCount} of {completion.totalCount} completed ·{' '}
                {completion.percent}%
              </span>
            </div>
            <p className="mt-1 text-xs font-medium text-[#57534E]">
              {completion.isComplete
                ? 'All operational details & alerts are up to date.'
                : 'Progress saves after each step — you can finish the rest anytime.'}
            </p>
          </div>

          <div
            role="group"
            aria-label="Profile view mode"
            className="inline-flex rounded-full bg-[#F4EFE6] p-1 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setViewMode('guided');
                setSuccessMessage(null);
                setErrorMessage(null);
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                viewMode === 'guided'
                  ? 'bg-[#18181B] text-white shadow-xs'
                  : 'text-[#57534E] hover:text-[#18181B]'
              }`}
            >
              Guided Setup
            </button>
            <button
              type="button"
              onClick={() => {
                setViewMode('all');
                setSuccessMessage(null);
                setErrorMessage(null);
              }}
              className={`rounded-full px-3.5 py-1.5 text-xs font-extrabold transition cursor-pointer ${
                viewMode === 'all'
                  ? 'bg-[#18181B] text-white shadow-xs'
                  : 'text-[#57534E] hover:text-[#18181B]'
              }`}
            >
              All Fields
            </button>
          </div>
        </div>

        <div
          role="progressbar"
          aria-valuenow={completion.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Profile setup completion"
          className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#EFECE6]"
        >
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              completion.isComplete ? 'bg-[#047857]' : 'bg-[#0F766E]'
            }`}
            style={{ width: `${completion.percent}%` }}
          />
        </div>
      </div>

      {viewMode === 'guided' ? (
        <div className="space-y-4">
          {/* Interactive Non-Linear Stepper */}
          <nav
            aria-label="Profile onboarding steps"
            className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          >
            {completion.steps.map((step) => {
              const isCurrent = step.id === activeStep.id;
              return (
                <button
                  key={step.id}
                  type="button"
                  onClick={() => selectStep(step.id)}
                  aria-current={isCurrent ? 'step' : undefined}
                  className={`flex items-center gap-2.5 rounded-[18px] border px-3 py-2.5 text-left transition cursor-pointer ${
                    isCurrent
                      ? 'border-[#18181B] bg-[#18181B] text-white shadow-sm'
                      : step.isComplete
                        ? 'border-[#A7F3D0] bg-[#ECFDF5]/60 text-[#065F46] hover:bg-[#ECFDF5]'
                        : 'border-[#E7E5E4] bg-white text-[#18181B] hover:border-stone-400'
                  }`}
                >
                  <span
                    className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-[11px] font-extrabold ${
                      isCurrent
                        ? 'bg-[#0F766E] text-white'
                        : step.isComplete
                          ? 'bg-[#047857] text-white'
                          : 'bg-[#F4EFE6] text-[#57534E]'
                    }`}
                  >
                    {step.isComplete ? (
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      step.stepNumber
                    )}
                  </span>
                  <div className="min-w-0">
                    <div className="text-[11px] font-extrabold truncate">{step.shortTitle}</div>
                    <div
                      className={`text-[9.5px] font-semibold ${
                        isCurrent
                          ? 'text-stone-300'
                          : step.isComplete
                            ? 'text-[#047857]'
                            : 'text-[#78716C]'
                      }`}
                    >
                      {step.isComplete
                        ? 'Done'
                        : `${step.completedCount}/${step.totalCount} filled`}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>

          {/* Active Step Card */}
          <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-4 sm:p-6 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
            <div className="flex flex-wrap items-start justify-between gap-2 pb-3.5 border-b border-[#EFECE6]">
              <div>
                <p className="text-[10.5px] font-extrabold uppercase tracking-[0.06em] text-[#0F766E]">
                  Step {activeStep.stepNumber} of {completion.steps.length}
                </p>
                <h2 className="mt-0.5 text-[16px] font-extrabold text-[#18181B]">
                  {activeStep.title}
                </h2>
                <p className="mt-0.5 text-xs font-medium text-[#78716C]">{activeStep.subtitle}</p>
              </div>
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-extrabold ${
                  activeStep.isComplete
                    ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#065F46]'
                    : 'border-[#E7E5E4] bg-[#FAF8F5] text-[#57534E]'
                }`}
              >
                {activeStep.isComplete
                  ? '✓ Completed'
                  : `${activeStep.completedCount}/${activeStep.totalCount} done`}
              </span>
            </div>

            {successMessage && (
              <div
                role="status"
                className="mt-4 flex items-center gap-2 rounded-[16px] border border-emerald-200 bg-emerald-50 p-3.5 text-sm font-semibold text-emerald-800"
              >
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{successMessage}</span>
              </div>
            )}

            {errorMessage && (
              <div
                role="alert"
                className="mt-4 flex items-center gap-2 rounded-[16px] border border-rose-200 bg-rose-50 p-3.5 text-sm font-semibold text-rose-700"
              >
                <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
            )}

            {activeStep.id === 'telegram' ? (
              <div className="mt-4 space-y-4">
                <TelegramNotificationsCard
                  profile={profile}
                  isRefreshingProfile={isRefreshingProfile}
                  onRefetchProfile={onRefetchProfile}
                  pendingTelegramUrl={pendingTelegramUrl}
                  setPendingTelegramUrl={setPendingTelegramUrl}
                  embedded
                />

                <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-[#EFECE6]">
                  <div>
                    {prevStep && (
                      <button
                        type="button"
                        onClick={() => selectStep(prevStep.id)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-4 py-2 text-xs font-extrabold text-[#57534E] hover:bg-[#FAF8F5] cursor-pointer"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Back</span>
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {!completion.isComplete && completion.nextStepId !== 'telegram' ? (
                      <>
                        <SafeLink
                          to="/"
                          className="rounded-full border border-[#E7E5E4] bg-white px-4 py-2 text-xs font-bold text-[#57534E] hover:bg-[#FAF8F5]"
                        >
                          Finish Later
                        </SafeLink>
                        <button
                          type="button"
                          onClick={() => selectStep(completion.nextStepId)}
                          className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#0D655E] cursor-pointer"
                        >
                          <span>Go to Missing Step</span>
                          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </>
                    ) : (
                      <SafeLink
                        to="/"
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-xs hover:bg-[#0D655E]"
                      >
                        <span>
                          {completion.isComplete ? 'All Done · Back to Home' : 'Finish Later'}
                        </span>
                      </SafeLink>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSaveStepAndContinue} className="mt-4 space-y-4">
                {activeStep.id === 'identity' && renderIdentityFields(true)}
                {activeStep.id === 'contact' && renderContactFields()}
                {activeStep.id === 'credentials' && renderCredentialsFields()}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-[#EFECE6]">
                  <div>
                    {prevStep && (
                      <button
                        type="button"
                        onClick={() => selectStep(prevStep.id)}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#E7E5E4] bg-white px-4 py-2 text-xs font-extrabold text-[#57534E] hover:bg-[#FAF8F5] cursor-pointer"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Back</span>
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {nextStep && (
                      <button
                        type="button"
                        onClick={() => selectStep(nextStep.id)}
                        className="rounded-full border border-[#E7E5E4] bg-white px-4 py-2 text-xs font-bold text-[#57534E] hover:bg-[#FAF8F5] cursor-pointer"
                      >
                        Skip for now
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={updateMutation.isPending}
                      className="inline-flex items-center gap-1.5 rounded-full bg-[#0F766E] px-5 py-2 text-xs font-extrabold text-white shadow-[0_2px_10px_rgba(15,118,110,0.22)] transition hover:bg-[#0D655E] disabled:opacity-60 cursor-pointer"
                    >
                      <span>
                        {updateMutation.isPending
                          ? 'Saving...'
                          : nextStep
                            ? 'Save & Continue'
                            : 'Save Changes'}
                      </span>
                      {nextStep && <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />}
                    </button>
                  </div>
                </div>
              </form>
            )}
          </div>

          <AccountSessionCard onSignOut={onSignOut} />
        </div>
      ) : (
        /* All Fields View: 2-Column Desktop / Stacked Mobile */
        <div className="grid grid-cols-1 gap-4 lg:gap-5 lg:grid-cols-12 items-start">
          <div className="order-2 lg:order-1 space-y-4 lg:col-span-4">
            <TelegramNotificationsCard
              profile={profile}
              isRefreshingProfile={isRefreshingProfile}
              onRefetchProfile={onRefetchProfile}
              pendingTelegramUrl={pendingTelegramUrl}
              setPendingTelegramUrl={setPendingTelegramUrl}
            />
            <AccountSessionCard onSignOut={onSignOut} />
          </div>

          <div className="order-1 lg:order-2 lg:col-span-8">
            <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-4 sm:p-6 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
              <div className="pb-3.5 border-b border-[#EFECE6]">
                <h2 className="text-[15px] font-extrabold text-[#18181B]">Personal Information</h2>
                <p className="mt-1 text-xs italic text-[#78716C]">
                  For use in official roster and GHKA memo.
                </p>
              </div>

              {successMessage && (
                <div
                  role="status"
                  className="mt-4 flex items-center gap-2 rounded-[16px] border border-emerald-200 bg-emerald-50 p-3.5 text-sm font-semibold text-emerald-800"
                >
                  <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>{successMessage}</span>
                </div>
              )}

              {errorMessage && (
                <div
                  role="alert"
                  className="mt-4 flex items-center gap-2 rounded-[16px] border border-rose-200 bg-rose-50 p-3.5 text-sm font-semibold text-rose-700"
                >
                  <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span>{errorMessage}</span>
                </div>
              )}

              <form onSubmit={handleSaveAllProfile} className="mt-4 space-y-3.5">
                {renderIdentityFields(false)}
                {renderCredentialsFields()}
                {renderContactFields()}

                <div className="flex items-center justify-end gap-3 pt-4 border-t border-[#EFECE6]">
                  <button
                    type="submit"
                    disabled={updateMutation.isPending}
                    className="w-full sm:w-auto rounded-full bg-[#0F766E] px-5 py-2.5 text-[13px] font-extrabold text-white shadow-[0_2px_10px_rgba(15,118,110,0.22)] transition hover:bg-[#0D655E] disabled:opacity-60 cursor-pointer"
                  >
                    {updateMutation.isPending ? 'Saving Changes...' : 'Save Profile Details'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MyProfileRouteWithRouter() {
  const [searchParams] = useSearchParams();
  return <MyProfileRouteInner requestedStep={searchParams.get('step')} />;
}

function MyProfileRouteInner({ requestedStep }: { requestedStep: string | null }) {
  const { user, signOut } = useAuth();
  const {
    data: profile,
    isLoading,
    error,
    refetch: refetchProfile,
    isFetching: isRefreshingProfile,
  } = useMyProfileQuery();
  const { data: ruleVersion } = useRuleVersionQuery();
  const updateRuleVersion = useUpdateRuleVersionMutation();
  const showToast = useToast();

  const rawRuleConfig = (ruleVersion?.config as Record<string, unknown>) ?? {};
  const lockedFields = new Set<ProfileFieldKey>(
    Array.isArray(rawRuleConfig.profile_locked_fields)
      ? (rawRuleConfig.profile_locked_fields as ProfileFieldKey[])
      : [],
  );

  async function handleToggleFieldLock(field: ProfileFieldKey) {
    if (!ruleVersion) return;
    const nextSet = new Set(lockedFields);
    if (nextSet.has(field)) {
      nextSet.delete(field);
    } else {
      nextSet.add(field);
    }
    try {
      await updateRuleVersion.mutateAsync({
        id: ruleVersion.id,
        effectiveFrom: ruleVersion.effective_from,
        effectiveTo: ruleVersion.effective_to,
        config: {
          ...rawRuleConfig,
          profile_locked_fields: Array.from(nextSet),
        } as Json,
        changeSummary: `Profile field '${field}' ${nextSet.has(field) ? 'locked' : 'unlocked'} for staff`,
      });
      showToast(nextSet.has(field) ? `Locked ${field}` : `Unlocked ${field}`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update field lock');
    }
  }

  if (isLoading) {
    return (
      <div className="space-y-4">
        <ModuleBackBar title="My Profile" />
        <div>
          <p className="hidden lg:block text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F766E]">
            Staff Identity
          </p>
          <h1 className="sr-only lg:not-sr-only text-[26px] font-extrabold tracking-tight text-[#18181B]">
            My Profile
          </h1>
          <p className="hidden lg:block mt-0.5 text-[13px] font-medium text-[#78716C]">
            Loading personal staff records...
          </p>
        </div>
        <SkeletonProfileView />
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="space-y-4">
        <ModuleBackBar title="My Profile" />
        <div>
          <p className="hidden lg:block text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F766E]">
            Staff Identity
          </p>
          <h1 className="sr-only lg:not-sr-only text-[26px] font-extrabold tracking-tight text-[#18181B]">
            My Profile
          </h1>
        </div>
        <div
          className="rounded-[22px] border border-[#E7E5E4] bg-white p-8 text-center"
          role="alert"
        >
          <p className="text-sm font-semibold text-rose-600">
            {error ? error.message : 'No linked staff directory record found for your account.'}
          </p>
          <p className="mt-2 text-xs text-[#78716C]">
            Please contact the Roster Administrator to link your Google email to an operational
            staff code.
          </p>
        </div>
      </div>
    );
  }

  const isVerified = profile.verification_status === 'verified';
  const rawName = (profile.full_name || profile.directory.roster_name).replace(/^Dr\.?\s+/i, '');
  const initials =
    rawName
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0])
      .join('')
      .toUpperCase() || profile.directory.roster_name.slice(0, 2).toUpperCase();
  const isOwner = user?.role === 'owner';

  return (
    <div className="space-y-4 sm:space-y-5">
      <ModuleBackBar title="My Profile" />

      {/* Desktop Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="hidden lg:block text-[11px] font-bold uppercase tracking-[0.08em] text-[#0F766E]">
            Staff Identity
          </p>
          <h1 className="sr-only lg:not-sr-only text-[26px] font-extrabold tracking-tight text-[#18181B]">
            My Profile
          </h1>
          <p className="hidden lg:block mt-0.5 text-[13px] font-medium text-[#78716C]">
            View your operational roster identity and maintain permitted personal contact details.
          </p>
        </div>
        <div className="hidden lg:block">
          <StatusBadge
            label={isVerified ? 'Credentials Verified' : 'Unverified Credentials'}
            tone={isVerified ? 'success' : 'warning'}
          />
        </div>
      </div>

      {/* 1. Identity Hero Card */}
      <div className="rounded-[22px] border border-[#E7E5E4] bg-white p-4 sm:p-5 shadow-[0_2px_10px_rgba(28,25,23,0.03)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-[16px] bg-[#0F766E] text-white text-base font-extrabold">
              {initials}
            </div>
            <div className="min-w-0">
              <h2 className="text-[15.5px] font-extrabold text-[#18181B] leading-tight truncate">
                {profile.full_name || profile.directory.roster_name}
              </h2>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs font-medium text-[#57534E] truncate">
                <Mail className="h-3 w-3 shrink-0 text-[#78716C]" />
                <span className="truncate">{user?.email ?? 'Unknown'}</span>
              </p>
              <p className="mt-0.5 text-[11px] font-extrabold text-[#0F766E]">
                <span>{profile.directory.staff_code}</span> &middot;{' '}
                <span>{profile.directory.staff_group}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {(() => {
              const group = (profile.directory.staff_group ?? '').toUpperCase();
              const code = (profile.directory.staff_code ?? '').toUpperCase();
              const isPtpo = group.includes('PTPO') || code.startsWith('PTPO');
              const isEp =
                group.startsWith('EP |') ||
                group.startsWith('EP') ||
                group.includes('PHYSICIAN') ||
                code.startsWith('EP-');
              const isAdminMo = group.includes('ADMIN-MO');
              const badgeLabel = isOwner
                ? 'Owner'
                : isPtpo
                  ? 'Admin (PTPO)'
                  : isEp
                    ? 'EP'
                    : isAdminMo
                      ? 'Admin MO'
                      : 'MO';
              const badgeTone =
                isOwner || isPtpo
                  ? 'border-[#FDE68A] bg-[#FEF3C7] text-[#92400E]'
                  : 'border-[#C7D8AF] bg-[#E5EED8] text-[#365314]';
              return (
                <span
                  className={`rounded-full border px-3 py-1 text-[11px] font-extrabold ${badgeTone}`}
                >
                  {badgeLabel}
                </span>
              );
            })()}
          </div>
        </div>
      </div>

      <ProfileWorkspace
        key={profile.staff_id}
        profile={profile}
        initialDisplayName={user?.displayName || profile.directory.roster_name}
        isOwner={isOwner}
        lockedFields={lockedFields}
        isSavingLocks={updateRuleVersion.isPending}
        onToggleLock={(f) => void handleToggleFieldLock(f)}
        requestedStep={requestedStep}
        isRefreshingProfile={isRefreshingProfile}
        onRefetchProfile={refetchProfile}
        onSignOut={signOut}
      />
    </div>
  );
}

export function MyProfileRoute() {
  const inRouter = useInRouterContext();
  if (inRouter) {
    return <MyProfileRouteWithRouter />;
  }
  return <MyProfileRouteInner requestedStep={null} />;
}
