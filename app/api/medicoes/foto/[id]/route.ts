import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Foto inválida" }, { status: 400 });
  const db = await createClient();
  const { data: photo } = await db.from("measurement_photos").select("file_path").eq("id", id).maybeSingle();
  if (!photo) return NextResponse.json({ error: "Foto não encontrada" }, { status: 404 });
  const { data: file, error } = await db.storage.from("measurement-photos").download(photo.file_path);
  if (error || !file) return NextResponse.json({ error: "Foto indisponível" }, { status: 404 });
  return new NextResponse(await file.arrayBuffer(), { headers: { "Content-Type": file.type || "image/jpeg", "Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff" } });
}
