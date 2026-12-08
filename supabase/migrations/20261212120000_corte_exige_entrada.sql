-- CRM-005: "Liberar corte" exige medidas conferidas E entrada recebida no financeiro.
-- Exceção só para gerente (ou administrador), com justificativa obrigatória, gravada no histórico e visível na OP.
-- Pedidos já em andamento, sem entrada definida na aprovação, continuam entrando normalmente.
begin;

alter table public.orders add column if not exists cut_override_reason text;
alter table public.orders add column if not exists cut_override_by uuid references public.profiles(id);
alter table public.orders add column if not exists cut_override_at timestamptz;
create index if not exists orders_cut_override_by_idx on public.orders(cut_override_by) where cut_override_by is not null;

-- Situação da entrada do pedido: quanto era combinado, quanto já entrou e se isso trava o corte.
create or replace function public.order_entry_status(p_order_id uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare o public.orders; required numeric := 0; paid numeric := 0; entry_id uuid; contract_entry numeric;
begin
  perform public.require_table_access('orders','select');
  select * into o from public.orders where id = p_order_id and company_id = public.current_company_id();
  if o.id is null then raise exception 'Pedido não encontrado'; end if;
  select coalesce(sum(i.amount),0) into required from public.financial_installments i join public.financial_entries f on f.id = i.financial_entry_id
    where f.sale_id = o.sale_id and f.entry_type = 'receber' and f.status <> 'cancelado' and i.is_entry;
  select f.id, coalesce(f.paid_amount,0) into entry_id, paid from public.financial_entries f
    where f.sale_id = o.sale_id and f.entry_type = 'receber' and f.origin = 'venda' and f.status <> 'cancelado' order by f.created_at limit 1;
  if required = 0 then
    select coalesce(k.entry_amount,0) into contract_entry from public.contracts k where k.order_id = o.id and k.status = 'assinado';
    required := coalesce(contract_entry, 0);
  end if;
  return jsonb_build_object('required', required, 'paid', coalesce(paid,0), 'open', greatest(required - coalesce(paid,0), 0),
    'entry_id', entry_id, 'blocked', required > 0 and coalesce(paid,0) + 0.005 < required,
    'override_reason', o.cut_override_reason, 'override_at', o.cut_override_at,
    'override_by', (select full_name from public.profiles where id = o.cut_override_by));
end $$;
revoke all on function public.order_entry_status(uuid) from public, anon;
grant execute on function public.order_entry_status(uuid) to authenticated, service_role;

-- Confere a entrada; devolve normalmente se liberada ou se já há exceção autorizada. Usada pelas duas portas do corte.
create or replace function crm_private.require_entry_for_cut(o public.orders, p_override_reason text) returns void
language plpgsql security definer set search_path = public as $$
declare st jsonb; reason text := nullif(btrim(coalesce(p_override_reason,'')),'');
begin
  if o.cut_override_at is not null then return; end if;
  st := public.order_entry_status(o.id);
  if not (st->>'blocked')::boolean then return; end if;
  if reason is null then
    raise exception 'Entrada de R$ % ainda não foi recebida no financeiro. Registre o pagamento da entrada para liberar o corte.', regexp_replace(split_part(to_char((st->>'open')::numeric, 'FM999999990.00'), '.', 1), '(d)(?=(d{3})+$)', '.', 'g') || ',' || split_part(to_char((st->>'open')::numeric, 'FM999999990.00'), '.', 2);
  end if;
  if not public.has_role(array['gerente','administrador']::public.app_role[]) then
    raise exception 'Só o gerente pode liberar o corte sem a entrada recebida.' using errcode = '42501';
  end if;
  update public.orders set cut_override_reason = reason, cut_override_by = auth.uid(), cut_override_at = now() where id = o.id;
  perform crm_private.order_op_log(o.id, o.company_id, 'CORTE_SEM_ENTRADA', jsonb_build_object('entrada_em_aberto', st->'open'), jsonb_build_object('justificativa', reason, 'autorizado_por', auth.uid()));
end $$;
revoke all on function crm_private.require_entry_for_cut(public.orders, text) from public, anon, authenticated;

drop function if exists public.order_release_cut(uuid, uuid, text, date);
create or replace function public.order_release_cut(p_order_id uuid, p_responsible uuid default null, p_notes text default null, p_date date default null, p_override_reason text default null)
returns void language plpgsql security definer set search_path = pg_catalog, public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id); po record;
begin
  if o.op_stage='liberado_corte' then return; end if; -- clique repetido
  if o.op_stage is distinct from 'aguardando_liberacao_corte' then raise exception 'Confirme as medidas antes de liberar para corte'; end if;
  if p_responsible is not null and not exists(select 1 from public.profiles where id=p_responsible and company_id=o.company_id and status='ativo') then
    raise exception 'Responsavel invalido'; end if;
  perform crm_private.require_entry_for_cut(o, p_override_reason);
  update public.orders set op_stage='liberado_corte', op_stage_at=now(), cut_released_at=coalesce(p_date::timestamptz, now()), cut_released_by=auth.uid(),
    cut_responsible_id=p_responsible, cut_notes=nullif(btrim(coalesce(p_notes,'')),''), next_action='Produção em andamento' where id=o.id;
  for po in select id,current_step,flow_type from public.production_orders where order_id=o.id and status<>'cancelado' and current_step=1 for update loop
    insert into public.production_step_logs(company_id,production_order_id,step_number,step_name,started_at,completed_at,responsible_id,notes)
      values(o.company_id,po.id,1,'Medicao',now(),now(),auth.uid(),'Medidas confirmadas e pedido liberado para corte')
      on conflict(production_order_id,step_number) do nothing;
    update public.production_orders set current_step=2, status='em_producao', started_at=coalesce(started_at,now()) where id=po.id;
  end loop;
  perform crm_private.order_op_log(o.id,o.company_id,'LIBERADO_CORTE',jsonb_build_object('op_stage',o.op_stage),jsonb_build_object('op_stage','liberado_corte','responsavel',p_responsible,'observacoes',p_notes));
end $$;
revoke all on function public.order_release_cut(uuid, uuid, text, date, text) from public, anon;
grant execute on function public.order_release_cut(uuid, uuid, text, date, text) to authenticated, service_role;

-- A autorização do corte na OS da fábrica também passa pela trava de entrada.
create or replace function public.factory_release_phase(p_order_id uuid, p_phase integer)
returns void language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id); missing text[];
  who text := (select full_name from public.profiles where id = auth.uid());
begin
  if not public.has_table_access('cut_release','update') then
    raise exception 'Só quem tem a permissão do escritório autoriza o corte' using errcode = '42501'; end if;
  if p_phase = 2 then
    if not coalesce((select split_phases from public.factory_sheets where order_id = o.id), false) then raise exception 'Este pedido não está dividido em fases'; end if;
    if not exists(select 1 from public.factory_progress where order_id = o.id and phase = 1 and cut_at is not null) then
      raise exception 'Autorize primeiro o corte da fase 1 (calhas)'; end if;
  elsif p_phase = 1 then
    if o.op_stage is not null and o.op_stage <> 'liberado_corte' then raise exception 'Confirme as medidas e libere o corte no quadro do pedido'; end if;
    perform crm_private.require_entry_for_cut(o, null);
  else raise exception 'Fase inválida'; end if;
  missing := crm_private.os_missing(o.id);
  if cardinality(missing) > 0 then raise exception 'Preencha a OS da fábrica antes de autorizar o corte: %', array_to_string(missing, ', '); end if;
  if exists(select 1 from public.factory_progress where order_id = o.id and phase = p_phase and cut_at is not null) then return; end if;
  insert into public.factory_progress(order_id, phase, company_id, cut_at, cut_by) values (o.id, p_phase, o.company_id, now(), who)
  on conflict (order_id, phase) do update set cut_at = excluded.cut_at, cut_by = excluded.cut_by;
  perform crm_private.factory_log(o.id, o.company_id, p_phase::smallint, 'corte_autorizado', who);
  if p_phase = 1 then perform crm_private.factory_sync_production(o.id, 2); end if;
end $$;

commit;
