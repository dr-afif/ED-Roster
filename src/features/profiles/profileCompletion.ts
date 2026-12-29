import type { MyProfileData } from './useMyProfile';

const DOB_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export type ProfileFieldKey =
  | 'full_name'
  | 'display_name'
  | 'staff_number'
  | 'registration_number'
  | 'ic_number'
  | 'phone';

export type OnboardingStepId = 'identity' | 'contact' | 'credentials' | 'telegram';

export type ProfileCompletionItemKey =
  | 'full_name'
  | 'staff_number'
  | 'ic_number'
  | 'phone'
  | 'mmc'
  | 'apc'
  | 'telegram';

export type ProfileCompletionItem = {
  key: ProfileCompletionItemKey;
  label: string;
  stepId: OnboardingStepId;
  completed: boolean;
};

export type OnboardingStepSummary = {
  id: OnboardingStepId;
  stepNumber: number;
  title: string;
  shortTitle: string;
  subtitle: string;
  items: ProfileCompletionItem[];
  completedCount: number;
  totalCount: number;
  isComplete: boolean;
};

export type ProfileCompletionSummary = {
  steps: OnboardingStepSummary[];
  items: ProfileCompletionItem[];
  completedCount: number;
  totalCount: number;
  percent: number;
  isComplete: boolean;
  missingItems: ProfileCompletionItem[];
  nextStepId: OnboardingStepId;
  isNonMedical: boolean;
};

export function formatMyIc(raw: string): string {
  const digits = raw.replace(/\D/g, '').slice(0, 12);
  if (digits.length <= 6) return digits;
  if (digits.length <= 8) return `${digits.slice(0, 6)}-${digits.slice(6)}`;
  return `${digits.slice(0, 6)}-${digits.slice(6, 8)}-${digits.slice(8)}`;
}

export function parseIcBirthday(ic: string): string {
  const digits = ic.replace(/\D/g, '');
  if (digits.length < 6) return 'Auto from I.C.';
  const yy = Number(digits.slice(0, 2));
  const mm = Number(digits.slice(2, 4));
  const dd = Number(digits.slice(4, 6));
  if (!Number.isFinite(mm) || mm < 1 || mm > 12 || !Number.isFinite(dd) || dd < 1 || dd > 31) {
    return 'Invalid I.C. date';
  }
  const year = yy <= 30 ? 2000 + yy : 1900 + yy;
  return `${dd} ${DOB_MONTHS[mm - 1]} ${year}`;
}

export function formatMalaysiaPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  let digits = trimmed.replace(/\D/g, '');
  if (trimmed.startsWith('+60') || (digits.startsWith('60') && digits.length >= 11)) {
    const rest = digits.slice(2);
    digits = rest.startsWith('0') ? rest : `0${rest}`;
  }
  digits = digits.slice(0, 11);
  if (digits.length === 0) return '';
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}-${digits.slice(3)}`;
  if (digits.length <= 10) return `${digits.slice(0, 3)}-${digits.slice(3, 6)} ${digits.slice(6)}`;
  return `${digits.slice(0, 3)}-${digits.slice(3, 7)} ${digits.slice(7)}`;
}

export function isValidMalaysiaPhone(raw?: string | null): boolean {
  const digits = formatMalaysiaPhone(raw ?? '').replace(/\D/g, '');
  return digits.length === 10 || digits.length === 11;
}

export function splitRegistrationAndApc(raw?: string | null): {
  mmc: string;
  apc: string;
  hasTelegramTag: boolean;
} {
  if (!raw) return { mmc: '', apc: '', hasTelegramTag: false };
  const parts = raw
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
  const hasTelegramTag = parts.some((p) => p.toUpperCase() === 'TG');
  const nonTgParts = parts.filter((p) => p.toUpperCase() !== 'TG');
  const mmc = nonTgParts.find((p) => !/^APC\b/i.test(p)) || '';
  const apcPart = nonTgParts.find((p) => /^APC\b/i.test(p)) || nonTgParts[1] || '';
  return {
    mmc,
    apc: apcPart.replace(/^APC\s*:?\s*/i, '').trim(),
    hasTelegramTag,
  };
}

export function combineRegistrationAndApc(
  mmc: string,
  apc: string,
  hasTelegramTag: boolean,
): string {
  const segments: string[] = [];
  if (mmc.trim()) {
    segments.push(mmc.trim());
  }
  if (apc.trim()) {
    segments.push(`APC ${apc.trim().replace(/^APC\s*/i, '')}`);
  }
  if (hasTelegramTag) {
    segments.push('TG');
  }
  return segments.join(' | ');
}

export function readCachedStaffNumber(staffId: number): string {
  try {
    return window.localStorage.getItem(`resq.profile.v1.staffNumber.${staffId}`) ?? '';
  } catch {
    return '';
  }
}

export function writeCachedStaffNumber(staffId: number, value: string): void {
  try {
    window.localStorage.setItem(`resq.profile.v1.staffNumber.${staffId}`, value.trim());
  } catch {
    // Ignore storage restrictions safely
  }
}

export function isNonMedicalStaff(profile: MyProfileData): boolean {
  const group = (profile.directory.staff_group ?? '').toUpperCase();
  const code = (profile.directory.staff_code ?? '').toUpperCase();
  return group.includes('PTPO') || code.startsWith('PTPO');
}

export function isValidOnboardingStepId(value: string | null | undefined): value is OnboardingStepId {
  return (
    value === 'identity' ||
    value === 'contact' ||
    value === 'credentials' ||
    value === 'telegram'
  );
}

export function computeProfileCompletion(
  profile: MyProfileData,
  staffNumberFallback?: string,
): ProfileCompletionSummary {
  const nonMedical = isNonMedicalStaff(profile);
  const parsedCreds = splitRegistrationAndApc(profile.registration_number);
  const resolvedStaffNumber = (profile.staff_number || staffNumberFallback || '').trim();
  const icDigits = (profile.ic_number ?? '').replace(/\D/g, '');

  const rawSteps: Array<Omit<OnboardingStepSummary, 'stepNumber' | 'completedCount' | 'totalCount' | 'isComplete'>> = [
    {
      id: 'identity',
      title: 'Identity & Staff ID',
      shortTitle: 'Identity',
      subtitle: 'Confirm your registered name for official rosters, memos, and hospital staff ID.',
      items: [
        {
          key: 'full_name',
          label: 'Full Registered Name',
          stepId: 'identity',
          completed: profile.full_name.trim().length > 0,
        },
        {
          key: 'staff_number',
          label: 'Staff Number',
          stepId: 'identity',
          completed: resolvedStaffNumber.length > 0,
        },
      ],
    },
    {
      id: 'contact',
      title: 'Personal & Contact',
      shortTitle: 'Contact & I.C.',
      subtitle: 'Add your I.C. number and phone so we can reach you during urgent roster changes.',
      items: [
        {
          key: 'ic_number',
          label: 'I.C. Number',
          stepId: 'contact',
          completed: icDigits.length === 12,
        },
        {
          key: 'phone',
          label: 'Phone Number',
          stepId: 'contact',
          completed: isValidMalaysiaPhone(profile.phone),
        },
      ],
    },
  ];

  if (!nonMedical) {
    rawSteps.push({
      id: 'credentials',
      title: 'Medical Credentials',
      shortTitle: 'Credentials',
      subtitle: 'Keep your MMC and APC registration numbers ready for official GHKA memos.',
      items: [
        {
          key: 'mmc',
          label: 'MMC Number',
          stepId: 'credentials',
          completed: parsedCreds.mmc.trim().length > 0,
        },
        {
          key: 'apc',
          label: 'APC Number',
          stepId: 'credentials',
          completed: parsedCreds.apc.trim().length > 0,
        },
      ],
    });
  }

  rawSteps.push({
    id: 'telegram',
    title: 'Telegram Duty Alerts',
    shortTitle: 'Telegram',
    subtitle: 'Connect Telegram to receive roster publications and shift amendment pings.',
    items: [
      {
        key: 'telegram',
        label: 'Telegram Alerts',
        stepId: 'telegram',
        completed: Boolean(profile.telegram_chat_id),
      },
    ],
  });

  const steps: OnboardingStepSummary[] = rawSteps.map((step, index) => {
    const completedCount = step.items.filter((i) => i.completed).length;
    const totalCount = step.items.length;
    return {
      ...step,
      stepNumber: index + 1,
      completedCount,
      totalCount,
      isComplete: completedCount === totalCount,
    };
  });

  const items = steps.flatMap((s) => s.items);
  const completedCount = items.filter((i) => i.completed).length;
  const totalCount = items.length;
  const percent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 100;
  const isComplete = completedCount === totalCount;
  const missingItems = items.filter((i) => !i.completed);
  const nextStepId = steps.find((s) => !s.isComplete)?.id ?? steps[0]?.id ?? 'identity';

  return {
    steps,
    items,
    completedCount,
    totalCount,
    percent,
    isComplete,
    missingItems,
    nextStepId,
    isNonMedical: nonMedical,
  };
}
