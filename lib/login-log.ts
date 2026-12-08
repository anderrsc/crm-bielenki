import "server-only";

/** Grava a tentativa de login (CRM-002). Nunca derruba o login: se o registro falhar, só segue. */
export async function logLoginAttempt(email: string, ip: string, success: boolean, motivo?: string) {
  try {
    if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.NEXT_PUBLIC_SUPABASE_URL) return;
    const { createClient } = await import("@supabase/supabase-js");
    const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    await admin.from("login_attempts").insert({ email: email.slice(0, 200), ip: ip.slice(0, 64) || null, success, motivo: motivo ?? null });
  } catch { /* o log é complementar */ }
}
