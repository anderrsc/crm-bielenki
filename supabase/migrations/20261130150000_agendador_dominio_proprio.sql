-- Auditoria geral de 30/11/2026: o agendador do banco (1 min) passa a chamar o domínio próprio
-- em vez do endereço sslip.io (DNS de terceiros). Só troca se ainda estiver no endereço provisório.
update public.crm_operations_config
   set site_url = 'https://crm.bielenki.com.br'
 where site_url ilike '%sslip.io%';
