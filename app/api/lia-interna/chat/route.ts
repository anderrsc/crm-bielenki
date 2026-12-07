import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { decryptSecret } from "@/lib/encrypt";
import { liaLoop } from "@/lib/lia-interna/loop";
import type { GeminiContent } from "@/lib/lia-interna/types";
import { resolveLiaPage } from "@/lib/lia-interna/page-context-server";
import { parseLiaPage } from "@/lib/lia-interna/page-context";
import { confirmationAdmin, issueConfirmation } from "@/lib/lia-interna/confirmations";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as {
      session_id?: string;
      message: string;
      history?: GeminiContent[];
      context_path?: string;
    };

    const { message } = body;
    // Apenas histórico textual limitado; chamadas de ferramentas do navegador não são confiáveis.
    const history: GeminiContent[] = Array.isArray(body.history) ? body.history.slice(-20).filter(m=>m && (m.role==="user"||m.role==="model") && Array.isArray(m.parts) && m.parts.every(p=>p && typeof p==="object" && "text" in p && typeof p.text==="string")).map(m=>({role:m.role,parts:m.parts.slice(0,4).map(p=>({text:("text" in p?p.text:"").slice(0,8000)}))})) : [];
    if (typeof message!=="string" || !message.trim() || message.length>8000) {
      return NextResponse.json({ error: "Informe uma mensagem de até 8.000 caracteres." }, { status: 400 });
    }

    const db = await createClient();
    const { data: { user }, error: authErr } = await db.auth.getUser();
    if (authErr || !user) {
      return NextResponse.json({ error: "Não autenticado." }, { status: 401 });
    }

    const { data: profile } = await db.from("profiles").select("company_id,status").eq("id", user.id).single();
    if (!profile?.company_id || profile.status !== "ativo") {
      return NextResponse.json({ error: "Empresa não identificada." }, { status: 403 });
    }

    const pageContext = body.context_path ? await resolveLiaPage(db,profile.company_id,body.context_path) : null;
    if (body.context_path && (!parseLiaPage(body.context_path)||!pageContext)) return NextResponse.json({error:"Não foi possível acessar o registro desta página. Verifique as permissões ou desative o contexto."},{status:403});

    const { data: cfg } = await db.from("ai_agent_config")
      .select("gemini_api_key,anthropic_api_key")
      .eq("company_id",profile.company_id).maybeSingle();

    const geminiKey = cfg?.gemini_api_key ? decryptSecret(cfg.gemini_api_key as string) : null;
    const anthropicKey = cfg?.anthropic_api_key ? decryptSecret(cfg.anthropic_api_key as string) : null;

    // Create or reuse session
    let sessionId = body.session_id ?? "";
    if (sessionId) {
      const { data: existing } = await db.from("lia_chat_sessions")
        .select("id")
        .eq("id", sessionId)
        .eq("company_id", profile.company_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!existing) sessionId = "";
    }
    if (!sessionId) {
      const { data: session } = await db.from("lia_chat_sessions").insert({
        company_id: profile.company_id,
        user_id: user.id,
        title: message.slice(0, 80),
      }).select("id").single();
      if (!session?.id) return NextResponse.json({error:"Não foi possível iniciar a sessão da Lia."},{status:503});
      sessionId = session.id;
    } else {
      await db.from("lia_chat_sessions").update({ updated_at: new Date().toISOString() }).eq("id", sessionId);
    }

    // Save user message
    await db.from("lia_messages").insert({
      session_id: sessionId,
      company_id: profile.company_id,
      role: "user",
      content: message,
    });

    // Run the AI loop
    const result = await liaLoop(
      message,
      history,
      { gemini: geminiKey, anthropic: anthropicKey },
      { companyId: profile.company_id, userId: user.id, sessionId },
      pageContext,
    );

    if (result.type === "error") {
      return NextResponse.json({ error: result.message, session_id: sessionId }, { status: 500 });
    }

    if (result.type === "action_required") {
      const admin = confirmationAdmin();
      const confirmationId = admin && await issueConfirmation(admin,{companyId:profile.company_id,userId:user.id,sessionId},result.card.params);
      if (!confirmationId) return NextResponse.json({error:"Não foi possível preparar a confirmação segura. Nenhuma ação foi executada.",session_id:sessionId},{status:503});
      return NextResponse.json({
        session_id: sessionId,
        reply: result.partial_reply ?? "Preciso da sua confirmação para continuar:",
        action_card: {tool:result.card.tool,preview:result.card.preview,confirmLabel:result.card.confirmLabel,confirmation_id:confirmationId},
      });
    }

    // Save assistant reply
    await db.from("lia_messages").insert({
      session_id: sessionId,
      company_id: profile.company_id,
      role: "assistant",
      content: result.text,
    });

    return NextResponse.json({
      session_id: sessionId,
      reply: result.text,
    });
  } catch (err) {
    console.error("[lia-interna/chat]", err);
    return NextResponse.json({ error: "Erro interno. Tente novamente." }, { status: 500 });
  }
}
