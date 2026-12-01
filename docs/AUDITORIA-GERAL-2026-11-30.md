# Auditoria geral do CRM — 30/11/2026

Cinco frentes analisaram o código e o banco: segurança, WhatsApp/Lia, dinheiro, operação e servidor.
Cada achado foi conferido no código antes de ser corrigido. Status: ✅ corrigido neste PR · ⏳ pendente.

## Segurança e acessos
| # | Achado | Status |
|---|---|---|
| S1 | Qualquer funcionário (até instalador) trocava a **chave Pix** das contas de recebimento | ✅ só quem altera o financeiro (admin, gerente, financeiro) |
| S2 | Gerente se promovia a administrador e removia o administrador pela API direta | ✅ trava no banco (`guard_admin_role`) |
| S2b | Histórico (`audit_logs`) podia ser editado/apagado | ✅ sem update/delete |
| S3 | Tabela de preços, pinturas, peças, serviços e tabelas comerciais editáveis por qualquer cargo | ✅ escrita só com permissão de preços |
| S4 | Matriz de permissões é única para todas as empresas | ✅ cada empresa guarda as próprias mudanças (`company_permissions`) |
| S5 | `link_whatsapp_lid` liberada a qualquer usuário (desvio de conversas) | ✅ só gerência pela tela |
| S6 | `record_whatsapp_connection_event` gravava em qualquer empresa | ✅ só o servidor |
| S7 | Funcionário desativado mantinha o cargo e a sessão | ✅ `has_role` confere status ativo e o login é bloqueado ao desativar |
| S8 | `lia_status_center` ignora isolamento por número | ✅ exige acesso ao Atendimento e filtra pelos números da pessoa |
| S9 | Login sem limite de tentativas próprio | ✅ 5 senhas erradas por e-mail / 30 por IP em 15 min |
| S10 | PDF guardado do orçamento legível por qualquer cargo | ✅ só quem vê orçamentos |

## Dinheiro
| # | Achado | Status |
|---|---|---|
| M1 | "Desfazer baixa" da Lia interna deixava a conta "paga" sem pagamento | ✅ usa `reverse_payment`; compra paga não é cancelada |
| M2 | Editar compra/venda manual apaga juros/desconto da conta | ✅ |
| M3 | Material recebido em compra cancelada entrava no estoque e reativava a compra | ✅ recusado |
| M4 | Conta cancelada aceitava baixa | ✅ recusado |
| M5 | Venda quitada com desconto fica "parcialmente pago" | ✅ situação segue as contas; "Em aberto" da venda vem das contas |
| M6 | Estorno de baixa com crédito (pago a mais) deixa saída no caixa | ✅ valor volta à conta; recusa se o crédito já foi usado |
| M7 | Devolução de compra paga conta o custo duas vezes no DRE/obra | ✅ conta baixa pelo valor devolvido |
| M8 | Diálogo de baixa usa "hoje" como vencimento das parcelas | ✅ usa o vencimento da conta |
| M9 | `/baixa` da Lia zerava juros/desconto e refazia o parcelamento | ✅ mantém os da conta |
| M10 | Atendimento e Pix liam "1.500" como R$ 1,50 | ✅ `parseBRNumber` |
| M12 | Item de compra negativo pela API | ✅ trava no banco |
| M11, M13, M14 | Arredondamento na devolução parcial, saldo de estoque concorrente, baixa + conta em duas chamadas | ✅ |

## WhatsApp e Lia
| # | Achado | Status |
|---|---|---|
| W1 | Comando executado aparecia como "falhou… nada foi alterado" quando só a resposta falhava (risco de lançar 2x) | ✅ |
| W2 | Corrigir e dizer "sim" ao mesmo tempo podia lançar duas vezes | ✅ correção só em pedido pendente |
| W3 | `/desfazer` dizia "desfeito" sem desfazer; `/editar` criava conta em dobro quando a conta já tinha sido paga pela tela | ✅ avisa e não altera |
| W4 | = M1 | ✅ |
| W5 | Sincronização automática criava conversa nova já pausada (a Lia nunca atendia o lead) | ✅ |
| W6 | Número estrangeiro (+47) passava como DDD 47 nos comandos financeiros | ✅ só números do Brasil |
| W7 | Respostas de `/saldo`, `/extrato` ficam visíveis no Atendimento | ✅ grava só um aviso; registro dos comandos só para o financeiro |
| W8 | Recibo e aviso de instalação podem cair em conversa duplicada (com/sem 9) | ✅ conversa achada com e sem o 9; aviso sai pelo número principal |
| W9 | Lia fazia triagem no dono/financeiro ("bom dia") | ✅ |
| W10 | Vídeo-recado, vários contatos, enquete e localização ao vivo somem | ✅ aparecem com rótulo; tipo desconhecido vira "mensagem não suportada" |
| W11 | Sem limite de respostas por conversa (robô x robô) | ✅ 15 por contato por dia, depois passa para a equipe |
| W12 | "Não tenho interesse" não parava a triagem | ✅ |
| W13 | Gravação da mensagem e contador não atômicos | ✅ reenvio completa a contagem que faltou |

## Operação
| # | Achado | Status |
|---|---|---|
| O1 | Pós-venda e custos do pedido falhavam com mais de um funcionário ("Empresa não identificada") | ✅ |
| O2 | Agenda (computador) cancelava o que já estava concluído, sem confirmação | ✅ trava no servidor + confirmação |
| O3 | Instalação cancelada pela Agenda ficava `cancelado` (o resto usa `cancelada`) | ✅ código e registros antigos |
| O4 | Concluir/cancelar a visita de um Serviço pela Agenda sumia com o serviço do quadro | ✅ manda para a tela do Serviço |
| O5 | Arrastar serviço no quadro volta o status para "visita agendada" | ✅ reagendar mantém o status |
| O6 | Reverter aprovação com serviço/saída de equipe mostrava erro técnico | ✅ mensagem clara |
| O7 | Erros da Agenda apareciam genéricos | ✅ |
| O8 | Concluir instalação pela Agenda não avisa o cliente / pela tela não grava a hora | ✅ |
| O9 | Cartão movido mostra equipe do dia antigo | ✅ |

## Servidor (VPS)
| # | Achado | Status |
|---|---|---|
| I1 | **Equipes e veículos e Rastreamento recusavam todo envio em produção** (origem `0.0.0.0:3000` atrás do Caddy); PDF sob demanda e webhook montavam endereço errado | ✅ |
| I2 | Uma falha ao abrir o Chromium travava todos os PDFs e recibos até reiniciar | ✅ |
| I3 | `main` vai para produção sem esperar o CI e sem volta automática | ✅ VPS segue a branch `producao` (só anda com CI verde) e volta sozinha se a versão não subir — copiar `atualizar.sh` para a VPS |
| I4 | Build que falha não é tentado de novo | ✅ no `atualizar.sh` do repositório (copiar para a VPS) |
| I5 | Smoke test sempre vermelho (senha do usuário de teste) | ⏳ **você**: trocar os secrets `SMOKE_TEST_*` no GitHub |
| I6 | Agendador do banco chamava o endereço sslip.io | ✅ passa para crm.bielenki.com.br |
| I7 | Chromium sem limite de abas simultâneas | ✅ no máximo 2 PDFs ao mesmo tempo; `init: true` no compose |
| I8 | Agendador pode rodar duas vezes ao mesmo tempo | ✅ uma rodada por vez |
| I9 | Logs do Docker sem limite | ✅ no compose do repositório (copiar para a VPS) |
| I10 | Publicação cortava respostas da Lia em andamento | ✅ `stop_grace_period: 60s` (copiar para a VPS) |
| I11 | Endereço da Vercel no push | ✅ |
| I12 | `instalar.sh` incompleto | ✅ domínio próprio, `chmod 600 .env`, timer ligado |
| I13 | Imagem grande e rodando como root | ⏳ tentado em 01/12 e **desfeito**: a imagem sem root/sem dependências de desenvolvimento não subiu na VPS (502 por ~30 min). Só refazer testando o build na própria VPS, com o `atualizar.sh` novo (que volta sozinho) já instalado |
| I14 | Sem páginas de erro globais | ✅ |

### Para aplicar na VPS (manual)
`deploy/vps/docker-compose.yml` e `deploy/vps/atualizar.sh` ficam em `/opt/crm-bielenki` como cópia:
```
cp /opt/crm-bielenki/app/deploy/vps/{atualizar.sh,docker-compose.yml} /opt/crm-bielenki/
cd /opt/crm-bielenki && docker compose up -d crm
```

### Também corrigido (pedido de 01/12)
- Orçamento impresso mostra o **bairro** do cliente.
