// PDF do contrato gravado. Só lê quem o banco deixa ler (acesso ao Financeiro).
import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { contractPdf } from "@/lib/contract-pdf";
import type { ContractData } from "@/lib/contracts";

export const runtime = "nodejs";

export async function GET(_request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Contrato inválido." }, { status: 400 });
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sessão expirada." }, { status: 401 });
  const { data } = await db.from("contracts").select("data,version").eq("id", id).maybeSingle();
  if (!data) return NextResponse.json({ error: "Contrato não encontrado ou sem acesso." }, { status: 404 });
  const contract = data.data as ContractData;
  const logo = await readFile(path.join(process.cwd(), "public/brand/marquinhos-logo-contrato.png")).catch(() => undefined);
  const body = await contractPdf(contract, { logo });
  const name = `contrato-${contract.number}-v${data.version}`.replace(/[^\w-]/g, "_");
  return new NextResponse(body as BodyInit, { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}.pdf"`, "Cache-Control": "private, no-store" } });
}
