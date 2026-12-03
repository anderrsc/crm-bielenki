"use server";

import { selectOwnProfile } from "@/lib/own-profile";
import { createClient } from "@/lib/supabase/server";
import type { AgendaEvent } from "@/components/agenda-page";

import { agendaTypes, agendaStatus, agendaTimestamp, AGENDA_FINAL_STATUSES, type AgendaSource } from "@/lib/agenda";
import { friendlyError } from "@/lib/friendly-error";
import { notifyInstalled } from "@/lib/whatsapp/notify-installed";
import { DEFAULT_VISIT_TIME, canMoveEvent, movedStart, type PendingService } from "@/lib/service-board";
import { SERVICE_KINDS, serviceOpen } from "@/lib/service-orders";
import { revalidatePath } from "next/cache";
import { z } from "zod";

export async function getAgendaEvents(): Promise<AgendaEvent[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return [];
  const db = await createClient();

  // Busca da view unificada
  const { data, error } = await db
    .from("v_operational_agenda")
    .select("id,event_type,title,client_name,starts_at,ends_at,status,responsible_name,notes,source")
    // Janela de 90 dias para tras ate 1 ano a frente: antes vinham os 500 MAIS ANTIGOS e o que era novo sumia.
    .gte("starts_at", new Date(Date.now() - 90 * 86_400_000).toISOString())
    .lte("starts_at", new Date(Date.now() + 365 * 86_400_000).toISOString())
    .order("starts_at", { ascending: true })
    .limit(2000);

  if (error) throw new Error("Não foi possível carregar a agenda. Verifique a conexão e as migrações.");
  if (!data) return [];
  const crews = await agendaCrews(db);

  return data.map((e: Record<string, unknown>) => ({
    ...crews.get(`${e.source}:${e.id}`),
    id: String(e.id ?? ""),
    source: e.source as AgendaSource,
    type: (e.event_type as AgendaEvent["type"]) ?? "tarefa",
    title: String(e.title ?? "Evento"),
    subtitle: e.notes ? String(e.notes) : null,
    client_name: e.client_name ? String(e.client_name) : null,
    starts_at: String(e.starts_at ?? ""),
    ends_at: e.ends_at ? String(e.ends_at) : null,
    status: String(e.status ?? "agendado"),
    responsible_name: e.responsible_name ? String(e.responsible_name) : null,
  }));
}

/** Serviços em aberto sem visita marcada: a view da agenda não os traz porque não têm data. */
export async function getPendingServices(): Promise<PendingService[]> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return [];
  const db = await createClient();
  const { data, error } = await db
    .from("service_orders")
    .select("id,kind,status,priority,description,expected_date,client:clients(name),responsible:profiles!service_orders_responsible_id_fkey(full_name)")
    .is("agenda_event_id", null)
    .not("status", "in", "(concluido,cancelado)")
    .order("created_at", { ascending: true })
    .limit(200);
  // Sem acesso a Serviços (ou falha), a agenda continua com o que tem data.
  if (error) { console.error("agenda: serviços sem data indisponíveis", error.message); return []; }
  type Row = {
    id: string; kind: string; status: string; priority: string; description: string; expected_date: string | null;
    client: { name: string } | null; responsible: { full_name: string } | null;
  };
  return ((data ?? []) as unknown as Row[]).map((s) => ({
    id: s.id,
    type: s.kind.startsWith("instalacao") ? "instalacao" : s.kind === "visita_tecnica" ? "outro" : "manutencao",
    kind_label: SERVICE_KINDS[s.kind] ?? s.kind,
    title: s.description,
    status: s.status,
    priority: s.priority,
    expected_date: s.expected_date,
    starts_at: "",
    client_name: s.client?.name ?? null,
    responsible_name: s.responsible?.full_name ?? null,
  }));
}

/** Equipe, veículo e pessoas escaladas (módulo Equipes) para cada compromisso. */
async function agendaCrews(db: Awaited<ReturnType<typeof createClient>>) {
  type Row = {
    event_id: string | null; measurement_id: string | null; installation_id: string | null;
    day: { team_name: string; vehicle_name: string; members: { profile_name: string; released_at: string | null }[] } | null;
  };
  const crews = new Map<string, Pick<AgendaEvent, "team_name" | "vehicle_name" | "crew">>();
  const { data, error } = await db
    .from("work_day_jobs")
    .select("event_id,measurement_id,installation_id,day:work_days(team_name,vehicle_name,members:work_day_members(profile_name,released_at))")
    .eq("active", true)
    // Serviço que mudou de dia fica "a revisar" na escala: não mostra a equipe do dia antigo.
    .eq("needs_review", false)
    .gte("scheduled_at", new Date(Date.now() - 90 * 86_400_000).toISOString())
    .order("scheduled_at", { ascending: false })
    .limit(1000);
  // Sem a escala (falha ou perfil sem acesso), a agenda continua com o responsável.
  if (error) { console.error("agenda: escala indisponível", error.message); return crews; }
  for (const job of (data ?? []) as unknown as Row[]) {
    if (!job.day) continue;
    const key = job.installation_id ? `installations:${job.installation_id}`
      : job.measurement_id ? `measurements:${job.measurement_id}` : `operational_events:${job.event_id}`;
    crews.set(key, {
      team_name: job.day.team_name,
      vehicle_name: job.day.vehicle_name,
      crew: (job.day.members ?? []).filter((m) => !m.released_at).map((m) => m.profile_name),
    });
  }
  return crews;
}

export async function createAgendaEvent(
  formData: FormData
): Promise<{ error?: string } | void> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return { error: "Supabase não configurado" };
  const db = await createClient();

  const title = String(formData.get("title") ?? "").trim();
  const typeRaw = String(formData.get("type") ?? "outro");
  const status = String(formData.get("status") ?? "agendado");
  const date = String(formData.get("date") ?? "");
  const time = String(formData.get("time") ?? "08:00");
  const clientName = String(formData.get("client_name") ?? "").trim();
  const responsibleName = String(formData.get("responsible_name") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const address = String(formData.get("address") ?? "").trim();
  const phone = String(formData.get("phone") ?? "").trim();
  if(address.length>1000||phone.length>40||description.length>10000||title.length>300)return {error:"Os dados do compromisso são muito longos."};

  if (!title || !date) return { error: "Título e data são obrigatórios" };

  const { data: profile } = await selectOwnProfile(db, "company_id,id");
  if (!profile?.company_id) return { error: "Empresa não encontrada" };

  if (!agendaTypes.includes(typeRaw as typeof agendaTypes[number])) return { error: "Tipo de evento inválido" };
  if (!["agendado","confirmado","em_andamento","concluido","reagendado","cancelado"].includes(status)) return { error: "Status inválido" };
  const event_type = typeRaw;
  let startsAt: string;
  try { startsAt = agendaTimestamp(date, time); } catch { return { error: "Data ou horário inválidos" }; }

  // Tenta buscar client_id pelo nome (opcional)
  let clientId: string | null = null;
  if (clientName) {
    const { data: found } = await db
      .from("clients")
      .select("id")
      .eq("company_id", profile.company_id)
      .eq("name", clientName)
      .limit(1)
      .single();
    clientId = found?.id ?? null;
  }

  const { error } = await db.from("operational_events").insert({
    company_id: profile.company_id,
    event_type,
    address: address||null,
    phone: phone||null,
    client_name: clientName || null,
    responsible_name: responsibleName || null,
    title,
    notes: description || clientName
      ? [description, clientName ? `Cliente: ${clientName}` : "", responsibleName ? `Resp: ${responsibleName}` : ""].filter(Boolean).join(" | ")
      : null,
    starts_at: startsAt,
    status,
    client_id: clientId,
    created_by: profile.id,
  });

  if (error) return { error: error.message };
  revalidatePath("/agenda");
}

export async function updateAgendaEventStatus(id: string, status: string, source: AgendaSource): Promise<{ error?: string }> {
  // Devolve o erro em vez de lançar: em produção o Next esconde a mensagem de erros lançados por server actions.
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return { error: "Supabase não configurado" };
  if (!z.string().uuid().safeParse(id).success || !["operational_events","measurements","installations","tasks"].includes(source)) return { error: "Evento inválido" };
  let next: string;
  try { next = agendaStatus(source, status); } catch { return { error: "Status inválido" }; }
  const db = await createClient();
  const { data: current } = await db.from(source).select("status").eq("id", id).maybeSingle();
  if (!current) return { error: "Evento não encontrado ou sem permissão" };
  if (AGENDA_FINAL_STATUSES.includes(String(current.status))) return { error: "Este compromisso já foi concluído ou cancelado e não pode mudar pela Agenda." };
  if (source === "operational_events") {
    const { data: service } = await db.from("service_orders").select("id").eq("agenda_event_id", id).limit(1).maybeSingle();
    if (service && (status === "concluido" || status === "cancelado")) return { error: "Esta visita é de um serviço: conclua ou cancele pela tela do Serviço." };
    if (status === "concluido" || status === "cancelado") {
      const { data: check } = await db.from("order_measure_checks").select("id").eq("agenda_event_id", id).in("status", ["pendente", "agendada"]).limit(1).maybeSingle();
      if (check) return { error: "Esta é a conferência de medidas de um pedido: abra em Medições e informe o resultado." };
    }
  }
  const values: Record<string, unknown> = { status: next };
  if (source === "measurements") values.completed_at = status === "concluido" ? new Date().toISOString() : null;
  if (source === "installations") values.completed_at = status === "concluido" ? new Date().toISOString() : null;
  const { data, error } = await db.from(source).update(values).eq("id", id).select("id").single();
  if (error || !data) return { error: friendlyError(error?.message) ?? error?.message ?? "Evento não encontrado ou sem permissão" };
  // Instalação concluída pela Agenda avisa o cliente, igual à tela da instalação (uma vez por pedido).
  if (source === "installations" && status === "concluido") {
    const { data: inst } = await db.from("installations").select("order_id").eq("id", id).maybeSingle();
    if (inst?.order_id) await notifyInstalled(inst.order_id);
  }
  revalidatePath("/agenda");
  revalidatePath("/pendencias");
  revalidatePath("/medicoes", "layout");
  return {};
}

const MOVE_COLUMNS = {
  operational_events: { date: "starts_at", person: "responsible_id" },
  measurements: { date: "scheduled_at", person: "responsible_id" },
  installations: { date: "scheduled_at", person: "responsible_id" },
  tasks: { date: "due_at", person: "assigned_to" },
} as const;

const moveSchema = z.object({
  id: z.uuid(),
  source: z.enum(["operational_events", "measurements", "installations", "tasks"]),
  day: z.iso.date().optional(),
  person: z.string().trim().min(1).max(200).nullable().optional(),
}).refine((m) => m.day !== undefined || m.person !== undefined);

const NO_MOVE_PERMISSION = "Sem permissão para alterar este serviço, ou ele não existe mais.";

/**
 * Reagenda (mantendo o horário) e/ou troca o responsável de um compromisso.
 * Usa o RLS de quem está logado e devolve o erro como texto: mensagens lançadas
 * por Server Actions são escondidas em produção.
 */
export async function moveAgendaEvent(input: {
  id: string; source: AgendaSource; day?: string; person?: string | null;
}): Promise<{ error?: string }> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return { error: "Supabase não configurado" };
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return { error: "Mudança inválida." };
  const { id, source, day, person } = parsed.data;
  const db = await createClient();
  const { data: profile } = await selectOwnProfile(db, "company_id");
  if (!profile?.company_id) return { error: "Sessão expirada. Entre novamente." };
  const companyId = String(profile.company_id);
  const columns = MOVE_COLUMNS[source];
  const isEvent = source === "operational_events";

  const fields: string = `id,status,${columns.date},${columns.person}${isEvent ? ",ends_at,notes" : ""}`;
  const { data: found, error: readError } = await db.from(source).select(fields).eq("id", id).eq("company_id", companyId).single();
  if (readError || !found) return { error: NO_MOVE_PERMISSION };
  const row = found as unknown as Record<string, string | null>;
  if (!canMoveEvent({ status: String(row.status) })) return { error: "Serviço concluído ou cancelado não pode ser movido. Atualize a agenda." };
  const current = row[columns.date];
  if (!current) return { error: "Serviço sem data. Abra o cadastro para agendar." };

  let personId: string | null = row[columns.person];
  if (person !== undefined) {
    personId = null;
    if (person !== null) {
      const found = await findPerson(db, companyId, person);
      if (found.error) return { error: found.error };
      personId = found.id;
      // Compromissos avulsos aceitam nome livre (ex.: dupla); os demais exigem cadastro.
      if (!personId && !isEvent) return { error: `"${person}" não é um funcionário ativo cadastrado; este serviço exige um.` };
    }
  }

  const startsAt = day ? movedStart(current, day) : current;

  if (isEvent) {
    // Visitas criadas por Serviços ou pela conferência de medidas têm a data
    // guardada também lá: usa a mesma função dessas telas para não divergir.
    const [service, check] = await Promise.all([
      db.from("service_orders").select("id").eq("agenda_event_id", id).eq("company_id", companyId).maybeSingle(),
      db.from("order_measure_checks").select("order_id").eq("agenda_event_id", id).eq("company_id", companyId).eq("status", "agendada").maybeSingle(),
    ]);
    if (service.error || check.error) return { error: "Não foi possível conferir os vínculos deste serviço. Tente de novo." };
    if (service.data || check.data) {
      if (person && !personId) return { error: `"${person}" não é um funcionário ativo cadastrado; este serviço exige um.` };
      // O cadastro do serviço preserva o responsável quando recebe vazio.
      if (service.data && person === null) return { error: "Para deixar este serviço sem responsável, altere em Serviços." };
      const args = { p_at: startsAt, p_responsible: personId, p_notes: row.notes };
      const { error } = service.data
        ? await db.rpc("service_schedule", { p_id: service.data.id, ...args })
        : await db.rpc("order_schedule_measure_check", { p_order_id: check.data!.order_id, ...args });
      if (error) return { error: error.code === "42501" ? NO_MOVE_PERMISSION : error.message };
      return revalidateMove();
    }
  }

  const values: Record<string, unknown> = {};
  if (day) {
    values[columns.date] = startsAt;
    if (isEvent && row.ends_at) values.ends_at = new Date(Date.parse(row.ends_at) + Date.parse(startsAt) - Date.parse(current)).toISOString();
  }
  if (person !== undefined) {
    values[columns.person] = personId;
    if (isEvent) values.responsible_name = person;
  }
  const { data, error } = await db.from(source).update(values).eq("id", id).eq("company_id", companyId).select("id").single();
  if (error || !data) return { error: NO_MOVE_PERMISSION };
  return revalidateMove();
}

/** Funcionário ativo pelo nome exibido no quadro; `id` nulo quando o nome não é de um cadastro. */
async function findPerson(db: Awaited<ReturnType<typeof createClient>>, companyId: string, name: string): Promise<{ id: string | null; error?: string }> {
  const { data, error } = await db.from("profiles").select("id")
    .eq("company_id", companyId).eq("status", "ativo").eq("full_name", name).limit(2);
  if (error) return { id: null, error: "Não foi possível conferir o funcionário. Tente de novo." };
  if ((data?.length ?? 0) > 1) return { id: null, error: `Há mais de um funcionário chamado "${name}".` };
  return { id: data?.[0]?.id ?? null };
}

const scheduleSchema = z.object({ id: z.uuid(), day: z.iso.date(), person: z.string().trim().min(1).max(200).optional() });

/** Marca a visita de um serviço sem data (cartão arrastado para um dia), pela mesma função de Serviços. */
export async function schedulePendingService(input: { id: string; day: string; person?: string }): Promise<{ error?: string }> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return { error: "Supabase não configurado" };
  const parsed = scheduleSchema.safeParse(input);
  if (!parsed.success) return { error: "Mudança inválida." };
  const { id, day, person } = parsed.data;
  const db = await createClient();
  const { data: profile } = await selectOwnProfile(db, "company_id");
  if (!profile?.company_id) return { error: "Sessão expirada. Entre novamente." };
  const companyId = String(profile.company_id);

  const { data: service, error: readError } = await db.from("service_orders")
    .select("id,status,agenda_event_id,responsible_id").eq("id", id).eq("company_id", companyId).single();
  if (readError || !service) return { error: NO_MOVE_PERMISSION };
  if (!serviceOpen(String(service.status))) return { error: "Serviço concluído ou cancelado não pode ser agendado. Atualize a agenda." };
  // Outra pessoa marcou enquanto o quadro estava aberto: não sobrescreve o horário combinado.
  if (service.agenda_event_id) return { error: "Este serviço já foi agendado. Atualize a agenda." };

  // Vai junto o responsável atual: sem ele o compromisso nasceria sem funcionário.
  let personId: string | null = service.responsible_id;
  if (person) {
    const found = await findPerson(db, companyId, person);
    if (found.error) return { error: found.error };
    if (!found.id) return { error: `"${person}" não é um funcionário ativo cadastrado; este serviço exige um.` };
    personId = found.id;
  }
  const { error } = await db.rpc("service_schedule", {
    p_id: id, p_at: agendaTimestamp(day, DEFAULT_VISIT_TIME), p_responsible: personId, p_notes: null,
  });
  if (error) return { error: error.code === "42501" ? NO_MOVE_PERMISSION : error.message };
  revalidatePath("/servicos", "layout");
  return revalidateMove();
}

function revalidateMove() {
  revalidatePath("/agenda");
  revalidatePath("/medicoes", "layout");
  revalidatePath("/pendencias");
  return {};
}

/** Details are loaded only when a commitment opens, using the signed-in user's RLS. */
export async function getAgendaEventDetails(id:string,source:AgendaSource):Promise<import('@/lib/agenda-location').AgendaDetails>{
 if(!z.uuid().safeParse(id).success||!['operational_events','measurements','installations','tasks'].includes(source))throw new Error('Compromisso inválido.');
 const db=await createClient();const {data:profile}=await selectOwnProfile(db,'company_id');
 if(!profile?.company_id)throw new Error('Sessão expirada.');
 const companyId=profile.company_id;
 let clientId:string|null=null,address:string|null=null,phone:string|null=null,notes:string|null=null,relatedHref:string|null=null,relatedLabel:string|null=null;
 if(source==='tasks'){
  const {data:r,error}=await db.from('tasks').select('id,description,related_type,related_id').eq('id',id).eq('company_id',companyId).single();
  if(error||!r)throw new Error('Compromisso indisponível ou sem permissão.');notes=r.description;
  if(r.related_type==='clients')clientId=r.related_id;
 }else if(source==='measurements'){
  const {data:r,error}=await db.from('measurements').select('id,client_id,address,phone,notes,sketch_notes').eq('id',id).eq('company_id',companyId).single();
  if(error||!r)throw new Error('Compromisso indisponível ou sem permissão.');
  clientId=r.client_id;address=r.address;phone=r.phone;notes=[r.notes,r.sketch_notes].filter(Boolean).join('\n')||null;
  relatedHref=`/medicoes/${r.id}`;relatedLabel='Abrir medição';
 }else if(source==='installations'){
  const {data:r,error}=await db.from('installations').select('id,order_id,address,notes').eq('id',id).eq('company_id',companyId).single();
  if(error||!r)throw new Error('Compromisso indisponível ou sem permissão.');address=r.address;notes=r.notes;
  const {data:order}=await db.from('orders').select('id,client_id').eq('id',r.order_id).eq('company_id',companyId).maybeSingle();
  clientId=order?.client_id??null;relatedHref=`/instalacoes/${r.id}`;relatedLabel='Abrir instalação';
 }else{
  const {data:r,error}=await db.from('operational_events').select('id,client_id,address,phone,notes,order_id,quote_id').eq('id',id).eq('company_id',companyId).single();
  if(error||!r)throw new Error('Compromisso indisponível ou sem permissão.');
  clientId=r.client_id;address=r.address;phone=r.phone;notes=r.notes;
  if(r.order_id){relatedHref=`/pedidos/${r.order_id}`;relatedLabel='Abrir pedido'}else if(r.quote_id){relatedHref=`/orcamentos/${r.quote_id}`;relatedLabel='Abrir orçamento'}
  const {data:measure}=await db.from('measurements').select('id').eq('event_id',id).eq('company_id',companyId).maybeSingle();
  if(measure){relatedHref=`/medicoes/${measure.id}`;relatedLabel='Abrir medição'}
 }
 let clientName:string|null=null;
 if(clientId){
  const {data:c}=await db.from('clients').select('id,name,address,neighborhood,city,state,postal_code,phone,whatsapp').eq('id',clientId).eq('company_id',companyId).maybeSingle();
  if(c){clientName=c.name;phone=phone||c.whatsapp||c.phone;if(!address||address.trim()===c.address?.trim())address=[c.address,c.neighborhood,c.city,c.state,c.postal_code].filter(Boolean).join(', ')||null}
  else clientId=null;
 }
 return {address,phone,clientId,clientName,notes,relatedHref,relatedLabel};
}
