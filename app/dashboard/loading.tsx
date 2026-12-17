import { AuthenticatedNavigation } from "@/app/components/authenticated-navigation";
import { Card } from "@/app/components/ui";
import { Skeleton } from "@/components/ui/skeleton";

export default function Loading() {
  return (
    <>
      <AuthenticatedNavigation />
      <main
        aria-busy="true"
        aria-label="Loading dashboard"
        className="min-h-screen bg-transparent pb-24 text-[#172033] lg:pb-12 lg:pl-64"
      >
        <div className="mx-auto max-w-5xl space-y-6 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <div className="rounded-3xl border border-[rgba(120,170,255,0.2)] bg-[rgba(14,32,68,0.85)] p-6 backdrop-blur-xl sm:p-8">
            <Skeleton className="h-6 w-56 bg-white/15" />
            <Skeleton className="mt-4 h-8 w-64 bg-white/20" />
            <Skeleton className="mt-3 h-4 w-full max-w-xl bg-white/15" />
          </div>

          <Card variant="glass" className="p-5 sm:p-6">
            <div className="flex items-center gap-3.5">
              <Skeleton className="h-11 w-11 rounded-xl bg-white/15" />
              <div className="space-y-2">
                <Skeleton className="h-4 w-32 bg-white/15" />
                <Skeleton className="h-3 w-48 bg-white/10" />
              </div>
            </div>
            <div className="mt-5 grid gap-4 border-t border-[rgba(120,170,255,0.14)] pt-5 sm:grid-cols-3">
              <Skeleton className="h-16 rounded-xl bg-white/10" />
              <Skeleton className="h-16 rounded-xl bg-white/10" />
              <Skeleton className="h-16 rounded-xl bg-white/10" />
            </div>
          </Card>

          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-44 rounded-2xl bg-[rgba(18,39,75,0.75)]" />
            <Skeleton className="h-44 rounded-2xl bg-[rgba(18,39,75,0.75)]" />
            <Skeleton className="h-36 rounded-2xl bg-[rgba(26,53,94,0.7)]" />
            <Skeleton className="h-36 rounded-2xl bg-[rgba(26,53,94,0.7)]" />
          </div>
        </div>
      </main>
    </>
  );
}
