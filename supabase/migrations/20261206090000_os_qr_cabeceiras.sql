-- Cabeceira por calha: o texto das cabeceiras passa a guardar uma parte por calha, então o limite sobe de 300 para 1000.
create or replace function public.save_factory_sheet(p_order_id uuid, p_data jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare o public.orders := crm_private.order_for_operation(p_order_id);
  t text := ''; split boolean := coalesce((p_data->>'split_phases')::boolean, false);
  color uuid := nullif(p_data->>'paint_color_id','')::uuid;
  conductors jsonb := coalesce(p_data->'conductors', '[]');
begin
  if color is not null and not exists(select 1 from public.paint_colors where id = color and company_id = o.company_id) then raise exception 'Cor inválida'; end if;
  if jsonb_typeof(conductors) <> 'array' or jsonb_array_length(conductors) > 40 then raise exception 'Lista de condutores inválida'; end if;
  if split and not exists(select 1 from public.order_items where order_id = o.id and product ilike '%platibanda%') then
    raise exception 'A divisão em fases é só para pedidos com calha platibanda'; end if;
  if not split and exists(select 1 from public.factory_progress where order_id = o.id and phase = 2) then
    raise exception 'A fase 2 já começou: não dá para juntar as fases'; end if;
  insert into public.factory_sheets as s(order_id, company_id, split_phases, pickup, needs_paint, support_type, screws, paint_color_id, paint_notes, headcaps, chimney, special_notes, conductors, updated_at, updated_by)
  values (o.id, o.company_id, split, coalesce((p_data->>'pickup')::boolean, false), (p_data->>'needs_paint')::boolean,
    nullif(p_data->>'support_type',''), nullif(p_data->>'screws',''), color,
    nullif(left(btrim(coalesce(p_data->>'paint_notes', t)), 300), ''), nullif(left(btrim(coalesce(p_data->>'headcaps', t)), 1000), ''),
    nullif(left(btrim(coalesce(p_data->>'chimney', t)), 300), ''), nullif(left(btrim(coalesce(p_data->>'special_notes', t)), 1000), ''),
    conductors, now(), auth.uid())
  on conflict (order_id) do update set split_phases = excluded.split_phases, pickup = excluded.pickup, needs_paint = excluded.needs_paint,
    support_type = excluded.support_type, screws = excluded.screws, paint_color_id = excluded.paint_color_id, paint_notes = excluded.paint_notes,
    headcaps = excluded.headcaps, chimney = excluded.chimney, special_notes = excluded.special_notes, conductors = excluded.conductors,
    updated_at = now(), updated_by = auth.uid();
  -- Mudança depois do corte autorizado fica registrada para a fábrica ver.
  if exists(select 1 from public.factory_progress where order_id = o.id and cut_at is not null) then
    perform crm_private.factory_log(o.id, o.company_id, 1::smallint, 'os_alterada', (select full_name from public.profiles where id = auth.uid()));
  end if;
end $$;
