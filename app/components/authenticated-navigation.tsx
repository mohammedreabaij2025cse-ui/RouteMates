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
      className="group flex items-center gap-2.5 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
    >
      <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#101B35] to-[#1E3A70] text-sm font-bold text-white shadow-[0_2px_6px_rgba(16,27,53,0.22)] transition duration-150 group-hover:scale-[1.03]">
        R
      </span>
      <span className="min-w-0">
        <span className="block text-base font-bold tracking-tight text-[#101B35]">
          Route<span className="text-[#2563EB]">Mates</span>
        </span>
        <span className="hidden text-[11px] font-medium text-[#64748B] lg:block">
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
      className={`group relative flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
        active
          ? "bg-[#EFF6FF] font-semibold text-[#2563EB] shadow-[inset_0_0_0_1px_rgba(37,99,235,0.14)]"
          : "font-medium text-[#475569] hover:bg-[#F7F9FC] hover:text-[#101B35]"
      }`}
    >
      <Icon
        aria-hidden="true"
        className={`h-4 w-4 shrink-0 transition-colors duration-150 ${
          active
            ? "text-[#2563EB]"
            : "text-[#64748B] group-hover:text-[#101B35]"
        }`}
      />
      <span className="flex-1 truncate">{label}</span>
      {active && (
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#2563EB]"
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
      className={`relative flex min-h-12 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-1.5 text-[11px] transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
        active
          ? "bg-[#EFF6FF]/80 font-semibold text-[#2563EB]"
          : "font-medium text-[#64748B] hover:text-[#101B35]"
      }`}
    >
      {active && (
        <span
          aria-hidden="true"
          className="absolute inset-x-4 top-0 h-0.5 rounded-full bg-[#2563EB]"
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
        className={`inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-[#E5EAF2] bg-white text-sm font-medium text-[#475569] shadow-[0_1px_2px_rgba(16,27,53,0.03)] transition duration-150 hover:border-red-200 hover:bg-red-50 hover:text-red-700 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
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
      {/* Desktop Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-[#E5EAF2] lg:bg-white">
        <div className="flex items-center justify-between gap-2 border-b border-[#E5EAF2] px-5 py-4">
          <BrandMark />
          <NotificationBell align="left" />
        </div>

        <nav
          aria-label="Main navigation"
          className="flex-1 overflow-y-auto px-3 py-4"
        >
          <p className="mb-2 px-3.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-[#94A3B8]">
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

        <div className="space-y-3 border-t border-[#E5EAF2] bg-[#F7F9FC]/60 p-3.5">
          <div className="flex items-center gap-2.5 rounded-xl border border-[#E5EAF2] bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(16,27,53,0.03)]">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#2563EB]">
              <ShieldCheck aria-hidden="true" className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <p className="truncate text-xs font-semibold text-[#101B35]">
                Verified REC Student
              </p>
              <p className="truncate text-[11px] text-[#64748B]">
                @rajalakshmi.edu.in
              </p>
            </div>
          </div>
          <LogoutForm />
        </div>
      </aside>

      {/* Mobile & Tablet Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#E5EAF2] bg-white/95 shadow-[0_1px_2px_rgba(16,27,53,0.03)] backdrop-blur-md lg:hidden">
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
        className="fixed inset-x-0 bottom-0 z-30 flex items-center justify-around gap-1 border-t border-[#E5EAF2] bg-white/95 px-2 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] shadow-[0_-2px_10px_rgba(16,27,53,0.04)] backdrop-blur-md lg:hidden"
      >
        {navigationItems.map((item) => (
          <MobileTabLink key={item.href} {...item} />
        ))}
      </nav>
    </>
  );
}
