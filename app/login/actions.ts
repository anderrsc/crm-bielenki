"use server";

import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { loginFailed, loginRetryAfterMs, loginSucceeded } from "@/lib/login-guard";
import { logLoginAttempt } from "@/lib/login-log";
import { publicOriginFromHeaders } from "@/lib/public-origin";

export type LoginState = { erro?: string };

// Mensagem única: não revela se o e-mail existe nem em que campo está o erro, e não vai para a URL.
export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const ip = ((await headers()).get("x-forwarded-for") ?? "").split(",")[0].trim();
  const espera = loginRetryAfterMs(email, ip);
  if (espera > 0) {
    await logLoginAttempt(email, ip, false, "bloqueado");
    return { erro: `Muitas tentativas erradas. Aguarde ${Math.ceil(espera / 60000)} min e tente de novo.` };
  }
  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password: String(formData.get("password") ?? "") });
  if (error) {
    loginFailed(email, ip);
    await logLoginAttempt(email, ip, false, "senha_ou_email_invalido");
    return { erro: "E-mail ou senha inválidos." };
  }
  loginSucceeded(email);
  await logLoginAttempt(email, ip, true);
  redirect("/dashboard");
}

// Pedido de nova senha: a resposta é sempre a mesma, exista ou não o e-mail.
export async function pedirNovaSenha(_prev: { enviado?: boolean; erro?: string }, formData: FormData): Promise<{ enviado?: boolean; erro?: string }> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { erro: "Digite o e-mail de acesso, como nome@empresa.com.br." };
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0].trim();
  // Mesmo freio do login, para ninguém usar a tela para disparar e-mails em massa.
  if (loginRetryAfterMs(`rec:${email}`, ip) > 0) return { enviado: true };
  loginFailed(`rec:${email}`, ip);
  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${publicOriginFromHeaders(h)}/auth/redefinir` });
  await logLoginAttempt(email, ip, false, "recuperacao_pedida");
  return { enviado: true };
}

export async function salvarNovaSenha(_prev: { erro?: string }, formData: FormData): Promise<{ erro?: string }> {
  const senha = String(formData.get("password") ?? "");
  const confirma = String(formData.get("confirm") ?? "");
  if (senha.length < 8) return { erro: "A nova senha precisa ter pelo menos 8 caracteres." };
  if (senha !== confirma) return { erro: "As duas senhas digitadas são diferentes. Digite de novo." };
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { erro: "O link de recuperação expirou ou já foi usado. Peça um novo em \"Esqueci minha senha\"." };
  const { error } = await supabase.auth.updateUser({ password: senha });
  if (error) return { erro: "Não foi possível trocar a senha. Peça um novo link em \"Esqueci minha senha\"." };
  await logLoginAttempt(user.email ?? "", "", true, "senha_redefinida");
  // Encerra as outras sessões: a senha antiga e os acessos abertos com ela deixam de valer.
  await supabase.auth.signOut({ scope: "others" });
  redirect("/dashboard");
}
