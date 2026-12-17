import type { ReactNode } from "react";
import { MapPin, Route, ShieldCheck } from "lucide-react";

function AuthBrandHeader({ inverted = false }: { inverted?: boolean }) {
  return (
    <div className="flex items-center gap-3">
      <span
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-bold shadow-[0_2px_6px_rgba(16,27,53,0.22)] ${
          inverted
            ? "bg-[#2563EB] text-white"
            : "bg-gradient-to-br from-[#101B35] to-[#1E3A70] text-white"
        }`}
      >
        R
      </span>
      <div className="min-w-0">
        <span
          className={`block text-lg font-bold tracking-tight ${
            inverted ? "text-white" : "text-[#101B35]"
          }`}
        >
          Route<span className={inverted ? "text-blue-400" : "text-[#2563EB]"}>Mates</span>
        </span>
        <span
          className={`block text-[11px] font-medium uppercase tracking-[0.14em] ${
            inverted ? "text-slate-400" : "text-[#64748B]"
          }`}
        >
          Travel together. Save together.
        </span>
      </div>
    </div>
  );
}

const campusHighlights = [
  {
    icon: MapPin,
    title: "Fixed REC Main Gate pickup",
    description: "Every ride starts from a verified campus meeting point.",
  },
  {
    icon: Route,
    title: "Route-based fare splitting",
    description: "Review detours upfront and split fares fairly by road segment.",
  },
  {
    icon: ShieldCheck,
    title: "Verified REC students only",
    description: "Access is restricted to confirmed @rajalakshmi.edu.in accounts.",
  },
] as const;

export function AuthSplitShell({
  headline,
  subheadline,
  title,
  description,
  children,
  footer,
  maxWidthClass = "max-w-4xl",
}: {
  headline: string;
  subheadline: string;
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
  maxWidthClass?: string;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-transparent px-4 py-8 text-[#172033] sm:px-6 sm:py-12">
      <div
        className={`grid w-full ${maxWidthClass} overflow-hidden rounded-3xl border border-[rgba(120,170,255,0.22)] bg-[rgba(8,20,43,0.9)] shadow-[0_24px_60px_-16px_rgba(2,6,23,0.75)] backdrop-blur-xl lg:grid-cols-[0.95fr_1.05fr]`}
      >
        <section className="flex flex-col justify-between bg-transparent p-7 text-[#F8FAFC] sm:p-10">
          <div>
            <AuthBrandHeader inverted />
            <h1 className="mt-8 text-2xl font-bold tracking-tight text-white sm:text-[1.75rem] sm:leading-tight">
              {headline}
            </h1>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              {subheadline}
            </p>

            <ul className="mt-7 hidden space-y-4 border-t border-white/10 pt-6 lg:block">
              {campusHighlights.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.title} className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/10 text-blue-400">
                      <Icon aria-hidden="true" className="h-3.5 w-3.5" />
                    </span>
                    <div>
                      <p className="text-xs font-semibold text-white">
                        {item.title}
                      </p>
                      <p className="mt-0.5 text-xs leading-5 text-slate-400">
                        {item.description}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="mt-7 flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 px-4 py-3 text-xs text-slate-200 lg:mt-8">
            <ShieldCheck
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-blue-400"
            />
            <span>Restricted to verified @rajalakshmi.edu.in accounts</span>
          </div>
        </section>

        <section className="flex flex-col justify-center bg-white/95 p-6 sm:p-10">
          <div className="mb-6">
            <h2 className="text-xl font-bold tracking-tight text-[#101B35] sm:text-2xl">
              {title}
            </h2>
            <p className="mt-1.5 text-sm leading-6 text-[#64748B]">
              {description}
            </p>
          </div>

          {children}

          {footer && <div className="mt-6 border-t border-[#E5EAF2] pt-5">{footer}</div>}
        </section>
      </div>
    </main>
  );
}

export function AuthCenteredShell({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-transparent px-4 py-10 text-[#172033] sm:px-6">
      <div className="w-full max-w-md">
        <div className="mb-6 flex justify-center">
          <AuthBrandHeader inverted />
        </div>

        <div className="rounded-3xl border border-[rgba(120,170,255,0.22)] bg-white/95 p-6 shadow-[0_24px_60px_-16px_rgba(2,6,23,0.72)] backdrop-blur-xl sm:p-8">
          <div className="mb-6">
            <h1 className="text-xl font-bold tracking-tight text-[#101B35] sm:text-2xl">
              {title}
            </h1>
            <p className="mt-1.5 text-sm leading-6 text-[#64748B]">
              {description}
            </p>
          </div>

          {children}

          {footer && <div className="mt-6 border-t border-[#E5EAF2] pt-5">{footer}</div>}
        </div>
      </div>
    </main>
  );
}
