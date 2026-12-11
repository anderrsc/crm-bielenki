# Catálogo de contadores (QA-016)

Cada número do painel tem uma definição única, uma fonte e uma lista que mostra a mesma quantidade.

| Contador | Definição | Fonte | Lista |
|---|---|---|---|
| Orçamentos pendentes | `quotes.status` fora de aprovado, recusado, cancelado, perdido | `dashboard_executivo().orcamentos_pendentes` | `/orcamentos?status=pendentes` |
| Pedidos ativos / por etapa | pedidos não cancelados nem finalizados, etapa da `v_order_overview` | `order_etapa_counts()` | `/pedidos?grupo=` |
| Em produção | pedidos com etapa `Produção:*` | `dashboard_executivo().em_producao` | `/pedidos?grupo=producao` |
| Funil do mês | coorte: leads do mês e o que aconteceu com eles | `dashboard_executivo().funil_*` | — |
| Conversas do Atendimento | conversas WhatsApp com mensagem | `loadInbox().total` | lista do Atendimento (mostra aviso se houver mais que as 300 mais recentes) |

Regra: nenhum total pode ser cortado sem aviso na tela.
