import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

// Email confirmation links land here.
export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/chat", url.origin));
  }
  return NextResponse.redirect(new URL("/login?error=That+link+has+expired.+Please+sign+in.", url.origin));
}
