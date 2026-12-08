-- Mensagens (70 MB): buscas que varriam a empresa inteira.
-- 1. Por id do WhatsApp sem o número (webhook de mídia/áudio, reações, conferência): ~0,4 s cada.
create index if not exists messages_company_external_idx on public.messages (company_id, external_id) where external_id is not null;
-- 2. Últimas mensagens de um número (tela de canais) e saúde dos números.
create index if not exists messages_channel_sent_idx on public.messages (channel_id, sent_at desc);
-- 3. Envios com problema nas últimas 24 h (painel de saúde do WhatsApp).
create index if not exists messages_outbound_problem_idx on public.messages (company_id, sent_at)
  where direction = 'outbound' and delivery_status in ('falhou', 'desconhecido');
