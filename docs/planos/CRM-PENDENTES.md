# Tarefas do desenvolvedor — itens CRM ainda pendentes

Origem: `tarefas-desenvolvedor-crm-bielenki.md`.

Regra de ouro: uma etapa tem um único estado, guardado em um único lugar, e todas as telas leem esse estado. Nenhuma tarefa P0 entra no ar sem o teste do fluxo completo (CRM-024) passar com dados de teste fora dos totais.

Já entregues: CRM-001 a 013 e CRM-024. Restos do Sprint 1: unificar o vocabulário dos estados (CRM-003/004) e exclusão em lote dos registros de teste.

## CRM-014 — Dashboard de decisões com números conferíveis (P1, M, depende de CRM-004)
Reduzir a ações do dia: aprovações aguardando, entradas vencidas, produção atrasada, instalações da semana, estoque abaixo do mínimo. Cada indicador com definição, período e clique para a lista filtrada.
Aceite: todo número do dashboard pode ser conferido contando a lista aberta pelo clique.

## CRM-015 — Listas com total real e por status (P1, P)
Mostrar total real e por status; rotular itens da página; expirar/limpar rascunhos vazios R$ 0,00; filtros salvos por usuário.
Aceite: total por status soma o total geral; sem rascunho vazio acumulado.

## CRM-016 — Financeiro por obra e margem do pedido (P1, M, depende de CRM-006)
Centro de custo/obra automático a partir da venda; resultado por pedido (receita, material, mão de obra, instalação, margem); nomenclatura única de referências.
Aceite: abrir um pedido mostra a margem sem planilha paralela.

## CRM-017 — Proteger saldo inicial e contas de caixa (P1, P)
Saldo inicial atrás de permissão e confirmação com histórico; contas de caixa são banco/caixa/maquininha, não pessoas/fornecedores.
Aceite: alterar saldo inicial exige permissão e fica registrado.

## CRM-018 — Clientes sem duplicidade (P1, M)
Validação de telefone, CPF/CNPJ e CEP com endereço; alerta de duplicado por telefone/documento; mesclar mantendo histórico; nome obrigatório no contato WhatsApp; origem do cliente.
Aceite: cadastrar o mesmo telefone duas vezes gera alerta antes de salvar.

## CRM-019 — Responsáveis e auditoria (P1, M, depende de CRM-004)
Separar usuários de sistema/automação das pessoas; etapas-chave exigem responsável; conclusão grava autor/data; histórico legível por registro.
Aceite: qualquer etapa concluída responde quem concluiu e quando em um clique.

## CRM-020 — Checklist em dias úteis e conclusão segura (P1, P, depende de CRM-012)
Prazos do checklist em dias úteis com feriados locais; concluir etapa com efeito pede confirmação e oferece desfazer.
Aceite: clique acidental não avança produção nem baixa estoque sem volta.

## CRM-021 — Performance das listas principais (P2, M)
Medir e otimizar consultas/índices, paginação no servidor com total real, cache de cadastros estáveis.
Aceite: listas principais abrem sem "Carregando" perceptível no uso diário.

## CRM-022 — Mobile para medição, produção e instalação (P2, G, depende de CRM-008)
Fluxos no celular com botões grandes, fotos, assinatura do cliente e offline básico com sincronização; kanban utilizável em tela pequena.
Aceite: instalador conclui instalação e anexa fotos só pelo celular.

## CRM-023 — Acessibilidade e microcopy pt-BR (P2, P)
Contraste e fonte mínima, rótulo em ações só com ícone, revisão de textos/acentos/abreviações e formatação consistente.
Aceite: proposta ao cliente sem dado essencial vazio nem pagamento ambíguo.

## CRM-025 — Permissões, backup e observabilidade (P2, M)
Perfis por função com permissão mínima, financeiro/exclusões restritos, backup automático com restauração testada, log de erros com alerta.
Aceite: restaurar backup em ambiente de teste funciona com procedimento documentado.

## CRM-026 — WhatsApp integrado ao fluxo (P3, M, depende de CRM-004, CRM-018)
Envio de orçamento, lembrete de entrada vencida e aviso de instalação pelo WhatsApp, com registro no histórico do cliente e opt-in.
Aceite: toda mensagem enviada aparece no histórico do cliente/pedido.

## CRM-027 — Automações operacionais (P3, M, depende de CRM-012, CRM-014)
Orçamento sem resposta vira tarefa, estoque abaixo do mínimo sugere compra, instalação concluída gera pesquisa de satisfação.
Aceite: automações geram tarefa/registro visível e podem ser desligadas por regra.

## CRM-028 — Relatórios de margem e conversão (P3, M, depende de CRM-016)
Margem por tipo de produto, conversão do pipeline, prazo médio por etapa e retrabalho, sempre excluindo dados de teste.
Aceite: relatório de margem bate com o financeiro por obra.

## Definição de pronto (todas)
Critérios demonstrados em ambiente de teste com dados marcados como teste; sem divergência entre checklist, venda, pedido, OP, estoque e financeiro no fluxo afetado; histórico/auditoria para toda transição relevante; textos em pt-BR, moeda/decimal consistentes e tela utilizável no celular quando o fluxo for de campo.
