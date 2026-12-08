import type { NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { seeOther } from "@/lib/public-origin";

// Destino do link do e-mail de recuperação. O código é de uso único: troca por sessão e segue
// para a tela de nova senha; link vencido ou já usado volta ao login com aviso fixo.
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return seeOther("/redefinir-senha");
  }
  return seeOther("/login?aviso=link");
}
