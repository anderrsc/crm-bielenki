// Arquivo do contrato assinado, por um endereço temporário. O banco e o storage conferem o acesso.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Contrato inválido." }, { status: 400 });
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });
  const { data } = await db.from("contracts").select("signed_file_path,signed_file_name").eq("id", id).maybeSingle();
  if (!data?.signed_file_path) return NextResponse.json({ error: "Arquivo não encontrado ou sem acesso." }, { status: 404 });
  const { data: signed, error } = await db.storage.from("contracts").createSignedUrl(data.signed_file_path, 60, { download: data.signed_file_name ?? true });
  if (error || !signed) return NextResponse.json({ error: "Não foi possível abrir o arquivo." }, { status: 500 });
  return NextResponse.redirect(signed.signedUrl);
}
