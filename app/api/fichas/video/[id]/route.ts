import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

/** Destino do QR de vídeo impresso na ficha: só abre para quem está logado e tem acesso. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Vídeo inválido" }, { status: 400 });
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.redirect(new URL("/login", process.env.NEXT_PUBLIC_SITE_URL || request.url));
  const { data: media } = await db.from("os_media").select("file_path").eq("id", id).like("content_type", "video/%").maybeSingle();
  if (!media) return NextResponse.json({ error: "Vídeo não encontrado" }, { status: 404 });
  const { data } = await db.storage.from("os-media").createSignedUrl(media.file_path, 600);
  if (!data) return NextResponse.json({ error: "Vídeo indisponível" }, { status: 404 });
  return NextResponse.redirect(data.signedUrl);
}
