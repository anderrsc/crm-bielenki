"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, Eye, EyeOff } from "lucide-react";
import { FormMemory } from "@/components/form-memory";
import { login, type LoginState } from "@/app/login/actions";

export function LoginForm({ aviso }: { aviso?: string }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(login, {});
  const [ver, setVer] = useState(false);
  const erro = state.erro ?? aviso;
  return <form action={action}><FormMemory id="login"/>
    <div><label className="label" htmlFor="login-email">E-mail</label><input id="login-email" className="field" name="email" type="email" required autoComplete="username" placeholder="Seu e-mail de acesso"/></div>
    <div><label className="label" htmlFor="login-password">Senha</label>
      <div className="relative"><input id="login-password" className="field pr-11" name="password" type={ver ? "text" : "password"} required autoComplete="current-password" placeholder="Sua senha"/>
        <button type="button" onClick={() => setVer(!ver)} aria-label={ver ? "Ocultar senha" : "Mostrar senha"} aria-pressed={ver} className="absolute right-3 top-1/2 -translate-y-1/2 text-ink/60">{ver ? <EyeOff size={18}/> : <Eye size={18}/>}</button></div>
    </div>
    {erro && <p className="login-error" role="alert"><AlertCircle size={17}/>{erro}</p>}
    <button className="button w-full" disabled={pending}>{pending ? "Entrando…" : "Entrar no sistema"}<ArrowRight size={17}/></button>
    <Link href="/esqueci-senha" className="text-center text-xs underline text-ink/70">Esqueci minha senha</Link>
  </form>;
}
