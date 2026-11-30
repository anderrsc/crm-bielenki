// Redireciona para o novo endpoint da Lia Interna.
import { NextRequest, NextResponse } from "next/server";

export async function POST(req: NextRequest) {
  void req;
  return new NextResponse(null, { status: 308, headers: { Location: "/api/lia-interna/chat" } });
}
