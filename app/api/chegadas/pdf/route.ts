// PDF "o que vai chegar" para a produção. A permissão é conferida no banco (arriving_materials).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { arrivalsPdf } from "@/lib/arrivals-pdf";
import type { Arrival } from "@/lib/arrivals";
import { todayISO } from "@/lib/utils";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });
  const compra = request.nextUrl.searchParams.get("compra");
  if (compra && !z.uuid().safeParse(compra).success) return NextResponse.json({ error: "Compra inválida." }, { status: 400 });
  const { data, error } = await db.rpc("arriving_materials", { p_po: compra });
  if (error) return NextResponse.json({ error: "Sem permissão ou não foi possível gerar o PDF." }, { status: error.code === "P0001" || error.code === "42501" ? 403 : 500 });
  const all = (data ?? []) as Arrival[];
  if (compra && !all.length) return NextResponse.json({ error: "Compra não encontrada ou cancelada." }, { status: 404 });
  const today = todayISO();
  const body = await arrivalsPdf(compra ? all : all.filter((a) => a.pending), { single: !!compra, today });
  const name = compra ? `chegada-${all[0].number.replace(/[^\w-]/g, "_")}.pdf` : `materiais-a-chegar-${today}.pdf`;
  return new NextResponse(body as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "private, no-store" } });
}
