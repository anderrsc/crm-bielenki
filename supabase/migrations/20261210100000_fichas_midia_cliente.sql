-- Fichas de visita e conferência: fotos e vídeos também no cadastro do cliente
-- (antes da venda não há pedido onde guardar). Usa a mesma tabela e o mesmo
-- armazenamento da OS; o QR da equipe continua filtrando por pedido ou serviço.
begin;

alter table public.os_media add column if not exists client_id uuid references public.clients(id) on delete cascade;
create index if not exists os_media_client on public.os_media(client_id);

alter table public.os_media drop constraint if exists os_media_check;
alter table public.os_media drop constraint if exists os_media_um_dono;
alter table public.os_media add constraint os_media_um_dono check (num_nonnulls(order_id, service_id, client_id) = 1);

drop policy if exists os_media_select on public.os_media;
create policy os_media_select on public.os_media for select to authenticated
  using (company_id = (select public.current_company_id())
    and ((order_id is not null and (select public.has_table_access('orders','select')))
      or (service_id is not null and (select public.has_table_access('service_orders','select')))
      or (client_id is not null and (select public.has_table_access('clients','select')))));

drop policy if exists os_media_insert on public.os_media;
create policy os_media_insert on public.os_media for insert to authenticated
  with check (company_id = (select public.current_company_id()) and (select public.os_is_office())
    and file_path like company_id::text || '/' || coalesce(order_id, service_id, client_id)::text || '/%'
    and (order_id is null or exists(select 1 from public.orders o where o.id = order_id and o.company_id = os_media.company_id))
    and (service_id is null or exists(select 1 from public.service_orders s where s.id = service_id and s.company_id = os_media.company_id))
    and (client_id is null or exists(select 1 from public.clients c where c.id = client_id and c.company_id = os_media.company_id)));

drop policy if exists os_media_files_select on storage.objects;
create policy os_media_files_select on storage.objects for select to authenticated
  using (bucket_id = 'os-media' and (storage.foldername(name))[1] = (select public.current_company_id())::text
    and ((select public.has_table_access('orders','select')) or (select public.has_table_access('service_orders','select')) or (select public.has_table_access('clients','select'))));

commit;
