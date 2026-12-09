import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "./login-form";
import { LogoMark } from "@/components/logo-mark";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <LogoMark size={52} />
          <h1 className="mt-5 text-2xl font-semibold tracking-tight">Welcome to Taskmate</h1>
          <p className="mt-1.5 text-[15px] text-muted-foreground">Chat to plan. See it on your list and calendar.</p>
        </div>
        <Suspense fallback={<div className="h-[318px] rounded-2xl border border-border bg-card shadow-card" />}>
          <LoginBody searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}

async function LoginBody({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const params = await searchParams;
  const error = typeof params.error === "string" ? params.error : null;
  const configured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

  if (configured) return <LoginForm initialError={error} />;

  return (
    <div className="rounded-2xl border border-border bg-card p-5 text-sm leading-relaxed shadow-card">
      <p className="font-medium">Almost there: connect Supabase</p>
      <p className="mt-2 text-muted-foreground">
        Add <code className="font-mono text-foreground">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
        <code className="font-mono text-foreground">NEXT_PUBLIC_SUPABASE_ANON_KEY</code> to{" "}
        <code className="font-mono text-foreground">.env.local</code>, then restart{" "}
        <code className="font-mono text-foreground">npm run dev</code>.
      </p>
    </div>
  );
}
