# Relatório de liberação (QA-020) — 2026-12-12

Estado das listas QA-2026-12-10 e CRM-PENDENTES. Em produção = mesclado na `main`; migrations aplicadas pelo workflow manual.

## Entregue e em produção
- QA-001 a 009, QA-010 (aprovação: normalização, "salvar sem aprovar", resumo ao vivo), QA-011 (validação de CPF/CNPJ/telefone, reativar cliente), QA-013 (registro de acesso por QR), QA-014 (tipo da conta de recebimento), QA-015 (privacidade na auditoria), QA-016 (contadores com fonte única), QA-018 (inventário com motivo), QA-019 parcial (leitor do W.Vetro aceita o segundo layout).
- CRM-008, 012, 014 (painel Decisões do dia), 015, 016 (resultado do pedido), 017, 019, 020, 028 (margem por tipo de venda, sem teste nem cancelado).
- Testes de apoio: recibo duplicado, opt-out, flag de teste fora de envios, aprovação idempotente.

## Em andamento
- PR 312 (domingo na agenda), PR 313 (leitor W.Vetro, layout 2) e PR 314 (foco da pesquisa automática): CI verde ou em reexecução; mesclar após o CI.

## Defeitos conhecidos e riscos aceitos
- Teste e2e "pesquisa automática" (estoque) intermitente: perda de foco após atualizar a lista; correção em PR 314.
- QA-017: falta vincular evento da agenda a cliente/pedido reais; o horário divergente da medição gerada por evento não foi reproduzido (nenhuma tela chama `create_measurement_from_client`).
- Webhook do WhatsApp principal grava ~1.400 `webhook_invalid`/dia por endereço configurado fora do CRM; correção na Evolution (responsável: Anderson). O recheck já espaçado em 30 min reduz o ruído.
- Regras de lembrete (`payment_reminder`, `appointment_reminder`) habilitadas com fluxos desativados: revisar.

## Depende de decisão ou dado externo
- Classificar as 8 contas de recebimento (pessoa, fornecedor, banco).
- QA-019: teste de WhatsApp em andamento com cliente comum de número controlado; importar os PDFs do W.Vetro (1931 e 1653) e conferir os totais (R$ 218.453,16 e R$ 7.197,82).
- QA-012, CRM-021/022/023 (desempenho, celular, acessibilidade): precisam medir no navegador.
- CRM-025 (backup/restauração e alerta), CRM-026 (WhatsApp no fluxo), CRM-027 (automações): dependem de infraestrutura/decisão.

## Dados de teste
- 33 rascunhos zerados apagados em 2026-12-12 (aprovado pelo Anderson, conferido antes: rascunho, total 0, sem venda).
- Pedidos e clientes com `is_test` ficam fora de totais, recibos e envios automáticos.

## Critério de liberação
Bloqueadores e altos: sem pendência de código conhecida além das listadas acima. Aprovação da gestão: pendente (Anderson).
