import { describe, expect, it } from 'vitest';
import {
  combineRegistrationAndApc,
  computeProfileCompletion,
  formatMalaysiaPhone,
  isValidMalaysiaPhone,
  splitRegistrationAndApc,
} from '../profileCompletion';
import type { MyProfileData } from '../useMyProfile';

function makeProfile(overrides: Partial<MyProfileData> = {}): MyProfileData {
  return {
    staff_id: 1,
    full_name: 'Dr Afif',
    email: 'afif@example.com',
    phone: '+60123456789',
    registration_number: 'MMC 88888 | APC 2027-44102',
    staff_number: 'A05412',
    ic_number: '940512-10-5421',
    telegram_chat_id: '123456789',
    telegram_username: '@dr_afif',
    telegram_linked_at: '2026-11-03T09:00:00Z',
    telegram_alerts_enabled: true,
    verification_status: 'verified',
    verified_at: '2026-11-03T09:00:00Z',
    directory: {
      staff_code: 'MO-01',
      roster_name: 'Dr Afif',
      display_name: 'Dr Afif',
      staff_group: 'Medical Officer',
      employment_status: 'active',
      active: true,
    },
    ...overrides,
  };
}

describe('profileCompletion', () => {
  it('computes 100% completion when all medical staff items and telegram are present', () => {
    const summary = computeProfileCompletion(makeProfile());

    expect(summary.isComplete).toBe(true);
    expect(summary.percent).toBe(100);
    expect(summary.completedCount).toBe(7);
    expect(summary.totalCount).toBe(7);
    expect(summary.missingItems).toHaveLength(0);
    expect(summary.steps.map((s) => s.id)).toEqual([
      'identity',
      'contact',
      'credentials',
      'telegram',
    ]);
  });

  it('computes partial completion and picks the first incomplete step as nextStepId', () => {
    const summary = computeProfileCompletion(
      makeProfile({
        staff_number: null,
        ic_number: null,
        phone: null,
        registration_number: null,
        telegram_chat_id: null,
      }),
    );

    expect(summary.isComplete).toBe(false);
    expect(summary.completedCount).toBe(1);
    expect(summary.totalCount).toBe(7);
    expect(summary.percent).toBe(14);
    expect(summary.nextStepId).toBe('identity');

    const contactNext = computeProfileCompletion(
      makeProfile({
        ic_number: '940512-10', // incomplete (<12 digits)
        phone: '01234', // too short (<9 digits)
        registration_number: 'MMC 88888', // missing APC
        telegram_chat_id: null,
      }),
    );
    expect(contactNext.nextStepId).toBe('contact');
    expect(contactNext.missingItems.map((i) => i.key)).toEqual([
      'ic_number',
      'phone',
      'apc',
      'telegram',
    ]);
  });

  it('uses staffNumberFallback when staff_number is null in DB', () => {
    const summary = computeProfileCompletion(
      makeProfile({ staff_number: null }),
      'A09999',
    );
    expect(summary.isComplete).toBe(true);
    expect(summary.percent).toBe(100);
  });

  it('excludes credentials step for PTPO non-medical staff so they can reach 100%', () => {
    const summary = computeProfileCompletion(
      makeProfile({
        registration_number: null,
        directory: {
          staff_code: 'PTPO-01',
          roster_name: 'Pn. Aminah',
          display_name: 'Pn. Aminah',
          staff_group: 'PTPO Admin',
          employment_status: 'active',
          active: true,
        },
      }),
    );

    expect(summary.isNonMedical).toBe(true);
    expect(summary.steps.map((s) => s.id)).toEqual(['identity', 'contact', 'telegram']);
    expect(summary.totalCount).toBe(5);
    expect(summary.completedCount).toBe(5);
    expect(summary.percent).toBe(100);
    expect(summary.isComplete).toBe(true);
  });

  it('splits and combines MMC, APC, and preserves | TG tag', () => {
    const parsed = splitRegistrationAndApc('MMC 88888 | APC 2027-44102 | TG');
    expect(parsed).toEqual({
      mmc: 'MMC 88888',
      apc: '2027-44102',
      hasTelegramTag: true,
    });

    expect(combineRegistrationAndApc('MMC 99887', '2027-44102', true)).toBe(
      'MMC 99887 | APC 2027-44102 | TG',
    );
    expect(combineRegistrationAndApc('MMC 99887', '', false)).toBe('MMC 99887');
  });

  it('formats 10-digit phones as xxx-xxx xxxx and 11-digit phones as xxx-xxxx xxxx', () => {
    expect(formatMalaysiaPhone('0123456789')).toBe('012-345 6789');
    expect(formatMalaysiaPhone('01112345678')).toBe('011-1234 5678');
    expect(formatMalaysiaPhone('+60123456789')).toBe('012-345 6789');
    expect(formatMalaysiaPhone('+601112345678')).toBe('011-1234 5678');
    expect(formatMalaysiaPhone('60123456789')).toBe('012-345 6789');
    expect(formatMalaysiaPhone('012')).toBe('012');
    expect(formatMalaysiaPhone('012345')).toBe('012-345');
    expect(formatMalaysiaPhone('0123456')).toBe('012-345 6');
    expect(formatMalaysiaPhone('')).toBe('');

    expect(isValidMalaysiaPhone('012-345 6789')).toBe(true);
    expect(isValidMalaysiaPhone('011-1234 5678')).toBe(true);
    expect(isValidMalaysiaPhone('012-345 678')).toBe(false);
    expect(isValidMalaysiaPhone('')).toBe(false);
  });
});
