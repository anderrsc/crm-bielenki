-- Massa de teste do ambiente de homologação. Tudo fictício (LGPD): nomes inventados,
-- CNPJ inexistente e telefones com DDD 00 (não existe no Brasil).
-- Pode rodar várias vezes: empresa já semeada é pulada.
-- Pré-requisito: usuários criados no Auth pelo scripts/seed.sh (mesmos e-mails abaixo).
-- Variável do psql: instancia (instância real da Evolution, vai para o canal principal da empresa 1).
select set_config('stg.instancia', :'instancia', false) \gset

do $$
declare
  instancia text := current_setting('stg.instancia');
  emp record; usr record; i int; k int;
  c uuid; adm uuid; u uuid; canal uuid; cli uuid; conv uuid; st uuid; sup uuid; q uuid; s uuid; o uuid;
  fone text; nome text; produto text;
  nomes text[] := array['Ana Souza','Bruno Lima','Carla Mendes','Diego Rocha','Elaine Prado','Fabio Nunes','Gisele Alves','Hugo Farias','Iara Campos','Jonas Teles',
                        'Karen Dias','Leandro Pires','Marta Reis','Nilo Barros','Olga Freitas','Paulo Viana','Quezia Lopes','Rafael Moura','Sonia Braga Teste','Tiago Cunha'];
begin
  for emp in select * from (values
      (1,'Calhas Teste','00.000.001/0001-00','calhas','calhas.example.com','Calha Coletora 0.7mm','calha'),
      (2,'Esquadrias Teste','00.000.002/0001-00','esquadrias','esquadrias.example.com','Janela de correr 2 folhas','esquadria'),
      (3,'Controle','00.000.003/0001-00','outro','controle.example.com','Serviço avulso','servico')
    ) as t(n,nome,cnpj,segmento,dominio,produto,tipo) loop

    select id into adm from auth.users where email = 'admin@'||emp.dominio;
    if adm is null then raise exception 'Usuário admin@% não existe no Auth. Rode scripts/seed.sh (ele cria os usuários antes).', emp.dominio; end if;

    -- Empresa (bootstrap_company cria empresa, perfil do administrador e os padrões)
    select company_id into c from public.profiles where id = adm;
    if c is null then c := public.bootstrap_company(emp.nome, emp.cnpj, adm); end if;
    update public.companies set trade_name = emp.nome, city = 'Cidade Teste', state = 'SC', phone = '55009'||emp.n||'0000000' where id = c and trade_name is distinct from emp.nome;
    perform set_config('request.jwt.claim.sub', adm::text, true);
    perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);

    -- Demais usuários da empresa
    for usr in select * from (values
        (1,'gestor','gerente','Gestor'),(1,'atendente','atendente','Atendente'),(1,'vendedor','vendedor','Vendedor'),(1,'financeiro','financeiro','Financeiro'),
        (2,'gestor','gerente','Gestor'),(2,'atendente','atendente','Atendente'),
        (3,'atendente','atendente','Atendente')
      ) as t(n,login,papel,rotulo) where t.n = emp.n loop
      select id into u from auth.users where email = usr.login||'@'||emp.dominio;
      if u is null then raise exception 'Usuário %@% não existe no Auth. Rode scripts/seed.sh.', usr.login, emp.dominio; end if;
      insert into public.profiles(id, company_id, full_name, email) values (u, c, usr.rotulo||' '||emp.nome, usr.login||'@'||emp.dominio) on conflict (id) do nothing;
      insert into public.user_roles(company_id, profile_id, role) values (c, u, usr.papel::public.app_role) on conflict (profile_id, role) do nothing;
    end loop;

    if exists (select 1 from public.clients where company_id = c and notes = 'seed-test') then
      raise notice 'Empresa % já semeada: pulando.', emp.nome; continue;
    end if;

    -- Números de WhatsApp: 4, 2 e 1. Só o principal da empresa 1 é a instância real pareada.
    for i in 1..(case emp.n when 1 then 4 when 2 then 2 else 1 end) loop
      -- O principal é compartilhado com a equipe; os outros ficam só com o administrador (testa permissão por número).
      insert into public.whatsapp_channels(company_id, name, provider, instance, phone_display, is_default, shared, active, owner_id, created_by)
      values (c, (array['Comercial','Financeiro','Pós-venda','Instalação'])[i], 'evolution',
              case when emp.n = 1 and i = 1 then instancia else 'stg-'||emp.segmento||'-'||i end,
              '(00) 9'||emp.n||'00'||i||'-0000', i = 1, i = 1, true, adm, adm);
    end loop;
    select id into canal from public.whatsapp_channels where company_id = c and is_default and deleted_at is null;
    update public.ai_agent_config set active = false, wpp_provider = 'evolution',
           evolution_instance = case when emp.n = 1 then instancia else null end where company_id = c;

    -- 20 contatos, 10 conversas com mensagens de todos os tipos
    for i in 1..20 loop
      fone := '55009'||emp.n||'000'||lpad(i::text, 4, '0');
      nome := nomes[i]||' ('||emp.segmento||')';
      insert into public.clients(company_id, name, phone, whatsapp, city, state, address, notes)
      values (c, nome, fone, fone, 'Cidade Teste', 'SC', 'Rua Teste, '||i, 'seed-test') returning id into cli;
      if i <= 10 then
        insert into public.conversations(company_id, client_id, channel, channel_id, external_id, phone, contact_name, status, ai_paused, last_message_at, last_inbound_at, last_message_preview, unread_count)
        values (c, cli, 'whatsapp', canal, fone, fone, nome, 'open', true, now() - (i||' hours')::interval, now() - (i||' hours')::interval, '[documento: projeto.pdf]', 1)
        returning id into conv;
        for k in 1..7 loop
          insert into public.messages(company_id, conversation_id, channel_id, direction, author, sender_name, body, media_type, file_name, external_id, delivery_status, sent_at)
          values (c, conv, canal,
            case when k in (2,7) then 'outbound' else 'inbound' end,
            case when k in (2,7) then 'equipe' else 'cliente' end,
            case when k in (2,7) then 'Atendente '||emp.nome else nome end,
            (array['Bom dia, gostaria de um orçamento.','Olá! Claro, pode me passar as medidas?','[áudio]','[foto]','[vídeo]','[documento: projeto.pdf]','Recebido, já retorno com o orçamento.'])[k],
            (array[null,null,'audio/ogg','image/jpeg','video/mp4','application/pdf',null])[k],
            case when k = 6 then 'projeto.pdf' end,
            'seed-'||emp.n||'-'||i||'-'||k,
            case when k in (2,7) then 'delivered' end,
            now() - (i||' hours')::interval - ((8 - k)||' minutes')::interval);
        end loop;
      end if;
    end loop;

    -- Fluxo orçamento → venda → pedido → produção/instalação → financeiro (+ compra e medição)
    select id into cli from public.clients where company_id = c and notes = 'seed-test' order by created_at, name limit 1;
    select id into st from public.sale_types where company_id = c order by (name ilike '%'||left(emp.segmento, 5)||'%') desc, name limit 1;
    insert into public.suppliers(company_id, name, city) values (c, 'Fornecedor Teste '||emp.n, 'Cidade Teste') returning id into sup;

    insert into public.quotes(company_id, quote_number, client_id, sale_type_id, subtotal, valid_until, created_at)
    values (c, 'ORC-STG'||emp.n||'-00001', cli, st, 1500, current_date + 15, now() - interval '2 days') returning id into q;
    insert into public.quote_items(company_id, quote_id, product, description, unit, quantity, unit_price, item_type)
    values (c, q, emp.produto, emp.produto, case when emp.tipo = 'calha' then 'm' else 'un' end, 10, 150, emp.tipo);

    insert into public.sales(company_id, sale_number, client_id, sale_type_id, total) values (c, 'VEN-STG'||emp.n||'-00001', cli, st, 3000) returning id into s;
    select id into o from public.orders where sale_id = s;
    if o is null then
      insert into public.orders(company_id, order_number, sale_id, client_id, sale_type_id) values (c, 'PED-STG'||emp.n||'-00001', s, cli, st) returning id into o;
    end if;
    insert into public.production_orders(company_id, production_number, order_id, status, planned_end) values (c, 'PROD-STG'||emp.n||'-00001', o, 'em_producao', current_date + 3);
    insert into public.installations(company_id, order_id, scheduled_at, status, address) values (c, o, now() + interval '3 days', 'agendada', 'Rua Teste, 1');
    insert into public.purchase_orders(company_id, order_number, supplier_id, status, total, expected_at) values (c, 'COMP-STG'||emp.n||'-00001', sup, 'pedido_realizado', 800, current_date + 2);

    -- Entrada de 50% + 2 parcelas (cenário do QA-001) e uma conta a pagar
    insert into public.financial_entries(company_id, entry_type, origin, client_id, description, total_amount, due_date) values
      (c, 'receber', 'manual', cli, 'Entrada 50% (seed)', 1500, current_date),
      (c, 'receber', 'manual', cli, 'Parcela 1/2 (seed)', 750, current_date + 30),
      (c, 'receber', 'manual', cli, 'Parcela 2/2 (seed)', 750, current_date + 60);
    insert into public.financial_entries(company_id, entry_type, origin, supplier_id, description, total_amount, due_date)
    values (c, 'pagar', 'manual', sup, 'Boleto fornecedor (seed)', 500, current_date + 10);
    insert into public.measurements(company_id, measurement_number, client_id, status) values (c, 'MED-STG'||emp.n||'-00001', cli, 'agendado');

    raise notice 'Empresa % semeada (%).', emp.nome, c;
  end loop;
end $$;

select c.name as empresa,
  (select count(*) from public.profiles p where p.company_id = c.id) as usuarios,
  (select count(*) from public.whatsapp_channels w where w.company_id = c.id and w.deleted_at is null) as numeros,
  (select count(*) from public.clients x where x.company_id = c.id) as contatos,
  (select count(*) from public.conversations x where x.company_id = c.id) as conversas,
  (select count(*) from public.messages x where x.company_id = c.id) as mensagens,
  (select count(*) from public.quotes x where x.company_id = c.id) as orcamentos,
  (select count(*) from public.financial_entries x where x.company_id = c.id) as financeiro
from public.companies c order by c.created_at;
