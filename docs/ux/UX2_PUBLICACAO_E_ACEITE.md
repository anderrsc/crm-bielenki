# UX 2.0 — entrega incremental e publicação

Produção atual: https://crm.bielenki.com.br (VPS Hospede Aqui, Docker Compose/Caddy).
O fluxo oficial é main → CI verde → branch producao → atualização automática na VPS. Vercel não é a hospedagem atual. Não forçar a main diretamente.

## Alterações e aceite
- Checklist manual conclui apenas a etapa escolhida, valida status corrente e identifica executor e responsável.
- Entrada e pagamento final não são marcados pelo checklist. Confirmar baixa pelo Financeiro e testar estorno; esta entrega não reconcilia registros históricos incorretos.
- Venda: próxima ação e documentos recolhíveis, consultas independentes em paralelo.
- Mobile: rodapé em duas linhas, posição da Lia e atalho de busca, preservar rascunhos e testar teclado iOS.
- Avisos de produção: transições internas e finalização QR geram evento por pedido, fase, tipo e número ativo. QR não anuncia dobra pendente quando já conferida. Retirada tem texto próprio.
- Cada evento gera uma linha por contato cadastrado; o agendador existente tenta um envio por rodada, em paralelo com as demais operações. Não é confirmação de entrega ou leitura, apenas aceite do provedor. Limite de 4 tentativas em recusas; timeout/5xx ou processo interrompido vira unknown, sem repetição automática.
- Não há reenvio de eventos históricos. O painel de acompanhamento (PR #244) apresenta a situação dos avisos na configuração da equipe da fábrica; não reenvia nem modifica a fila.

## Banco
A migration 20261211120000_ux_operational_alerts.sql precisa ser aplicada após as anteriores, pelo processo de migrações aprovado, antes da publicação do código que consome a fila. Ela cria RLS, revoga acesso de anon/authenticated e usa a service role no agendador. Não aplicar direto na produção sem CI e validação em ambiente isolado. O script da VPS compila o app e verifica /login, mas não substitui essa etapa do banco.

## Verificação
- npm run typecheck; npm run test:unit; npm run test:full; npm run build.
- Testar Safari real (320–430px, teclado, rolagem, autosave), Chrome Android, desktop.
- Validar pedido dividido, sem pintura, com pintura, retirada, QR repetido, destinatário removido e esquadrias.
- Validar que o provedor fora do ar não impede a ação operacional e que a fila volta a progredir.
- Conferir apenas contagens de estados no ambiente autorizado: select state,count(*) from public.production_whatsapp_outbox group by state;
- Revisar estados unknown/failed em operação; não rearmar unknown sem verificar o envio no provedor.
- Monitorar healthcheck do CRM, agendador e rollback na VPS conforme docs/vps.md.

## Painel de avisos (complemento)
Acesso de administrador/gerente ativo com permissão de consulta de pedidos. As consultas privilegiadas são feitas apenas no servidor, restritas à empresa autenticada. A lista mostra até 15 ocorrências de pedidos acessíveis; os totais são da empresa. O painel não apresenta telefones nem conteúdo de mensagens. Em indisponibilidade da fila, mostra erro em vez de contagem zero. Testar acesso negado, falhas e distinção entre aceite pelo provedor e entrega/leitura. Não há nova migração para este painel.
