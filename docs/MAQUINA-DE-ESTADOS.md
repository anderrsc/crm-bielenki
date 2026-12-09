# Máquina de estados do fluxo (CRM-003)

Status: **proposta APROVADA pelo dono em 08/12/2026.** Este documento não muda o sistema por si; o CRM-004 implementa o serviço único de transição seguindo-o.

## 0. Decisões do dono (08/12/2026)

1. O pedido segue a **linha principal** da seção 2.2 (7 estados).
2. **"Pronto"** (produzido, antes de instalar) entra como estado.
3. Instalação reagendada: o pedido **volta de "em instalação" para "pronto"**.
4. Cancelamento: o vendedor cancela até "em produção"; **depois disso só gerente ou administrador**, com motivo. (Item 4 não foi respondido de forma expressa; adotei esta regra por seguir o padrão do corte sem entrada. Pode ser revista.)

Observação sobre o histórico: o banco já grava mudanças de linha (quem, quando, valor antigo e novo) em `audit_logs` pelo gatilho `zz_historico`. A tabela única de histórico do passo 1 da seção 3 só é necessária para o **motivo** da transição; o autor e a data já existem.

## 1. O que existe hoje (levantamento de 08/12/2026)

O estado do fluxo está espalhado em colunas de texto livre, sem restrição no banco, e várias telas gravam direto nelas.

| Entidade | Coluna | Valor inicial | Valores encontrados no código e nas migrations |
|---|---|---|---|
| Orçamento (`quotes`) | `status` | `rascunho` | rascunho, pendente, enviado, aprovado, recusado, cancelado |
| Venda (`sales`) | `operational_status` | `novo` | novo, aberto, em_andamento, follow_up, problema, finalizado, cancelado |
| Venda (`sales`) | `financial_status` (enum) | `aguardando_pagamento` | aguardando_pagamento, parcialmente_pago, pago, vencido, cancelado |
| Venda (`sales`) | `production_status`, `installation_status` | `nao_aplicavel` | cópia do estado do pedido (duplicada) |
| Pedido (`orders`) | `operational_status` | `novo` | novo, em_atendimento, aguardando_material, liberado, liberado_corte, em_producao, visita_agendada, conferido, finalizado, cancelado |
| Pedido (`orders`) | `purchase_status` | `nao_solicitado` | nao_solicitado, pedido_enviado_ao_fornecedor, recebido_parcial, recebido_completo |
| Pedido (`orders`) | `production_status` | `nao_liberado` | nao_liberado, liberado, em_producao, concluido |
| Pedido (`orders`) | `installation_status` | `nao_agendada` | nao_agendada, agendada, em_andamento, concluida |
| Ordem de produção (`production_orders`) | `status` | `aguardando_material` | aguardando_material, liberado, em_producao, concluida/concluido/finalizado, cancelada/cancelado |
| Parcela/lançamento (`financial_entries`) | `status` (enum) | `aguardando_pagamento` | aguardando_pagamento, parcialmente_pago, pago, vencido, cancelado (vence_hoje e vencido são calculados na consulta) |
| Checklist do pedido | `status` (enum) | `pendente` | pendente, em_andamento, concluido, bloqueado |

> Observação: o levantamento foi feito por busca no código e nas migrations, não consultando o banco de produção. Antes de migrar valores (passo 2 da seção 3), conferir no banco quais valores existem de fato.

### Problemas encontrados

1. **Nomes diferentes para a mesma coisa:** `cancelado`/`cancelada`, `concluido`/`concluida`/`finalizado`. Quem filtra por um deles perde os outros.
2. **Estado duplicado:** a venda guarda cópia da produção e da instalação do pedido; o checklist guarda mais uma cópia. As três podem divergir.
3. **Texto livre:** nada no banco impede gravar um estado inexistente.
4. **Sem histórico único:** só algumas transições gravam autor, data e motivo (aprovação, corte sem entrada, reversão).

## 2. Proposta: uma fonte de verdade por etapa

Regra geral: **cada etapa tem um único lugar onde o estado é gravado.** O resto é calculado ou exibido (checklist, resumo da venda, dashboard).

### 2.1 Orçamento (`quotes.status`)
`rascunho → enviado → aprovado`; saídas: `recusado`, `cancelado`, `expirado` (por validade).
- `rascunho → enviado`: exige itens válidos.
- `enviado → aprovado`: já protegido por `approve_quote` (travas do CRM-006).
- `aprovado → enviado`: só por reversão com motivo (`revert_quote_approval`).

### 2.2 Pedido (`orders.operational_status`) — a linha principal
`novo → aguardando_material → liberado_producao → em_producao → pronto → em_instalacao → finalizado`; saída lateral: `cancelado`.
- `liberado_producao` e corte: exige entrada recebida, ou justificativa de gerente (CRM-005, já feito).
- `em_producao` e baixa de estoque: na etapa de corte ou separação (decisão do dono, 08/12).
- `finalizado`: exige instalação concluída e saldo financeiro conferido.
- Pedidos já em andamento entram **no estado em que estão**, sem novas travas (decisão do dono).

### 2.3 Ordem de produção (`production_orders.status`)
`aguardando_material → liberado → em_producao → finalizado`; saída: `cancelado`. Vocabulário único: **`finalizado` e `cancelado`** (corrigido em 09/12/2026: é o que o banco de produção e o código atual já usam; `concluida`/`cancelada` nunca foram gravados nas ordens de produção).

### 2.4 Instalação (`orders.installation_status`)
`nao_agendada → agendada → em_andamento → concluida`; saída: `cancelada`.

### 2.5 Financeiro (`financial_entries.status`)
`aguardando_pagamento → parcialmente_pago → pago`; saída: `cancelado`. `vencido` e `vence_hoje` são **calculados** pela data, nunca gravados à mão.

### 2.6 Estados que viram só leitura
`sales.production_status`, `sales.installation_status` e o checklist deixam de ser editados: passam a ser calculados do pedido. A venda mostra o resumo, não guarda cópia.

## 3. Como o CRM-004 usa isto

Uma função única `transition(entidade, ação, motivo)` no banco que: confere a transição permitida, confere as pré-condições, grava o histórico (quem, quando, de→para, motivo) e dispara os efeitos (reserva, baixa, parcelas, tarefa). As telas passam a chamar só essa função. As funções que já existem (`approve_quote`, `order_release_cut`, `factory_release_phase`, `revert_quote_approval`) viram "ações" dela, sem mudar o comportamento.

Ordem de entrega sugerida (cada passo em PR pequeno, sem parar a operação):
1. Tabela de histórico única e leitura dela nas telas.
2. Unificar o vocabulário **dentro de cada entidade** (não entre entidades: `cancelado` e `cancelada` aparecem em dezenas de arquivos de entidades diferentes). Começar pela ordem de produção, conferindo antes no banco de produção quais valores existem.
3. Passar orçamento e pedido pela função de transição.
4. Passar produção, instalação e financeiro.
5. Tornar os campos duplicados da venda e o checklist somente leitura.
6. Restrição no banco (`check`) só depois que nenhuma tela grava fora do serviço.

## 4. Decisões que dependem do dono

1. O pedido deve ter a linha principal acima (7 estados), ou prefere manter as colunas separadas por área (compra, produção, instalação) como hoje?
2. `pronto` (produzido, antes de instalar) entra como estado? Hoje não existe.
3. O que acontece com o pedido quando a instalação é reagendada: volta de `em_instalacao` para `pronto`?
4. Cancelar um pedido em produção: pode em qualquer estado, ou só até `em_producao` (depois exige gerente)?

## 5. Conferência no banco de produção (09/12/2026)

Consulta só de leitura, 64 pedidos (5 de teste) e as ordens de produção existentes:

- `production_orders.status`: só existe **`finalizado`** (29 ordens). Nada a migrar; o passo 2 da seção 3 fica resolvido pela correção da seção 2.3. As listas antigas `not in ('concluido','concluida','finalizado','cancelado')` nas funções são defensivas e inofensivas; não precisam ser reescritas agora.
- `orders.operational_status`: novo 42, finalizado 19, cancelado 3 (os 3 cancelados são de teste).
- `orders.op_stage`: liberado_corte 33, aguardando_decisao 14, aguardando_liberacao_corte 7, aguardando_conferencia 4 e **6 pedidos sem estágio (nulo)**.
- `orders.installation_status`: nao_agendada 60, concluida 4.
- `orders.production_status`: **`nao_liberado` em todos os 64 pedidos**. O app não lê mais esta coluna (só gatilhos antigos e a função `order_stage`); o estágio real vem de `op_stage` e da ordem de produção. É candidata a ficar somente leitura no passo 5 e a sair depois.
- Os 6 pedidos com `op_stage` nulo são pedidos antigos, anteriores ao fluxo de conferência. Pelo combinado, entram no estado em que estão, sem novas travas.
