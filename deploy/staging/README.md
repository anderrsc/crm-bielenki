# Ambiente de testes do CRM Bielenki

Não é produção. Guia completo: [`docs/AMBIENTE-DE-TESTES.md`](../../docs/AMBIENTE-DE-TESTES.md).

```bash
mkdir -p /opt/crm-staging && git clone git@github.com:anderrsc/crm-bielenki.git /opt/crm-staging/app
bash /opt/crm-staging/app/deploy/staging/scripts/instalar.sh
cd /opt/crm-staging
scripts/gerar-env.sh --dominio SEU-DOMINIO --email SEU-EMAIL --numero 55DDDNUMERO
docker compose --env-file .env.test -f docker-compose.test.yml up -d --build
scripts/migrar.sh && scripts/seed.sh && scripts/evolution-parear.sh
scripts/backup.sh fazer && scripts/backup.sh testar
scripts/verificar.sh
```

| Script | Faz |
|---|---|
| `instalar.sh` | Confere a máquina e copia estes arquivos para `/opt/crm-staging` |
| `gerar-env.sh` | Cria o `.env.test` com segredos novos e imprime os registros DNS |
| `migrar.sh` | Aplica as migrations do repositório e reaponta o agendador para o staging |
| `seed.sh` + `seed-test.sql` | Usuários e dados fictícios (3 empresas) |
| `evolution-parear.sh` | Cria a instância de teste e mostra o QR |
| `wa-mock-inbound.sh` | Simula mensagens chegando pelo webhook |
| `reset-test-db.sh --sim` | Zera e recria o banco de teste |
| `backup.sh fazer\|testar\|restaurar` | Backup dos volumes do Supabase |
| `logs.sh` | Logs de todos os serviços |
| `verificar.sh` | Checklist automático da Fase 0 |

Todos podem ser repetidos sem quebrar e recusam rodar se `WA_ENV` não for de teste.
