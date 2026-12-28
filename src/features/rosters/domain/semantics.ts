import type { ShiftBucket, ShiftSemanticClass, ShiftSemanticDefinition } from './types';

export const CANONICAL_SHIFT_SEMANTICS: readonly ShiftSemanticDefinition[] = [
  {
    shiftCode: 'AM',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
    bucket: 'am',
  },
  {
    shiftCode: 'AMX',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
    bucket: 'am',
  },
  {
    shiftCode: 'OH',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
    bucket: 'am',
  },
  {
    shiftCode: 'PM',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
    bucket: 'pm',
  },
  {
    shiftCode: 'PMX',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
    bucket: 'pm',
  },
  {
    shiftCode: 'ON',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: true,
    displacesOffEarnsGoff: false,
    bucket: 'night',
  },
  {
    shiftCode: 'ON1',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: true,
    displacesOffEarnsGoff: false,
    bucket: 'night',
  },
  {
    shiftCode: 'ON2',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: true,
    displacesOffEarnsGoff: false,
    bucket: 'night',
  },
  {
    shiftCode: 'NIGHT',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: true,
    displacesOffEarnsGoff: false,
    bucket: 'night',
  },
  {
    shiftCode: 'N',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: true,
    displacesOffEarnsGoff: false,
    bucket: 'night',
  },
  {
    shiftCode: 'ND',
    semanticClass: 'worked',
    providesCoverage: true,
    nightPolicyBQualifying: true,
    displacesOffEarnsGoff: false,
    bucket: 'night',
  },
  {
    shiftCode: 'PN',
    semanticClass: 'transparent',
    providesCoverage: false,
    nightPolicyBQualifying: true,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'OFF',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'GOFF',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'AL',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'MC',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'EL',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'HKA',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'GHKA',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'COURSE',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'COURT',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'LEAVE',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'CR_LEAVE',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'MATERNITY',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'UNPAID',
    semanticClass: 'reset',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  },
  {
    shiftCode: 'MEDSB',
    semanticClass: 'worked',
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: true,
  },
];

/**
 * Normalizes raw shift codes into uppercase trimmed base and optional modifier.
 * Examples: "AM" -> { raw: "AM", base: "AM" }, "AM(S)" -> { raw: "AM(S)", base: "AM", modifier: "S" }
 */
export function normalizeShiftCode(rawCode: string | null | undefined): {
  raw: string;
  base: string;
  modifier?: string;
} {
  if (!rawCode) {
    return { raw: '', base: '' };
  }
  const clean = rawCode.trim().toUpperCase();
  if (!clean) {
    return { raw: '', base: '' };
  }

  let working = clean;
  const modifiers: string[] = [];

  while (true) {
    const parenMatch = working.match(/\s*\(([A-Z0-9]+)\)$/);
    if (parenMatch && parenMatch.index !== undefined) {
      if (parenMatch[1]) modifiers.unshift(parenMatch[1]);
      working = working.slice(0, parenMatch.index).trim();
      continue;
    }
    const hyphenMatch = working.match(/^([A-Z0-9_]+)-(S|X|EX)$/);
    if (hyphenMatch && hyphenMatch[1] && hyphenMatch[2]) {
      modifiers.unshift(hyphenMatch[2]);
      working = hyphenMatch[1].trim();
      continue;
    }
    break;
  }

  return {
    raw: clean,
    base: working.trim() || clean,
    modifier: modifiers.length > 0 ? modifiers.join(',') : undefined,
  };
}

/**
 * Resolves semantic definition for a shift code from configuration or canonical defaults.
 */
export function getShiftSemantic(
  code: string | null | undefined,
  customSemantics?: readonly ShiftSemanticDefinition[],
): ShiftSemanticDefinition {
  const { base, raw } = normalizeShiftCode(code);
  if (!base) {
    return {
      shiftCode: '',
      semanticClass: 'reset',
      providesCoverage: false,
      nightPolicyBQualifying: false,
      displacesOffEarnsGoff: false,
    };
  }

  // Look in canonical defaults so we can preserve bucket when DB semantics omit it
  const canonical = CANONICAL_SHIFT_SEMANTICS.find(
    (s) => s.shiftCode.toUpperCase() === base || s.shiftCode.toUpperCase() === raw,
  );

  // Look in customSemantics first
  if (customSemantics && customSemantics.length > 0) {
    const custom = customSemantics.find(
      (s) => s.shiftCode.toUpperCase() === base || s.shiftCode.toUpperCase() === raw,
    );
    if (custom) {
      const resolvedBucket =
        custom.bucket ??
        canonical?.bucket ??
        (custom.providesCoverage && custom.nightPolicyBQualifying ? 'night' : undefined);
      return resolvedBucket !== custom.bucket ? { ...custom, bucket: resolvedBucket } : custom;
    }
  }

  if (canonical) return canonical;

  // Unknown shift code
  return {
    shiftCode: raw,
    semanticClass: 'unknown' as ShiftSemanticClass,
    providesCoverage: false,
    nightPolicyBQualifying: false,
    displacesOffEarnsGoff: false,
  };
}

export function isWorkedShift(
  code: string | null | undefined,
  customSemantics?: readonly ShiftSemanticDefinition[],
): boolean {
  return getShiftSemantic(code, customSemantics).semanticClass === 'worked';
}

export function isTransparentShift(
  code: string | null | undefined,
  customSemantics?: readonly ShiftSemanticDefinition[],
): boolean {
  return getShiftSemantic(code, customSemantics).semanticClass === 'transparent';
}

export function isResetShift(
  code: string | null | undefined,
  customSemantics?: readonly ShiftSemanticDefinition[],
): boolean {
  return getShiftSemantic(code, customSemantics).semanticClass === 'reset';
}

export function isQualifyingNightShift(
  code: string | null | undefined,
  nightQualifyingCodes?: readonly string[],
  customSemantics?: readonly ShiftSemanticDefinition[],
): boolean {
  const { base, raw } = normalizeShiftCode(code);
  if (!base) return false;

  if (nightQualifyingCodes && nightQualifyingCodes.length > 0) {
    const upperCodes = nightQualifyingCodes.map((c) => c.toUpperCase());
    if (upperCodes.includes(base) || upperCodes.includes(raw)) {
      return true;
    }
  }

  const semantic = getShiftSemantic(code, customSemantics);
  return semantic.nightPolicyBQualifying || semantic.bucket === 'night';
}

export function getShiftBucket(
  code: string | null | undefined,
  customSemantics?: readonly ShiftSemanticDefinition[],
): ShiftBucket | undefined {
  return getShiftSemantic(code, customSemantics).bucket;
}
