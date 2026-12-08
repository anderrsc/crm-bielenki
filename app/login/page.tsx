import { CheckCircle2 } from "lucide-react";
import { AuthorSignature,BrandLogo } from "@/components/brand-logo";
import { LoginForm } from "@/components/login-form";
// Só códigos fixos na URL (nunca texto de erro): o aviso certo é escolhido aqui.
const AVISOS: Record<string, string> = { inativo: "Usuário inativo ou sem perfil. Fale com o administrador.", link: "O link de recuperação expirou ou já foi usado. Peça um novo em \"Esqueci minha senha\"." };
export default async function Login({searchParams}:{searchParams:Promise<{aviso?:string}>}){
 const {aviso}=await searchParams;
 return <main className="login-screen">
  <section className="login-story"><BrandLogo/><div><p className="login-kicker">Do primeiro contato à obra concluída</p><h1>Uma operação<br/>à altura de<br/>cada projeto.</h1><div className="login-features">{["Orçamentos com peças em 3D","Controle da venda à instalação","Financeiro e estoque integrados","Equipe conectada em campo"].map(text=><div key={text}><CheckCircle2 size={17}/><span>{text}</span></div>)}</div></div><div><p className="text-xs text-ink/50">Calhas e Esquadrias Marquinhos · Industriais e Residenciais</p><AuthorSignature/></div></section>
  <section className="login-panel"><div className="login-card"><div className="login-mobile-logo"><BrandLogo/></div><span className="login-kicker">Bem-vindo de volta</span><h2>Entre na sua conta.</h2><p>Acesse seus clientes, orçamentos e a operação em um só lugar.</p>
   <LoginForm aviso={aviso ? AVISOS[aviso] : undefined}/>
   <p className="mt-6 text-center text-xs text-ink/50">Precisa de acesso? Fale com o administrador da empresa.</p><div className="login-credit"><AuthorSignature/></div>
  </div></section>
 </main>;
}
