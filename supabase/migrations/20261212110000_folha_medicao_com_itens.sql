-- Folha de medida (QR sem login): além do endereço e dos dados da medição, mostra
-- o que foi vendido (itens do orçamento do pedido, sem valores) e as fotos/vídeos do pedido.
begin;

create or replace function public.sheet_qr_open(p_token text, p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare l public.sheet_qr_links; who text := regexp_replace(btrim(coalesce(p_name,'')), '\s+', ' ', 'g'); o uuid; mq uuid; mo uuid; mqt uuid; msale uuid;
begin
  if length(who) < 2 or length(who) > 60 then raise exception 'NOME_INVALIDO'; end if;
  select * into l from public.sheet_qr_links where token = p_token and revoked_at is null and expires_at > now();
  if l.id is null then raise exception 'LINK_INVALIDO'; end if;
  if not exists(select 1 from public.sheet_qr_views v where v.link_id = l.id and v.viewer = who and v.created_at > now() - interval '1 hour') then
    insert into public.sheet_qr_views(company_id, link_id, viewer) values (l.company_id, l.id, who);
  end if;
  if l.measurement_id is not null then
    -- A folha de medida também mostra o que foi vendido (itens sem valores) e as fotos/vídeos do pedido.
    select m.quote_id, m.order_id into mq, mo from public.measurements m where m.id = l.measurement_id and m.company_id = l.company_id;
    select ord.sale_id into msale from public.orders ord where ord.id = mo and ord.company_id = l.company_id;
    mqt := coalesce(mq, (select q.id from public.quotes q where q.sale_id = msale and q.company_id = l.company_id order by q.created_at desc limit 1));
    return (select jsonb_build_object(
      'client', jsonb_build_object('name', b.client_name, 'phone', b.phone, 'address', b.address, 'neighborhood', b.neighborhood, 'city', b.city, 'state', null),
      'measure', jsonb_build_object('id', b.id, 'number', b.measurement_number, 'scheduled_at', b.scheduled_at, 'responsible', b.responsible_name,
        'service_kind', b.service_kind, 'service_type', b.service_type, 'notes', b.notes, 'order_number', b.order_number),
      'sale_number', (select s.sale_number from public.sales s where s.id = msale),
      'items', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'description', i.description, 'unit', i.unit, 'quantity', i.quantity, 'item_type', i.item_type))
        from public.quote_items i where i.quote_id = mqt and i.company_id = l.company_id), '[]'),
      'is_gutter', exists(select 1 from public.gutter_quotes g where g.quote_id = mqt and g.company_id = l.company_id),
      'gutter', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'thickness', i.thickness, 'cut', i.cut, 'color', i.color, 'quantity', i.quantity, 'meters', i.meters))
        from public.gutter_quotes g join public.gutter_quote_items i on i.gutter_quote_id = g.id where g.quote_id = mqt and g.company_id = l.company_id), '[]'),
      'media', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'path', x.file_path, 'name', x.original_name, 'type', x.content_type) order by x.created_at)
        from public.os_media x where x.company_id = l.company_id and x.order_id = mo), '[]'),
      'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.file_path, 'name', p.original_name) order by p.created_at)
        from public.measurement_photos p where p.measurement_id = l.measurement_id and p.company_id = l.company_id), '[]'))
      from public.v_measurements_board b where b.id = l.measurement_id and b.company_id = l.company_id);
  end if;
  select id into o from public.orders where sale_id = l.sale_id and company_id = l.company_id limit 1;
  return jsonb_build_object(
    'client', (select jsonb_build_object('name', c.name, 'phone', c.phone, 'address', c.address, 'neighborhood', c.neighborhood, 'city', c.city, 'state', c.state) from public.clients c where c.id = l.client_id),
    'sale_number', (select s.sale_number from public.sales s where s.id = l.sale_id),
    'items', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'description', i.description, 'unit', i.unit, 'quantity', i.quantity, 'item_type', i.item_type))
      from public.quote_items i where i.quote_id = l.quote_id), '[]'),
    'is_gutter', exists(select 1 from public.gutter_quotes g where g.quote_id = l.quote_id),
    'gutter', coalesce((select jsonb_agg(jsonb_build_object('product', i.product, 'thickness', i.thickness, 'cut', i.cut, 'color', i.color, 'quantity', i.quantity, 'meters', i.meters))
      from public.gutter_quotes g join public.gutter_quote_items i on i.gutter_quote_id = g.id where g.quote_id = l.quote_id), '[]'),
    'media', coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'path', m.file_path, 'name', m.original_name, 'type', m.content_type) order by m.created_at)
      from public.os_media m where m.company_id = l.company_id and (m.client_id = l.client_id or m.order_id = o)), '[]'),
    'photos', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'path', p.file_path, 'name', p.original_name) order by p.created_at)
      from public.measurement_photos p join public.measurements m on m.id = p.measurement_id where m.client_id = l.client_id and p.company_id = l.company_id), '[]'));
end $$;

revoke all on function public.sheet_qr_open(text,text) from public, anon, authenticated;
grant execute on function public.sheet_qr_open(text,text) to service_role;

commit;
