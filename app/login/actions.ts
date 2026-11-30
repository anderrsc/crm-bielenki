"use server";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { loginBlocked, loginFailed, loginSucceeded } from "@/lib/login-guard";

export async function login(formData: FormData) {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim();
  if (loginBlocked(email, ip)) redirect(`/login?erro=${encodeURIComponent("Muitas tentativas erradas. Aguarde 15 minutos e tente de novo.")}`);
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email,
    password: String(formData.get("password")),
  });
  if (error) {
    loginFailed(email, ip);
    redirect(`/login?erro=${encodeURIComponent("E-mail ou senha inválidos")}`);
  }
  loginSucceeded(email);
  redirect("/dashboard");
}
