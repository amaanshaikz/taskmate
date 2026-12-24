import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { LogoMark } from "@/components/logo-mark";
import { createClient } from "@/lib/supabase/server";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Set a new password" };

// The reset email's link signs the person in through /auth/callback, then lands here.
export default function ResetPasswordPage() {
  return (
    <Suspense>
      <ResetPassword />
    </Suspense>
  );
}

async function ResetPassword() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <main className="flex min-h-dvh items-center justify-center px-5 py-10">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <LogoMark size={52} />
          <h1 className="mt-5 text-2xl font-semibold tracking-tight">Set a new password</h1>
          {user?.email && <p className="mt-1.5 text-[15px] text-muted-foreground">for {user.email}</p>}
        </div>
        {user ? (
          <ResetForm />
        ) : (
          <div className="rounded-2xl border border-border bg-card p-6 text-sm shadow-card">
            <p>This reset link has expired or was already used.</p>
            <Link href="/login" className="mt-4 inline-block font-medium text-accent hover:underline">
              Back to sign in to ask for a new one
            </Link>
          </div>
        )}
      </div>
    </main>
  );
}
