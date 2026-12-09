-- PDF também nos arquivos anexados às fichas e às OS (aparecem no QR). Pode ser rodada mais de uma vez.
-- Antes só entravam foto e vídeo: a tabela e o armazenamento recusavam o PDF.
begin;
set local client_min_messages = warning;

alter table public.os_media drop constraint if exists os_media_content_type_check;
alter table public.os_media add constraint os_media_content_type_check
  check (content_type ~ '^(image|video)/' or content_type = 'application/pdf');

update storage.buckets
  set allowed_mime_types = array['image/jpeg','image/png','image/webp','image/heic','video/mp4','video/quicktime','video/webm','video/3gpp','application/pdf']
  where id = 'os-media';

commit;
