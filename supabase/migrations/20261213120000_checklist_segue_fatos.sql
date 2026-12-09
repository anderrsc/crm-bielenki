-- Checklist de calhas segue a produção (09/12/2026). Pode ser rodada mais de uma vez.
-- Antes, qualquer pessoa podia marcar à mão "Chapa separada", "Instalação realizada", "Pós-venda" ou "Pedido finalizado"
-- sem a produção ter chegado lá: o pedido aparecia pronto e a produção seguia na dobra.
-- Agora cada etapa que a produção ou a instalação confirmam só fica concluída quando o fato existe
-- (o checklist marca sozinho), e o pós-venda e o fechamento esperam as etapas anteriores.
begin;
set local client_min_messages = warning;

-- Títulos que o sistema já sabe que aconteceram, tirados dos registros (financeiro, medidas, produção, instalação, retirada).
create or replace function crm_private.checklist_fact_titles(p_order uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare o public.orders; s public.sales; po record; v_titles text[] := array['Orçamento aprovado'];
  v_install boolean; v_pickup boolean;
begin
  select * into o from public.orders where id = p_order;
  if o.id is null then return '{}'; end if;
  select * into s from public.sales where id = o.sale_id;
  v_pickup := exists(select 1 from public.sale_types st where st.id = o.sale_type_id and st.requires_installation = false);
  select x.flow_type, x.current_step, x.status, x.closed_by_order_from into po from public.production_orders x
    where x.order_id = o.id and x.status <> 'cancelado' and x.flow_type <> 'esquadrias' order by x.created_at desc limit 1;
  if s.paid_amount > 0 then v_titles := v_titles || array['Entrada recebida']; end if;
  if s.financial_status = 'pago' then v_titles := v_titles || array['Cobrança final','Pagamento recebido']; end if;
  if o.op_stage = 'liberado_corte' or (o.op_stage is null and po.current_step >= 2) then v_titles := v_titles || array['Medidas conferidas']; end if;
  if po.current_step >= 3 then v_titles := v_titles || array['Chapa separada']; end if;
  if po.current_step >= 4 then v_titles := v_titles || array['Calhas dobradas','Dobra realizada']; end if;
  v_install := o.installation_status = 'concluida' or coalesce(po.current_step >= 7, false);
  if v_install or o.installation_status in ('agendada','em_andamento') or coalesce(po.current_step >= 6, false)
    or exists(select 1 from public.operational_events e where e.order_id = o.id and e.event_type = 'instalacao' and e.status <> 'cancelado') then
    v_titles := v_titles || array['Instalação agendada'];
  end if;
  if v_install then v_titles := v_titles || array['Instalação realizada']; end if;
  -- Retirada na empresa: quem confirma é o registro de retirada (OS por QR), que grava a instalação como concluída.
  if v_pickup and o.installation_status = 'concluida' then v_titles := v_titles || array['Produto retirado pelo cliente']; end if;
  if po.status = 'finalizado' and po.closed_by_order_from is null then v_titles := v_titles || array['Pós-venda realizado']; end if;
  return v_titles;
end $$;
revoke all on function crm_private.checklist_fact_titles(uuid) from public, anon, authenticated;

-- Marca sozinho o que o sistema já sabe. Só marca, nunca desmarca, não mexe em pedido encerrado e nunca marca
-- o que faria o pedido fechar sozinho. Vale para pedidos de calhas; esquadrias, fachadas e portões têm fluxo próprio.
create or replace function crm_private.sync_order_checklist(p_order uuid) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders; v_titles text[];
begin
  select * into o from public.orders where id = p_order;
  if o.id is null or o.operational_status in ('finalizado','cancelado')
    or not exists(select 1 from public.sale_types st where st.id = o.sale_type_id and st.name ilike '%calha%') then return; end if;
  v_titles := crm_private.checklist_fact_titles(o.id);
  -- Sobrando nenhuma etapa obrigatória, o pedido fecharia sozinho: deixa para uma pessoa.
  if not exists(select 1 from public.order_checklist_items i where i.order_id = o.id and i.required and i.status <> 'concluido' and not (i.title = any(v_titles))) then
    return;
  end if;
  update public.order_checklist_items set status = 'concluido', completed_at = now()
    where order_id = o.id and status <> 'concluido' and title = any(v_titles);
end $$;
revoke all on function crm_private.sync_order_checklist(uuid) from public, anon, authenticated;

-- Trava: concluir à mão só vale quando o registro de origem concorda.
create or replace function crm_private.order_checklist_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_owned text[] := array['Chapa separada','Calhas dobradas','Instalação agendada','Instalação realizada','Produto retirado pelo cliente'];
begin
  if new.status::text <> 'concluido' or old.status::text = 'concluido' then return new; end if;
  -- Só pedidos de calhas com produção; os demais tipos têm fluxo próprio.
  if not exists(select 1 from public.orders o join public.sale_types st on st.id = o.sale_type_id
      where o.id = new.order_id and st.name ilike '%calha%')
    or not exists(select 1 from public.production_orders x where x.order_id = new.order_id and x.status <> 'cancelado' and x.flow_type <> 'esquadrias') then
    return new;
  end if;
  if new.title = any(v_owned) and not (new.title = any(crm_private.checklist_fact_titles(new.order_id))) then
    raise exception '"%" acompanha a Produção: conclua a etapa correspondente em Produção e o checklist marca sozinho.', new.title;
  end if;
  if new.title = 'Pós-venda realizado' and not (new.title = any(crm_private.checklist_fact_titles(new.order_id)))
    and not exists(select 1 from public.order_checklist_items j where j.order_id = new.order_id and j.status::text = 'concluido'
      and j.title in ('Instalação realizada','Produto retirado pelo cliente')) then
    raise exception 'O pós-venda só pode ser marcado depois da instalação (ou da retirada).';
  end if;
  if new.title = 'Pedido finalizado'
    and exists(select 1 from public.order_checklist_items j where j.order_id = new.order_id and j.id <> new.id and j.required and j.status::text <> 'concluido') then
    raise exception 'Conclua as outras etapas do pedido antes de marcar "Pedido finalizado".';
  end if;
  return new;
end $$;
revoke all on function crm_private.order_checklist_guard() from public, anon, authenticated;
drop trigger if exists order_checklist_items_guard on public.order_checklist_items;
create trigger order_checklist_items_guard before update of status on public.order_checklist_items
  for each row execute function crm_private.order_checklist_guard();

-- Reabre o que uma pessoa marcou antes da hora (só etapas marcadas à mão; as automáticas não têm "concluído por").
create or replace function crm_private.checklist_reconcile(p_order uuid default null) returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0; k integer;
  v_owned text[] := array['Chapa separada','Calhas dobradas','Instalação agendada','Instalação realizada','Produto retirado pelo cliente'];
begin
  for r in select o.id from public.orders o
    where (p_order is null or o.id = p_order) and o.operational_status not in ('finalizado','cancelado')
      and exists(select 1 from public.sale_types st where st.id = o.sale_type_id and st.name ilike '%calha%')
      and exists(select 1 from public.production_orders x where x.order_id = o.id and x.status <> 'cancelado' and x.flow_type <> 'esquadrias')
  loop
    update public.order_checklist_items i set status = 'pendente', completed_at = null, completed_by = null
      where i.order_id = r.id and i.status::text = 'concluido' and i.completed_by is not null
        and i.title = any(v_owned) and not (i.title = any(crm_private.checklist_fact_titles(r.id)));
    get diagnostics k = row_count; n := n + k;
    update public.order_checklist_items i set status = 'pendente', completed_at = null, completed_by = null
      where i.order_id = r.id and i.status::text = 'concluido' and i.completed_by is not null and i.title = 'Pós-venda realizado'
        and not (i.title = any(crm_private.checklist_fact_titles(r.id)))
        and not exists(select 1 from public.order_checklist_items j where j.order_id = r.id and j.status::text = 'concluido'
          and j.title in ('Instalação realizada','Produto retirado pelo cliente'));
    get diagnostics k = row_count; n := n + k;
    update public.order_checklist_items i set status = 'pendente', completed_at = null, completed_by = null
      where i.order_id = r.id and i.status::text = 'concluido' and i.completed_by is not null and i.title = 'Pedido finalizado'
        and exists(select 1 from public.order_checklist_items j where j.order_id = r.id and j.id <> i.id and j.required and j.status::text <> 'concluido');
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $$;
revoke all on function crm_private.checklist_reconcile(uuid) from public, anon, authenticated;

do $$ declare n integer;
begin
  n := crm_private.checklist_reconcile(null);
  raise warning 'Checklist: % etapa(s) marcadas antes da hora foram reabertas.', n;
end $$;

commit;
