# Ambiente de testes (homologação) do CRM Bielenki

Cópia completa e isolada do sistema para testar sem tocar em cliente real: CRM + Supabase próprio + Evolution + Redis, cada um com banco e volume separados da produção. É a Fase 0 da auditoria de go-live e atende a tarefa QA-019.

**Estado em 10/12/2026:** arquivos prontos e conferidos fora da VPS. A pilha ainda **não foi subida**: falta acesso à VPS, DNS e as respostas da seção 2. O checklist está na seção 9.

Arquivos: `deploy/staging/` (vai para `/opt/crm-staging` na VPS) e a trava do WhatsApp em `lib/whatsapp/guard.ts`.

## 1. Regras que não mudam

- Nenhum dado real entra aqui. O seed é fictício: nomes inventados, CNPJ inexistente, telefones com DDD 00.
- Nenhuma mensagem sai para número fora de `WA_WHITELIST`.
- Nenhum segredo é igual ao da produção. O `.env.test` nunca vai para o git.
- Os scripts recusam rodar se `WA_ENV` não for de teste.

## 2. Decisões pendentes (bloqueiam a subida)

| # | Pergunta | Por que importa |
|---|---|---|
| 1 | A VPS do staging é a mesma da produção (HospedeAqui, 178.92.204.54) ou uma dedicada? | Na mesma máquina as portas 80/443 já são do Caddy da produção, então o Traefik não sobe. E a pilha usa cerca de 3 GB de RAM: junto do CRM real (limite 1,5 GB) e da Evolution real, pode derrubar a produção. Os testes de carga da Fase 1 (1.000 empresas) não devem rodar na máquina da produção. |
| 2 | Domínio base e e-mail do Let's Encrypt | Para os 3 subdomínios e o `.env.test`. |
| 3 | Número pessoal (DDI+DDD) para a whitelist | Vai em `WA_WHITELIST` e `WA_REDIRECT_TO`. |
| 4 | Como eu acesso a VPS | Sem acesso, quem roda os comandos da seção 4 é você. |

Recomendação para a 1: VPS dedicada (4 vCPU, 8 GB). Se ficar na mesma máquina, use o modo Caddy (seção 4.3) e deixe a carga para outra máquina.

## 3. O que mudou em relação ao plano original

| Plano | Como ficou | Motivo |
|---|---|---|
| `src/lib/whatsapp/guard.ts` | `lib/whatsapp/guard.ts` | O repositório não tem pasta `src`. |
| Refatorar até ter ponto único de envio | Não precisou | Todo envio do CRM já passa por `lib/whatsapp/send.ts`. A trava entrou ali. |
| Trava só de saída | Saída **e entrada** | O número pareado é pessoal. Sem filtro de entrada, as conversas reais dele (e a agenda) seriam gravadas no staging. |
| `WA_ENV` ausente = produção, lista fixa de valores | Qualquer valor diferente de `production` liga a trava; o compose não sobe sem `WA_ENV` | Erro de digitação não pode abrir o envio. |
| Redirecionar para `WA_REDIRECT_TO` | Só se ele estiver na whitelist; senão bloqueia | Redirecionamento mal configurado seria vazamento. |
| `EVOLUTION_WEBHOOK_TOKEN`, `WA_PROVIDER` | `EVOLUTION_WEBHOOK_SECRET`; sem `WA_PROVIDER` | São os nomes que o código lê. O provedor vem do cadastro do número. |
| `atendai/evolution-api:v2.1.1` | `evoapicloud/evolution-api:v2.3.7` | É a versão da produção. Testar em outra versão não prova nada. Troca em `EVOLUTION_IMAGE`. |
| Next.js standalone | Dockerfile do repositório (`next start`) | É o mesmo build da produção. |
| Arquivos soltos em `/opt/crm-staging` | Versionados em `deploy/staging/` e copiados por `instalar.sh` | Mesmo padrão de `deploy/vps`. |
| Seed só em SQL | `seed.sh` cria os usuários pela API do Auth e depois roda o SQL | Inserir direto em `auth.users` quebra o login em versões diferentes do GoTrue. |
| Backup lógico | Cópia dos volumes com o banco parado | Mais simples e confiável para staging. |
| — | `mailpit` (caixa de e-mail de teste) | E-mail de recuperação de senha não pode sair do ambiente. |
| — | Agendador do banco reapontado em `migrar.sh` | O agendador do banco usa `crm_operations_config.site_url`; sem valor cai no endereço antigo da Vercel, e as migrations trocam linhas existentes para o da **produção**. Sem a correção, o staging poderia chamar o CRM real a cada minuto. |
| Funções `supabase/functions/*` | Não sobem no staging | Elas enviam pela Meta direto, fora da trava. Ver seção 8. |

## 4. Subir do zero

### 4.1 Preparar

```bash
mkdir -p /opt/crm-staging
git clone git@github.com:anderrsc/crm-bielenki.git /opt/crm-staging/app
bash /opt/crm-staging/app/deploy/staging/scripts/instalar.sh     # mostra Ubuntu, Docker, RAM, portas
cd /opt/crm-staging
scripts/gerar-env.sh --dominio SEU-DOMINIO --email SEU-EMAIL --numero 55DDDNUMERO   # + --sem-traefik no modo Caddy
```

`gerar-env.sh` cria o `.env.test` com segredos novos e imprime os 3 registros DNS:

```
staging.<dominio>            A  <IP_DO_VPS>
supabase-staging.<dominio>   A  <IP_DO_VPS>
evolution-staging.<dominio>  A  <IP_DO_VPS>
```

Crie os três e confira (`dig +short staging.<dominio>`) **antes** de subir: o Let's Encrypt limita tentativas com falha.

### 4.2 Subir (VPS dedicada, Traefik)

```bash
cd /opt/crm-staging
docker compose --env-file .env.test -f docker-compose.test.yml up -d --build
scripts/migrar.sh              # 223 migrations + reaponta o agendador
scripts/seed.sh                # usuários e dados fictícios
scripts/evolution-parear.sh    # QR no terminal; rode de novo para confirmar "open"
scripts/backup.sh fazer && scripts/backup.sh testar
scripts/verificar.sh           # checklist automático
```

### 4.3 Subir na mesma VPS da produção (Caddy)

Gere o `.env.test` com `--sem-traefik` e suba como em 4.2. Depois ligue o Caddy da produção à rede de teste e acrescente os sites:

```bash
docker network connect crm_test_net evolution-caddy-1
cp /opt/evolution/Caddyfile /opt/evolution/Caddyfile.antes-staging.$(date +%Y%m%d%H%M%S)
cat >> /opt/evolution/Caddyfile <<'CADDY'

staging.SEU-DOMINIO {
  encode gzip
  reverse_proxy crm-staging-app-1:3000
}
supabase-staging.SEU-DOMINIO {
  reverse_proxy crm-staging-supabase-kong-1:8000
}
evolution-staging.SEU-DOMINIO {
  reverse_proxy crm-staging-evolution-api-1:8080
}
CADDY
docker exec evolution-caddy-1 caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
```

Neste modo o Caddy é o único ponto em comum com a produção. Bancos, volumes e rede continuam separados.

### 4.4 Derrubar, resetar, logs

| Ação | Comando |
|---|---|
| Parar (mantém dados) | `docker compose --env-file .env.test -f docker-compose.test.yml stop` |
| Derrubar (mantém volumes) | `docker compose --env-file .env.test -f docker-compose.test.yml down` |
| Apagar tudo, inclusive o pareamento | `... down -v` |
| Zerar banco e arquivos, recriar e semear | `scripts/reset-test-db.sh --sim` |
| Atualizar o código | `git -C app pull && bash app/deploy/staging/scripts/instalar.sh && docker compose --env-file .env.test -f docker-compose.test.yml up -d --build app && scripts/migrar.sh` |
| Backup / conferir / restaurar | `scripts/backup.sh fazer` · `testar` · `restaurar <data> --sim` |
| Logs de tudo | `scripts/logs.sh` · `scripts/logs.sh app` · `scripts/logs.sh --salvar` |
| E-mails de teste | `ssh -L 8025:127.0.0.1:8025 root@VPS` e abrir `http://localhost:8025` |

## 5. Trava do WhatsApp

Código: `lib/whatsapp/guard.ts`, aplicado em `lib/whatsapp/send.ts` (texto e arquivo, Evolution e Meta), no webhook, na importação de histórico e na leitura da agenda. Testes: `tests/whatsapp-guard.test.ts` (32 casos).

| Variável | Valor no staging | Efeito |
|---|---|---|
| `WA_ENV` | `test` | Liga a trava. Ausente ou `production` = sem trava. |
| `WA_WHITELIST` | seu número | Únicos destinos reais. Aceita com ou sem o 9. |
| `WA_BLOCK_MODE` | `redirect` | `block` recusa com erro na tela; `redirect` manda para `WA_REDIRECT_TO`; `mock` finge que enviou. |
| `WA_REDIRECT_TO` | seu número | Precisa estar na whitelist. |
| `WA_INBOUND_TEST_PREFIXES` | `5500` | Números fictícios aceitos na entrada. |

Saída:

- Destino na whitelist: envia normal.
- Outro destino: vai para `WA_REDIRECT_TO` com `[TESTE] Destino original: ***1234` no começo. Nunca chega ao original.
- Toda decisão diferente de envio normal vira uma linha `[wa-guard] ...` no log do CRM, com o telefone mascarado.
- Recibo de leitura, "apagar para todos" e "marcar como não lida" só agem em conversa de número da whitelist.

Entrada:

- Só entram mensagens, contatos e ligações de números da whitelist ou com prefixo fictício. O resto responde `ignored_test_env` e não é gravado em lugar nenhum.
- A Evolution de teste não guarda mensagens, contatos nem conversas (`DATABASE_SAVE_DATA_* = false`) e a instância é criada sem histórico e sem grupos.

Consequência prática: com o seu número pareado, o staging não vê suas conversas reais. Para uma conversa de verdade de ponta a ponta, mande mensagem para você mesmo ou acrescente um segundo número de confiança na whitelist.

Mock de entrada (`scripts/wa-mock-inbound.sh todos`): envia ao webhook texto, áudio, foto, vídeo, documento, ligação, conexão e QR, como se viessem de um contato do seed. Os arquivos em `tests/fixtures/whatsapp/` foram escritos no formato da Evolution v2 e conferidos contra o leitor do CRM; **não são capturas reais**. Depois do pareamento, capture um de cada no `scripts/logs.sh evolution-api` e substitua.

## 6. Dados de teste

| Empresa | Segmento | Usuários (`@<x>.example.com`) | Números |
|---|---|---|---|
| Calhas Teste | calhas | admin, gestor, atendente, vendedor, financeiro `@calhas` | 4 (o principal é a instância real) |
| Esquadrias Teste | esquadrias | admin, gestor, atendente `@esquadrias` | 2 |
| Controle | outro | admin, atendente `@controle` | 1 |

Cada empresa: 20 contatos, 10 conversas com 7 mensagens (texto, áudio, foto, vídeo, documento, respostas da equipe), 1 orçamento, 1 venda com pedido, produção e instalação, 1 compra, 1 medição e contas a receber em entrada de 50% + 2 parcelas (cenário do QA-001). Senha de todos: `SEED_PASSWORD` no `.env.test`.

Só o número principal de cada empresa é compartilhado com a equipe; os outros ficam com o administrador, para testar permissão por número. Os números que não são a instância real não enviam (a Evolution não os conhece): use `WA_BLOCK_MODE=mock` para exercitar a tela neles.

## 7. Testes do repositório contra o staging

- `npm test` (Vitest + `tests/run-all.sh`) cria o próprio banco e um Supabase falso. Não roda "contra o staging" por desenho; roda na VPS ou no CI para provar o build.
- Navegação real (Playwright), de qualquer máquina com Node:

```bash
E2E_BASE_URL=https://staging.SEU-DOMINIO E2E_EMAIL=admin@calhas.example.com E2E_PASSWORD='<SEED_PASSWORD>' npm run test:e2e
```

- Smoke test:

```bash
SMOKE_TEST_BASE_URL=https://staging.SEU-DOMINIO SMOKE_TEST_SUPABASE_URL=https://supabase-staging.SEU-DOMINIO \
SMOKE_TEST_SUPABASE_ANON_KEY='<ANON_KEY>' SMOKE_TEST_EMAIL=admin@calhas.example.com SMOKE_TEST_PASSWORD='<SEED_PASSWORD>' npm run test:smoke
```

## 8. Limites conhecidos (entram na auditoria da Fase 1)

- **Ligações:** o CRM não registra ligações. O webhook não assina o evento `call` e o descarta. O mock confirma esse comportamento em vez de fingir que processa.
- **Funções `supabase/functions/whatsapp-webhook` e `automation-dispatcher`:** enviam pela Meta sem passar por `lib/whatsapp/send.ts`, portanto fora da trava. Não sobem no staging. Se ainda rodam na produção, são um segundo caminho de envio a auditar.
- **Segmento da empresa:** não existe campo de segmento em `companies`. No seed o segmento aparece só no nome. Vai para a auditoria de cadastro.
- **Planos, trial, cobrança e limites por plano:** não há tabelas para isso no banco.
- **Instância única:** o índice `whatsapp_channels_instance_key` impede a mesma instância em duas empresas; por isso só a Calhas Teste tem número real.
- **Realtime, Storage e Auth self-hosted** são versões fixas e podem divergir do Supabase da produção em detalhe. Divergência encontrada vira achado, não ajuste silencioso.

## 9. Checklist da Fase 0

Legenda: ✅ conferido fora da VPS · ⏳ pronto, falta rodar na VPS · ⛔ bloqueado por decisão.

| Item | Estado | Evidência / como fechar |
|---|---|---|
| `docker compose up` sobe do zero sem erro | ⏳ | `docker compose config` válido (12 serviços). Subida real só na VPS. |
| TLS nos 3 subdomínios | ⛔ | Depende de DNS e da decisão 1. `verificar.sh` confere. |
| Migrações rodam no supabase-db | ⏳ | As 223 aplicam sem erro em Postgres 16 limpo. Falta rodar na imagem `supabase/postgres` (`migrar.sh`). |
| `bootstrap_company(...)` funciona | ✅ | O seed cria as 3 empresas por ela, no banco local. |
| 3 tenants isolados (REST e Server Action) | ⏳ | No banco local, usuário da empresa A só enxerga a A em clientes, conversas, mensagens, números, orçamentos e empresas. Falta a prova por REST (`verificar.sh`) e por tela (manual). |
| Evolution pareada via QR | ⛔ | `evolution-parear.sh`, com o seu celular. |
| Guard: fora da whitelist → bloqueado + logado | ✅ | `tests/whatsapp-guard.test.ts` (modo `block`: erro, log mascarado, nenhuma chamada ao provedor). Repetir pela tela na VPS. |
| Guard: redirecionado e recebido | ⏳ | Redirecionamento provado em teste (Evolution e Meta). "Recebido" só com o número pareado. |
| Mock inbound processa os 6 tipos | ⏳ | 5 tipos conferidos contra o leitor do CRM. Ligação: o CRM não processa (seção 8). Rodar `wa-mock-inbound.sh todos` na VPS. |
| Testes do repo contra staging | ⏳ | Suíte Vitest completa passa com a trava. E2E contra o staging: seção 7. |
| Logs centralizados | ⏳ | `scripts/logs.sh`. |
| Backup/restore testado | ⏳ | `scripts/backup.sh fazer` e `testar`. |
| `.env.test` fora do git; exemplo commitado | ✅ | `.gitignore` atualizado; `git check-ignore` confirma. |
| `docs/AMBIENTE-DE-TESTES.md` | ✅ | Este arquivo. |

A Fase 1 só começa com tudo ✅ e confirmação explícita.
