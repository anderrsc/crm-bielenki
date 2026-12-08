-- /avisar ... com nome de Jeferson: a Lia envia o texto com o nome trocado na saudação.
-- Mesma reserva (uma vez só), agora aceitando o texto editado. Pode ser rodada mais de uma vez.
drop function if exists public.os_lia_claim_message(uuid, uuid, uuid);
create or replace function public.os_lia_claim_message(p_company uuid, p_profile uuid, p_id uuid, p_body text default null) returns public.os_messages
language plpgsql security definer set search_path = public as $$
begin
  return crm_private.os_claim(p_id, p_company, p_profile, p_body);
end $$;
revoke all on function public.os_lia_claim_message(uuid,uuid,uuid,text) from public, anon, authenticated;
grant execute on function public.os_lia_claim_message(uuid,uuid,uuid,text) to service_role;
