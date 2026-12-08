import { AuthorSignature,BrandLogo } from "@/components/brand-logo";
import { NovaSenhaForm } from "@/components/recovery-forms";
export default function RedefinirSenha(){
 return <main className="login-screen"><section className="login-panel" style={{gridColumn:"1 / -1"}}><div className="login-card"><BrandLogo/><span className="login-kicker">Nova senha</span><h2>Crie sua nova senha.</h2><p>Depois de salvar, a senha antiga deixa de funcionar e os outros aparelhos conectados saem da conta.</p>
  <NovaSenhaForm/><div className="login-credit"><AuthorSignature/></div></div></section></main>;
}
