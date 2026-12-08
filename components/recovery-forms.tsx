"use client";
import { useActionState } from "react";
import { AlertCircle, CheckCircle2 } from "lucide-react";
import { pedirNovaSenha, salvarNovaSenha } from "@/app/login/actions";

export function PedirNovaSenhaForm() {
  const [state, action, pending] = useActionState(pedirNovaSenha, {});
  if (state.enviado) return <p className="login-error" role="status"><CheckCircle2 size={17}/>Se esse e-mail estiver cadastrado, enviamos um link para criar uma nova senha. O link vale por pouco tempo e só pode ser usado uma vez. Veja também a caixa de spam.</p>;
  return <form action={action}>
    <div><label className="label" htmlFor="rec-email">E-mail de acesso</label><input id="rec-email" className="field" name="email" type="email" required autoComplete="username" placeholder="Seu e-mail de acesso"/></div>
    {state.erro && <p className="login-error" role="alert"><AlertCircle size={17}/>{state.erro}</p>}
    <button className="button w-full" disabled={pending}>{pending ? "Enviando…" : "Enviar link por e-mail"}</button>
  </form>;
}

export function NovaSenhaForm() {
  const [state, action, pending] = useActionState(salvarNovaSenha, {});
  return <form action={action}>
    <div><label className="label" htmlFor="nova-senha">Nova senha</label><input id="nova-senha" className="field" name="password" type="password" required minLength={8} autoComplete="new-password" placeholder="Pelo menos 8 caracteres"/></div>
    <div><label className="label" htmlFor="nova-senha2">Repita a nova senha</label><input id="nova-senha2" className="field" name="confirm" type="password" required minLength={8} autoComplete="new-password"/></div>
    {state.erro && <p className="login-error" role="alert"><AlertCircle size={17}/>{state.erro}</p>}
    <button className="button w-full" disabled={pending}>{pending ? "Salvando…" : "Salvar nova senha"}</button>
  </form>;
}
