"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Bell,
  Car,
  History,
  LayoutDashboard,
  LogOut,
  PlusCircle,
  Search,
  ShieldCheck,
} from "lucide-react";
import { logout } from "@/lib/actions/auth";
import { NotificationBell } from "@/app/components/notification-bell";

const navigationItems = [
  {
    href: "/dashboard",
    label: "Dashboard",
    mobileLabel: "Home",
    icon: LayoutDashboard,
  },
  {
    href: "/find-rides",
    label: "Find Rides",
    mobileLabel: "Find",
    icon: Search,
  },
  {
    href: "/host-ride",
    label: "Host a Ride",
    mobileLabel: "Host",
    icon: PlusCircle,
  },
  {
    href: "/my-rides",
    label: "My Rides",
    mobileLabel: "My Rides",
    icon: Car,
  },
  {
    href: "/ride-history",
    label: "Ride History",
    mobileLabel: "History",
    icon: History,
  },
] as const;

function BrandMark() {
  return (
    <Link
      href="/dashboard"
      className="group flex items-center gap-2.5 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA]"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#2563EB] to-[#1D4ED8] text-sm font-bold text-white shadow-[0_4px_14px_rgba(37,99,235,0.4)] transition duration-150 group-hover:scale-[1.03]">
        R
      </span>
      <span className="min-w-0">
        <span className="block text-base font-bold tracking-tight text-[#F8FAFC]">
          Route<span className="text-[#60A5FA]">Mates</span>
        </span>
        <span className="hidden text-[11px] font-medium text-[#A9BAD3] lg:block">
          Travel together. Save together.
        </span>
      </span>
    </Link>
  );
}

function SidebarLink({
  href,
  label,
  icon: Icon,
}: {
  href: string;
  label: string;
  icon: typeof LayoutDashboard;
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`group relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA] ${
        active
          ? "bg-[#2563EB]/20 font-semibold text-[#F8FAFC] shadow-[inset_0_0_0_1px_rgba(96,165,250,0.34),0_6px_16px_-8px_rgba(37,99,235,0.55)]"
          : "font-medium text-[#A9BAD3] hover:bg-white/[0.06] hover:text-[#F8FAFC]"
      }`}
    >
      <Icon
        aria-hidden="true"
        className={`h-4 w-4 shrink-0 transition-colors duration-150 ${
          active
            ? "text-[#60A5FA]"
            : "text-[#7C93B6] group-hover:text-[#60A5FA]"
        }`}
      />
      <span className="flex-1 truncate">{label}</span>
      {active && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#60A5FA] shadow-[0_0_8px_rgba(96,165,250,0.9)]"
        />
      )}
    </Link>
  );
}

function MobileTabLink({
  href,
  mobileLabel,
  icon: Icon,
}: (typeof navigationItems)[number]) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`relative flex min-h-12 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA] ${
        active
          ? "bg-[#2563EB]/20 font-semibold text-[#60A5FA]"
          : "font-medium text-[#A9BAD3] hover:text-[#F8FAFC]"
      }`}
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-[#60A5FA]"
        />
      )}
      <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
      <span className="truncate">{mobileLabel}</span>
    </Link>
  );
}

function LogoutForm({ compact = false }: { compact?: boolean }) {
  return (
    <form action={logout}>
      <button
        type="submit"
        className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-[rgba(120,170,255,0.18)] bg-[rgba(18,39,75,0.78)] text-sm font-medium text-[#A9BAD3] transition duration-150 hover:border-red-400/40 hover:bg-red-500/15 hover:text-red-200 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#60A5FA] ${
          compact ? "min-h-9 px-3 py-1.5 text-xs" : "min-h-10 w-full px-3.5 py-2.5"
        }`}
      >
        <LogOut aria-hidden="true" className="h-4 w-4 shrink-0" />
        <span>Logout</span>
      </button>
    </form>
  );
}

export function AuthenticatedNavigation() {
  return (
    <>
      {/* Desktop Deep Navy Glass Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-[rgba(120,170,255,0.16)] lg:bg-[rgba(8,20,43,0.94)] lg:backdrop-blur-xl">
        <div className="flex items-center justify-between gap-2 border-b border-[rgba(120,170,255,0.14)] px-5 py-4">
          <BrandMark />
          <NotificationBell align="left" />
        </div>

        <nav
          aria-label="Main navigation"
          className="flex-1 overflow-y-auto px-3 py-4"
        >
          <p className="mb-2 px-3.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#7C93B6]">
            Workspace
          </p>
          <div className="space-y-1">
            {navigationItems.map((item) => (
              <SidebarLink key={item.href} {...item} />
            ))}
            <SidebarLink
              href="/notifications"
              label="Notifications"
              icon={Bell}
            />
          </div>
        </nav>

        <div className="space-y-3 border-t border-[rgba(120,170,255,0.14)] bg-[rgba(7,19,41,0.7)] p-3.5">
          <div className="flex items-center gap-2.5 rounded-xl border border-[rgba(120,170,255,0.16)] bg-[rgba(26,53,94,0.72)] px-3 py-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#2563EB]/25 text-[#60A5FA]">
              <ShieldCheck aria-hidden="true" className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[#F8FAFC]">
                Verified REC Student
              </p>
              <p className="truncate text-[11px] text-[#A9BAD3]">
                @rajalakshmi.edu.in
              </p>
            </div>
          </div>
          <LogoutForm />
        </div>
      </aside>

      {/* Mobile & Tablet Top Header */}
      <header className="sticky top-0 z-30 border-b border-[rgba(120,170,255,0.16)] bg-[rgba(8,20,43,0.94)] backdrop-blur-xl lg:hidden">
        <div className="mx-auto flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <BrandMark />
          <div className="flex items-center gap-2">
            <NotificationBell align="right" />
            <LogoutForm compact />
          </div>
        </div>
      </header>

      {/* Mobile & Tablet Bottom Tab Bar */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around gap-1 border-t border-[rgba(120,170,255,0.16)] bg-[rgba(8,20,43,0.95)] px-2 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] shadow-[0_-8px_24px_rgba(2,6,23,0.45)] backdrop-blur-xl lg:hidden"
      >
        {navigationItems.map((item) => (
          <MobileTabLink key={item.href} {...item} />
        ))}
      </nav>
    </>
  );
}
