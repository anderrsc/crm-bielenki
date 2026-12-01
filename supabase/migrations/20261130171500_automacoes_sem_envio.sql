-- Fluxos de /automacoes: o CRM ainda não tem quem execute a fila. Desativa os fluxos,
-- para de registrar execuções e cancela as pendentes, para nada sair atrasado no futuro.

create or replace function public.trigger_workflow_event(p_company_id uuid, p_trigger_type text, p_trigger_data jsonb)
returns integer language plpgsql security definer set search_path=public as $$
begin
  -- Sem motor de envio: nada é registrado. Quem implementar o envio recria o registro aqui.
  return 0;
end $$;
revoke all on function public.trigger_workflow_event(uuid,text,jsonb) from public, anon, authenticated;

update public.workflows set status = 'inativo', updated_at = now() where status = 'ativo';

update public.workflow_executions
   set status = 'cancelado', completed_at = now(),
       error_message = 'Cancelada sem envio: o CRM ainda não executa fluxos.'
 where status in ('pendente', 'executando');
