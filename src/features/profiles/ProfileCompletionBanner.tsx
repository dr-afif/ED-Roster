import type { ReactNode } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import { ArrowRight, Sparkles } from 'lucide-react';
import type { ProfileCompletionSummary } from './profileCompletion';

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

export function ProfileCompletionBanner({
  completion,
  variant = 'desktop',
}: {
  completion: ProfileCompletionSummary;
  variant?: 'desktop' | 'mobile';
}) {
  if (completion.isComplete) {
    return null;
  }

  const nextStep =
    completion.steps.find((s) => s.id === completion.nextStepId) ?? completion.steps[0];
  const ctaHref = `/profile/me?step=${completion.nextStepId}`;
  const ctaLabel = completion.completedCount === 0 ? 'Start Setup' : 'Continue Setup';
  const headingText =
    completion.completedCount === 0
      ? 'Complete Your Staff Profile'
      : 'Finish Setting Up Your Profile';

  if (variant === 'mobile') {
    return (
      <div className="rounded-[20px] border border-[#99F6E4] bg-gradient-to-r from-[#F0FDFA] via-white to-[#FFF7ED]/70 px-3.5 py-2.5 shadow-[0_3px_12px_rgba(15,118,110,0.06)]">
        <div className="flex items-center justify-between gap-2.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-[#E06D53]"
                aria-hidden="true"
              />
              <span className="truncate text-xs font-extrabold text-[#18181B]">
                {headingText}
              </span>
              <span className="shrink-0 rounded-full border border-[#99F6E4] bg-white px-2 py-0.5 text-[9.5px] font-extrabold text-[#0F766E] tabular-nums">
                {completion.completedCount}/{completion.totalCount} · {completion.percent}%
              </span>
            </div>
            <p className="mt-0.5 truncate text-[10.5px] font-semibold text-[#57534E]">
              Next: {nextStep?.title ?? 'Profile'} ({completion.missingItems.length} left)
            </p>
          </div>
          <SafeLink
            to={ctaHref}
            className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#0F766E] px-3 py-1.5 text-[11px] font-extrabold text-white shadow-xs transition hover:bg-[#0D655E]"
          >
            <span>{ctaLabel}</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </SafeLink>
        </div>
        <div
          role="progressbar"
          aria-valuenow={completion.percent}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Profile completion progress"
          className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E7E5E4]/80"
        >
          <div
            className="h-full rounded-full bg-[#0F766E] transition-all duration-300"
            style={{ width: `${completion.percent}%` }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="rounded-[22px] border border-[#99F6E4] bg-gradient-to-r from-[#F0FDFA] via-white to-[#FFF7ED]/70 p-4 shadow-[0_4px_16px_-4px_rgba(15,118,110,0.08)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-[#0F766E]/10 text-[#0F766E]">
            <Sparkles className="h-5 w-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-[#E06D53]"
                aria-hidden="true"
              />
              <h2 className="text-sm font-extrabold text-[#18181B]">{headingText}</h2>
              <span className="rounded-full border border-[#99F6E4] bg-white px-2.5 py-0.5 text-[10.5px] font-extrabold text-[#0F766E] tabular-nums">
                {completion.completedCount}/{completion.totalCount} done · {completion.percent}%
              </span>
            </div>
            <p className="mt-0.5 text-xs font-medium text-[#57534E]">
              You can save your details one step at a time and finish the rest later.
            </p>
          </div>
        </div>

        <SafeLink
          to={ctaHref}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#0F766E] px-4 py-2 text-xs font-extrabold text-white shadow-[0_2px_10px_rgba(15,118,110,0.22)] transition hover:bg-[#0D655E]"
        >
          <span>{ctaLabel}</span>
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </SafeLink>
      </div>

      <div
        role="progressbar"
        aria-valuenow={completion.percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label="Profile completion progress"
        className="mt-3 h-2 w-full overflow-hidden rounded-full bg-[#E7E5E4]/80"
      >
        <div
          className="h-full rounded-full bg-[#0F766E] transition-all duration-300"
          style={{ width: `${completion.percent}%` }}
        />
      </div>

      {completion.missingItems.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-bold text-[#78716C] mr-0.5">Still needed:</span>
          {completion.missingItems.map((item) => (
            <SafeLink
              key={item.key}
              to={`/profile/me?step=${item.stepId}`}
              className="inline-flex items-center gap-1 rounded-full border border-[#E7E5E4] bg-white px-2.5 py-0.5 text-[10.5px] font-bold text-[#57534E] transition hover:border-[#0F766E] hover:text-[#0F766E]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#E06D53]" aria-hidden="true" />
              <span>{item.label}</span>
            </SafeLink>
          ))}
        </div>
      )}
    </div>
  );
}
