# Backup e restauração do banco (CRM-025)

## O que é copiado
- Todas as tabelas, funções, gatilhos e dados dos schemas `public` e `crm_private` (pedidos, financeiro, clientes, estoque, produção, configurações, histórico).
- Lista de usuários do login (apenas id e e-mail; **senhas não saem do Supabase**).
- Contagem de linhas de cada tabela, usada para conferir a restauração.

## O que NÃO é copiado
- **Arquivos do Storage** (PDFs de orçamento, recibos, anexos do atendimento, fotos): hoje ~1.160 arquivos, ~290 MB em 12 pastas. Se o projeto do Supabase for perdido, esses arquivos se perdem. Ver "Decisões".
- Senhas e sessões dos usuários, segredos do projeto e agendamentos do `pg_cron` (recriados pelas migrations).

## Rotina automática
Workflow **Backup do banco** (`.github/workflows/backup-banco.yml`), todo dia às 03:17 (Brasília) e sob demanda em Actions > Backup do banco > Run workflow:
1. `pg_dump` somente leitura da produção.
2. Arquivo `.tar.gpg` criptografado (AES-256) guardado 30 dias como artefato do GitHub.
3. **Teste de restauração**: o mesmo arquivo é restaurado num Postgres 17 descartável e a contagem de linhas de cada tabela precisa bater com a do backup. Se não bater, o job falha e o GitHub avisa por e-mail.

Configuração única (feita pelo responsável): Settings > Secrets and variables > Actions > `BACKUP_PASSPHRASE` (senha longa; **guarde também fora do GitHub**, sem ela o backup não abre). O secret `SUPABASE_DB_URL` já existe (usado nas migrations). Sem `BACKUP_PASSPHRASE` o job falha de propósito.

## Como restaurar (procedimento)
1. Baixe o artefato mais recente: Actions > Backup do banco > execução > Artifacts > `backup-banco`.
2. Num computador com `postgresql-client` 17 e `gpg`, **num banco vazio de teste** (nunca na produção):
   ```
   ADMIN_URL=postgres://postgres:senha@localhost:5432/postgres \
   BACKUP_PASSPHRASE='...' \
   scripts/backup/testar-restauracao.sh crm-AAAAMMDD-HHMMSS.tar.gpg
   ```
   O script cria o banco `crm_restauracao_teste`, restaura e confere a contagem. Saída esperada: `OK: N tabelas restauradas com a mesma contagem de linhas.`
3. **Restauração real** (projeto novo no Supabase): abra o `.tar.gpg` (`gpg -d`), extraia `crm.dump` e rode
   `pg_restore --no-owner --no-privileges --dbname "<url do projeto novo>" crm.dump`
   depois de recriar os usuários do login (lista em `auth-users.csv`; cada pessoa precisa redefinir a senha) e reaplicar o workflow "Aplicar migrations" para agendamentos e permissões. Em seguida, atualizar as variáveis do CRM (`.env` na VPS), o webhook da Evolution e o Site URL do login (ver `docs/vps.md`).
4. Registre a data do teste de restauração em `docs/planos/RELATORIO-LIBERACAO.md`.

## Validado
- Em 2026-12-12, num Postgres 16 local com todas as migrations: backup criptografado, restauração e conferência de 169 tabelas, sem diferença. A primeira execução real contra a produção (Postgres 17.6, ~177 MB) ainda precisa ser acompanhada.

## Decisões que são do responsável
1. **Plano do Supabase**: o plano Pro inclui backup diário gerenciado e recuperação a qualquer ponto no tempo (PITR). Este backup é a segunda camada, não substitui o plano.
2. **Cópia fora do GitHub**: o artefato dura 30 dias no GitHub. Para guardar mais tempo ou fora dele (disco da VPS, Google Drive, S3), definir o destino.
3. **Arquivos do Storage**: copiar também (exige uma chave de serviço do Supabase como secret) ou aceitar o risco.
4. **Quem guarda a senha** `BACKUP_PASSPHRASE`.
