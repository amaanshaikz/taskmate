import { LogoMark } from "@/components/logo-mark";

function Bar({ w, className = "" }: { w: string; className?: string }) {
  return <div className={`h-3 animate-pulse rounded-full bg-muted ${className}`} style={{ width: w }} />;
}

/** Shown while the signed-in shell loads. */
export function ShellSkeleton() {
  return (
    <div className="flex h-dvh overflow-hidden">
      <aside className="hidden w-[272px] shrink-0 flex-col gap-3 border-r border-border bg-sidebar p-4 md:flex">
        <div className="mb-3 flex items-center gap-2.5">
          <LogoMark size={28} />
          <span className="text-[15px] font-semibold tracking-tight">Taskmate</span>
        </div>
        <Bar w="70%" />
        <Bar w="55%" />
        <Bar w="62%" />
        <div className="h-4" />
        <Bar w="40%" />
        <Bar w="50%" />
        <Bar w="45%" />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="h-14 border-b border-border md:hidden" />
        <PageSkeleton />
      </div>
    </div>
  );
}

/** Shown while a page's data loads. */
export function PageSkeleton() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 px-5 py-10 md:px-8">
      <Bar w="30%" className="h-6" />
      <Bar w="45%" />
      <div className="h-4" />
      {[80, 65, 72, 58].map((w, i) => (
        <div key={i} className="flex items-center gap-3">
          <div className="size-5 animate-pulse rounded-full bg-muted" />
          <Bar w={`${w}%`} />
        </div>
      ))}
    </div>
  );
}
