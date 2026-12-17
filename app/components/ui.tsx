import type { ReactNode } from "react";

export const ui = {
  input:
    "w-full rounded-xl border border-[#E5EAF2] bg-white px-3.5 py-2.5 text-sm text-[#172033] shadow-[0_1px_2px_rgba(16,27,53,0.03)] outline-none transition duration-150 placeholder:text-[#94A3B8] hover:border-slate-300 focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/12 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-[#64748B]",
  select:
    "w-full rounded-xl border border-[#E5EAF2] bg-white px-3.5 py-2.5 text-sm text-[#172033] shadow-[0_1px_2px_rgba(16,27,53,0.03)] outline-none transition duration-150 hover:border-slate-300 focus:border-[#2563EB] focus:ring-4 focus:ring-[#2563EB]/12 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-[#64748B]",
  label: "mb-1.5 block text-sm font-medium text-[#172033]",
  buttonPrimary:
    "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#2563EB] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(37,99,235,0.25)] transition duration-150 hover:bg-[#1D4ED8] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0",
  buttonNavy:
    "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#101B35] px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(16,27,53,0.2)] transition duration-150 hover:bg-[#1A2B52] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0",
  buttonSecondary:
    "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E5EAF2] bg-white px-4 py-2.5 text-sm font-semibold text-[#172033] shadow-[0_1px_2px_rgba(16,27,53,0.04)] transition duration-150 hover:border-slate-300 hover:bg-[#F7F9FC] active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0",
  buttonSuccess:
    "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(5,150,105,0.2)] transition duration-150 hover:bg-emerald-700 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0",
  buttonDanger:
    "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm font-semibold text-red-700 transition duration-150 hover:border-red-300 hover:bg-red-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0",
  buttonDangerSolid:
    "inline-flex min-h-10 cursor-pointer items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_1px_2px_rgba(220,38,38,0.2)] transition duration-150 hover:bg-red-700 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-55 disabled:active:translate-y-0",
} as const;

type Tone = "neutral" | "info" | "success" | "warning" | "danger";

const badgeTones: Record<Tone, string> = {
  neutral: "border-[#E5EAF2] bg-slate-100/90 text-[#475569]",
  info: "border-blue-200/90 bg-blue-50 text-[#1D4ED8]",
  success: "border-emerald-200/90 bg-emerald-50 text-emerald-700",
  warning: "border-amber-200/90 bg-amber-50 text-amber-800",
  danger: "border-red-200/90 bg-red-50 text-red-700",
};

export function StatusBadge({
  tone = "neutral",
  children,
  className = "",
}: {
  tone?: Tone;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold tracking-tight ${badgeTones[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

const alertTones: Record<Tone, string> = {
  neutral: "border-[#E5EAF2] bg-slate-50/90 text-[#172033]",
  info: "border-blue-200/90 bg-blue-50/85 text-blue-950",
  success: "border-emerald-200/90 bg-emerald-50/90 text-emerald-950",
  warning: "border-amber-200/90 bg-amber-50/90 text-amber-950",
  danger: "border-red-200/90 bg-red-50/90 text-red-900",
};

export function Alert({
  tone = "info",
  role,
  children,
  className = "",
}: {
  tone?: Tone;
  role?: "alert" | "status";
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      role={role}
      aria-live={role ? "polite" : undefined}
      className={`rounded-xl border px-4 py-3 text-sm leading-6 shadow-[0_1px_2px_rgba(16,27,53,0.03)] ${alertTones[tone]} ${className}`}
    >
      {children}
    </div>
  );
}

export function Card({
  children,
  variant = "surface",
  className = "",
}: {
  children: ReactNode;
  variant?: "surface" | "glass";
  className?: string;
}) {
  const variantClasses =
    variant === "glass"
      ? "border-[rgba(120,170,255,0.18)] bg-[rgba(18,39,75,0.78)] text-[#F8FAFC] backdrop-blur-md shadow-[0_16px_38px_-14px_rgba(2,6,23,0.65),inset_0_1px_0_rgba(255,255,255,0.06)]"
      : "border-[rgba(120,170,255,0.22)] bg-white/95 text-[#172033] backdrop-blur-sm shadow-[0_16px_38px_-12px_rgba(2,6,23,0.5),0_2px_8px_rgba(37,99,235,0.12)]";

  return (
    <div className={`rounded-2xl border ${variantClasses} ${className}`}>
      {children}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 border-b border-white/15 pb-6 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        {eyebrow && (
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.14em] text-blue-300">
            {eyebrow}
          </p>
        )}
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-white sm:text-3xl">
          {title}
        </h1>
        {description && (
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300 sm:text-base">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </header>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[rgba(120,170,255,0.28)] bg-[rgba(18,39,75,0.76)] px-6 py-11 text-center text-[#F8FAFC] shadow-[0_14px_34px_-12px_rgba(2,6,23,0.55)] backdrop-blur-md">
      {icon && (
        <div className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl border border-[rgba(120,170,255,0.22)] bg-[rgba(26,53,94,0.8)] text-[#60A5FA]">
          {icon}
        </div>
      )}
      <h3 className="text-base font-semibold tracking-tight text-[#F8FAFC]">
        {title}
      </h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-6 text-[#A9BAD3]">
        {description}
      </p>
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}
