import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { executeConfirmedAction } from "@/lib/lia-interna/tools";
import { confirmationAdmin, claimConfirmation, finishConfirmation, validConfirmationId, cancelConfirmation } from "@/lib/lia-interna/confirmations";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json() as {
      session_id: string;
      confirmation_id: string;
      decision?: "confirm" | "cancel";
    };

    const { session_id, confirmation_id, decision = "confirm" } = body;
    if (!validConfirmationId(session_id) || !validConfirmationId(confirmation_id) || !["confirm","cancel"].includes(decision)) {
      return NextResponse.json({ error: "Dados inválidos." }, { status: 400 });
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

    // Validate session belongs to user
    const { data: session } = await db.from("lia_chat_sessions")
      .select("id")
      .eq("id", session_id)
      .eq("company_id", profile.company_id)
      .eq("user_id", user.id)
      .maybeSingle();
    if (!session) {
      return NextResponse.json({ error: "Sessão inválida." }, { status: 403 });
    }

    const scope = {companyId:profile.company_id,userId:user.id,sessionId:session_id};
    const admin = confirmationAdmin();
    if (!admin) return NextResponse.json({error:"Confirmação indisponível."},{status:503});
    if(decision==="cancel") {
      const cancelled=await cancelConfirmation(admin,scope,confirmation_id);
      return cancelled?NextResponse.json({ok:true,message:"Ação cancelada."}):NextResponse.json({error:"Não foi possível cancelar; confira o estado da ação."},{status:409});
    }
    const claim = await claimConfirmation(admin,scope,confirmation_id);
    if (claim.kind==="unavailable") return NextResponse.json({error:"Não foi possível confirmar. Confira o registro antes de repetir."},{status:503});
    if (claim.kind!=="claimed") return NextResponse.json({error:"Confirmação inválida, expirada ou já utilizada."},{status:409});
    let result: Awaited<ReturnType<typeof executeConfirmedAction>>;
    try { result = await executeConfirmedAction(claim.params,scope); }
    catch (err) {
      await finishConfirmation(admin,scope,confirmation_id,"unknown");
      console.error("[lia-interna/confirm] execução não confirmada",err);
      return NextResponse.json({error:"Resultado não confirmado. Confira o módulo de origem antes de repetir."},{status:502});
    }
    // Até falhas retornadas são consumidas: operações externas podem ter sido aceitas.
    await finishConfirmation(admin,scope,confirmation_id,result.ok?"succeeded":"unknown");

    if (!result.ok) {
      return NextResponse.json({ error: `${result.error} Confira o registro antes de solicitar novamente.` }, { status: 400 });
    }

    // Save assistant confirmation message
    await db.from("lia_messages").insert({
      session_id,
      company_id: profile.company_id,
      role: "assistant",
      content: `✓ ${result.message}`,
    });

    return NextResponse.json({
      ok: true,
      message: result.message,
      action_id: result.action_id,
    });
  } catch (err) {
    console.error("[lia-interna/confirm]", err);
    return NextResponse.json({ error: "Erro interno. Tente novamente." }, { status: 500 });
  }
}
