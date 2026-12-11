begin;
-- QA-018: ajuste de inventário com motivo, saldo anterior e novo gravados no histórico do material.
create or replace function public.stock_inventory_adjust(p_material uuid, p_location uuid, p_counted numeric, p_reason text)
returns numeric language plpgsql security definer set search_path = pg_catalog, public as $$
declare c uuid := public.current_company_id(); mt public.materials; loc public.stock_locations; v_before numeric; v_delta numeric; motivo text := btrim(coalesce(p_reason, ''));
begin
  perform public.require_table_access('stock_movements', 'update');
  select * into mt from public.materials where id = p_material and company_id = c;
  if mt.id is null then raise exception 'Material não encontrado'; end if;
  select * into loc from public.stock_locations where id = p_location and company_id = c;
  if loc.id is null then raise exception 'Local de estoque não encontrado'; end if;
  if p_counted is null or p_counted < 0 then raise exception 'Informe a quantidade contada (zero ou mais)'; end if;
  if length(motivo) < 5 then raise exception 'Informe o motivo do ajuste (pelo menos 5 letras)'; end if;
  perform pg_advisory_xact_lock(hashtext('estoque:' || mt.id || ':' || loc.id));
  select coalesce(sum(case when s.movement_type in ('entrada', 'devolucao', 'ajuste') then s.quantity else -abs(s.quantity) end), 0) into v_before
    from public.stock_movements s where s.material_id = mt.id and s.location_id = loc.id;
  v_delta := round(p_counted, 3) - round(v_before, 3);
  if v_delta = 0 then raise exception 'A contagem é igual ao saldo atual (% %)', trim_scale(round(v_before, 3)), mt.unit; end if;
  insert into public.stock_movements(company_id, material_id, location_id, movement_type, quantity, notes, created_by)
  values (c, mt.id, loc.id, 'ajuste', v_delta,
          left('Inventário em ' || loc.name || ': saldo de ' || trim_scale(round(v_before, 3)) || ' para ' || trim_scale(round(p_counted, 3)) || ' ' || mt.unit || '. Motivo: ' || motivo, 500), auth.uid());
  return v_delta;
end $$;
revoke all on function public.stock_inventory_adjust(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.stock_inventory_adjust(uuid, uuid, numeric, text) to authenticated;
commit;
