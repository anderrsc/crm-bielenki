-- /avisar da Lia: "null: Cliente sem WhatsApp válido no cadastro".
-- A função era "select (os_claim(...)).*", que o Postgres executa uma vez para CADA coluna:
-- a primeira reservava a mensagem e as outras já não achavam ela livre, voltando nome e
-- telefone vazios. Agora reserva uma vez só. Pode ser rodada mais de uma vez.
create or replace function public.os_lia_claim_message(p_company uuid, p_profile uuid, p_id uuid) returns public.os_messages
language plpgsql security definer set search_path = public as $$
begin
  return crm_private.os_claim(p_id, p_company, p_profile, null);
end $$;
revoke all on function public.os_lia_claim_message(uuid,uuid,uuid) from public, anon, authenticated;
grant execute on function public.os_lia_claim_message(uuid,uuid,uuid) to service_role;

-- Mensagens que ficaram presas em "enviando" por causa disso voltam para tentar de novo.
update public.os_messages set status = 'falhou', error = coalesce(error, 'Envio interrompido: tente de novo.')
 where status = 'enviando' and claimed_at < now() - interval '10 minutes';
