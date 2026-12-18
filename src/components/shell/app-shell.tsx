"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState } from "react";
import { Dialog } from "radix-ui";
import { CalendarDays, CheckSquare, Menu, MessageSquare, Shapes, SquarePen, Sun } from "lucide-react";
import { cn } from "@/lib/utils";
import { TaskEditorProvider } from "@/components/tasks/task-editor";
import { NotifySync } from "@/components/notify/notify-sync";
import { Sidebar, type SidebarProps } from "./sidebar";

const TABS = [
  { href: "/chat", label: "Assistant", icon: MessageSquare, match: (p: string) => p.startsWith("/chat") },
  { href: "/today", label: "Today", icon: Sun, match: (p: string) => p === "/today" },
  { href: "/tasks", label: "Tasks", icon: CheckSquare, match: (p: string) => p === "/tasks" },
  { href: "/calendar", label: "Calendar", icon: CalendarDays, match: (p: string) => p === "/calendar" },
  { href: "/plan", label: "Plan", icon: Shapes, match: (p: string) => p === "/plan" || p.startsWith("/plan/") },
];

function pageTitle(path: string) {
  if (path.startsWith("/chat")) return "Assistant";
  if (path === "/today") return "Today";
  if (path === "/tasks") return "Tasks";
  if (path === "/calendar") return "Calendar";
  if (path === "/plan" || path.startsWith("/plan/")) return "Plan";
  if (path === "/settings") return "Settings";
  return "Taskmate";
}

export function AppShell({ children, ...sidebar }: SidebarProps & { children: React.ReactNode }) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);

  return (
    <TaskEditorProvider categories={sidebar.categories}>
      <NotifySync />
      <div className="flex h-dvh overflow-hidden">
        {/* Desktop sidebar */}
        <aside className="hidden w-[272px] shrink-0 border-r border-border bg-sidebar md:flex">
          <Suspense>
            <Sidebar {...sidebar} />
          </Suspense>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          {/* Mobile top bar */}
          <header className="flex h-14 shrink-0 items-center gap-1 border-b border-border bg-background/90 px-2 backdrop-blur md:hidden">
            <button
              aria-label="Open menu"
              onClick={() => setDrawerOpen(true)}
              className="flex size-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted"
            >
              <Menu className="size-5" />
            </button>
            <span className="flex-1 text-center text-[15px] font-semibold">{pageTitle(pathname)}</span>
            <Link
              href="/chat"
              aria-label="New chat"
              className="flex size-10 items-center justify-center rounded-xl text-muted-foreground hover:bg-muted"
            >
              <SquarePen className="size-5" />
            </Link>
          </header>

          <main className="relative min-h-0 flex-1">{children}</main>

          {/* Mobile tab bar */}
          <nav className="pb-safe shrink-0 border-t border-border bg-background/95 backdrop-blur md:hidden">
            <div className="grid grid-cols-5">
              {TABS.map(({ href, label, icon: Icon, match }) => {
                const active = match(pathname);
                return (
                  <Link
                    key={href}
                    href={href}
                    className={cn(
                      "flex h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium text-subtle-foreground",
                      active && "text-accent",
                    )}
                  >
                    <Icon className="size-[22px]" strokeWidth={active ? 2.2 : 1.8} />
                    {label}
                  </Link>
                );
              })}
            </div>
          </nav>
        </div>
      </div>

      {/* Mobile drawer */}
      <Dialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-black/40 backdrop-blur-[2px] md:hidden" />
          <Dialog.Content
            aria-describedby={undefined}
            className="fixed inset-y-0 left-0 z-50 flex w-[86%] max-w-[320px] bg-sidebar shadow-2xl outline-none md:hidden"
          >
            <Dialog.Title className="sr-only">Menu</Dialog.Title>
            <Suspense>
              <Sidebar {...sidebar} onNavigate={() => setDrawerOpen(false)} />
            </Suspense>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </TaskEditorProvider>
  );
}
