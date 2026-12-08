import Link from "next/link";
import { AuthorSignature,BrandLogo } from "@/components/brand-logo";
import { PedirNovaSenhaForm } from "@/components/recovery-forms";
export default function EsqueciSenha(){
 return <main className="login-screen"><section className="login-panel" style={{gridColumn:"1 / -1"}}><div className="login-card"><BrandLogo/><span className="login-kicker">Recuperar acesso</span><h2>Esqueci minha senha.</h2><p>Digite o e-mail de acesso. Enviaremos um link para criar uma nova senha.</p>
  <PedirNovaSenhaForm/>
  <p className="mt-6 text-center text-xs"><Link href="/login" className="underline text-ink/70">Voltar para o login</Link></p><div className="login-credit"><AuthorSignature/></div></div></section></main>;
}
