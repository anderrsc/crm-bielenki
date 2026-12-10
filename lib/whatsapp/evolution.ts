// Evolution API (WhatsApp não oficial, via QR code). Somente no servidor.
import { safeExternalUrl } from "@/lib/safe-url";
import { inboundAllowed } from "@/lib/whatsapp/guard";

// 2.4.x exige ativar licença no servidor da Evolution; 2.3.7 é a última estável sem licença.
export const EVOLUTION_IMAGE_TAG = "v2.3.7";
export const EVOLUTION_INSTANCE = "crm";

export class EvolutionError extends Error {}

/** "129.146.10.20" -> "https://129-146-10-20.sslip.io" (HTTPS automático, sem domínio próprio). */
export function evolutionUrlFromIp(ip: string): string | null {
  const m = ip.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m || m.slice(1).some((n) => Number(n) > 255)) return null;
  // IP privado viraria um atalho para a rede interna (sslip.io resolve para ele).
  if (!safeExternalUrl(`https://${ip.trim()}`)) return null;
  return `https://${m.slice(1).join("-")}.sslip.io`;
}

async function call<T = unknown>(base: string, apiKey: string, path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const url = safeExternalUrl(base);
  if (!url) throw new EvolutionError("Endereço da Evolution inválido (precisa ser HTTPS público).");
  let response: Response;
  try {
    response = await fetch(`${url}${path}`, {
      method: init.method ?? "GET",
      redirect: "error",
      headers: { apikey: apiKey, "Content-Type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
    });
  } catch {
    throw new EvolutionError("O servidor da Evolution não respondeu. Ele pode ainda estar instalando (leva uns 10 minutos) ou as portas 80/443 estão fechadas.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = data?.response?.message ?? data?.message ?? data?.error;
    throw new EvolutionError(`Evolution HTTP ${response.status}${detail ? `: ${Array.isArray(detail) ? detail.join(", ") : String(detail)}` : ""}`);
  }
  return data as T;
}

export const WEBHOOK_EVENTS = ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "CONTACTS_UPSERT", "CONTACTS_UPDATE", "CONNECTION_UPDATE"];
/** Sem estes o Atendimento para: mensagens, recibos e estado da conexão. */
export const REQUIRED_WEBHOOK_EVENTS = ["MESSAGES_UPSERT", "MESSAGES_UPDATE", "CONNECTION_UPDATE"];

export type EvolutionWebhookConfig = { enabled: boolean; url: string; events: string[] };

/** Configuração do webhook gravada na Evolution para a instância (sem os cabeçalhos/segredo). */
export async function evolutionWebhookConfig(base: string, apiKey: string, instance: string): Promise<EvolutionWebhookConfig | null> {
  const data = await call<Record<string, unknown> | null>(base, apiKey, `/webhook/find/${encodeURIComponent(instance)}`, { timeoutMs: 10_000 });
  const w = (data && typeof data.webhook === "object" && data.webhook ? data.webhook : data) as Record<string, unknown> | null;
  if (!w) return null;
  return { enabled: w.enabled === true, url: typeof w.url === "string" ? w.url : "", events: Array.isArray(w.events) ? w.events.map(String) : [] };
}

/**
 * O que está errado na configuração do webhook (vazio = ok). Confere o caminho e, quando
 * informado o endereço atual do CRM (ex.: mudança de hospedagem), também o domínio.
 */
export function webhookConfigProblems(cfg: EvolutionWebhookConfig | null, siteUrl?: string | null): string[] {
  if (!cfg) return ["webhook não configurado"];
  const problems: string[] = [];
  if (!cfg.enabled) problems.push("webhook desligado");
  let path = ""; let host = "";
  try { const u = new URL(cfg.url); path = u.pathname.replace(/\/+$/, ""); host = u.host.toLowerCase(); } catch { /* endereço inválido */ }
  let expectedHost = "";
  try { expectedHost = siteUrl ? new URL(siteUrl).host.toLowerCase() : ""; } catch { /* ignora */ }
  if (path !== "/api/whatsapp/webhook" || (expectedHost && host !== expectedHost)) problems.push("endereço do webhook não aponta para o CRM");
  const events = new Set(cfg.events.map((e) => e.toUpperCase().replace(/\./g, "_")));
  const missing = REQUIRED_WEBHOOK_EVENTS.filter((e) => !events.has(e));
  if (missing.length) problems.push(`eventos faltando: ${missing.join(", ")}`);
  return problems;
}

/**
 * Teste ativo da conexão: pergunta aos servidores do WhatsApp se o próprio número existe.
 * Exige ida e volta pela conexão; se ela estiver travada, falha ou estoura o tempo.
 */
export async function evolutionProbe(base: string, apiKey: string, instance: string, phone: string): Promise<boolean> {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 10) throw new EvolutionError("Número do canal desconhecido para o teste.");
  const data = await call<unknown>(base, apiKey, `/chat/whatsappNumbers/${encodeURIComponent(instance)}`, { method: "POST", body: { numbers: [digits] }, timeoutMs: 10_000 });
  return Array.isArray(data);
}

export async function evolutionPing(base: string, apiKey: string) {
  return call<{ version?: string }>(base, apiKey, "/");
}

/** Reconfigura o webhook da instância sem mexer nos outros parâmetros. */
export async function evolutionSetWebhook(base: string, apiKey: string, instance: string, webhookUrl: string, webhookSecret: string) {
  const webhook = { enabled: true, url: webhookUrl, byEvents: false, base64: false, headers: { "x-webhook-secret": webhookSecret }, events: WEBHOOK_EVENTS };
  await call(base, apiKey, `/webhook/set/${encodeURIComponent(instance)}`, { method: "POST", body: { webhook } });
}

export async function ensureEvolutionInstance(base: string, apiKey: string, instance: string, webhookUrl: string, webhookSecret: string) {
  const webhook = { enabled: true, url: webhookUrl, byEvents: false, base64: false, headers: { "x-webhook-secret": webhookSecret }, events: WEBHOOK_EVENTS };
  const list = await call<Array<{ name?: string; instance?: { instanceName?: string } }>>(base, apiKey, "/instance/fetchInstances").catch(() => []);
  const exists = Array.isArray(list) && list.some((i) => (i.name ?? i.instance?.instanceName) === instance);
  if (!exists) {
    await call(base, apiKey, "/instance/create", {
      method: "POST",
      body: { instanceName: instance, integration: "WHATSAPP-BAILEYS", qrcode: true, groupsIgnore: true, readMessages: false, alwaysOnline: false, syncFullHistory: false, webhook },
    });
  }
  await call(base, apiKey, `/webhook/set/${encodeURIComponent(instance)}`, { method: "POST", body: { webhook } });
}

export async function evolutionState(base: string, apiKey: string, instance: string): Promise<string> {
  const data = await call<{ instance?: { state?: string }; state?: string }>(base, apiKey, `/instance/connectionState/${encodeURIComponent(instance)}`);
  return data?.instance?.state ?? data?.state ?? "unknown";
}

/** QR code (data URL) para ler no celular. */
export async function evolutionQr(base: string, apiKey: string, instance: string): Promise<{ qr: string | null; pairingCode: string | null }> {
  const data = await call<{ base64?: string; pairingCode?: string; qrcode?: { base64?: string } }>(base, apiKey, `/instance/connect/${encodeURIComponent(instance)}`);
  return { qr: data?.base64 ?? data?.qrcode?.base64 ?? null, pairingCode: data?.pairingCode ?? null };
}

/**
 * Reinicia a conexão do número no servidor da Evolution, sem desconectar o WhatsApp (não pede QR).
 * Resolve a conexão "zumbi": aparece como conectada, mas parou de receber mensagens.
 * Ao voltar, o WhatsApp entrega ao servidor o que chegou enquanto ela estava parada.
 */
export async function evolutionRestart(base: string, apiKey: string, instance: string) {
  const path = `/instance/restart/${encodeURIComponent(instance)}`;
  try { await call(base, apiKey, path, { method: "POST" }); }
  catch (e) {
    // Versões antigas da Evolution usam PUT nesta rota.
    if (e instanceof EvolutionError && /HTTP (404|405)/.test(e.message)) await call(base, apiKey, path, { method: "PUT" });
    else throw e;
  }
}

export async function evolutionLogout(base: string, apiKey: string, instance: string) {
  await call(base, apiKey, `/instance/logout/${encodeURIComponent(instance)}`, { method: "DELETE" });
}

type EvoChat = { remoteJid?: string; id?: string; lastMessage?: { key?: Record<string, unknown> }; lastMessage_key?: Record<string, unknown> };

/**
 * Telefones já conhecidos: conversas que existem no WhatsApp + contatos salvos na agenda
 * do celular (fornecedores, família, clientes antigos).
 */
export async function evolutionChatPhones(base: string, apiKey: string, instance: string): Promise<string[]> {
  const path = (p: string) => `/chat/${p}/${encodeURIComponent(instance)}`;
  const [chats, contacts] = await Promise.all([
    call<EvoChat[]>(base, apiKey, path("findChats"), { method: "POST", body: {} }).catch(() => []),
    call<EvoChat[]>(base, apiKey, path("findContacts"), { method: "POST", body: { where: {} } }).catch(() => []),
  ]);
  const phones = new Set<string>();
  for (const c of [...(Array.isArray(chats) ? chats : []), ...(Array.isArray(contacts) ? contacts : [])]) {
    const jid = String(c.remoteJid ?? c.id ?? "");
    if (jid.endsWith("@s.whatsapp.net")) phones.add(jid.split("@")[0]);
    else if (jid.endsWith("@lid")) {
      const key = c.lastMessage?.key ?? c.lastMessage_key;
      const alt = key?.remoteJidAlt ?? key?.senderPn;
      if (typeof alt === "string" && alt.endsWith("@s.whatsapp.net")) phones.add(alt.split("@")[0]);
    }
  }
  // Homologação: a agenda do número pareado é pessoal; só números permitidos.
  return [...phones].filter((phone) => inboundAllowed(phone));
}

/**
 * Script colado em "Inicialização (cloud-init)" ao criar a máquina gratuita da Oracle (Ubuntu).
 * Instala Docker, Evolution, Postgres, Redis e Caddy (HTTPS automático em <ip>.sslip.io).
 */
export function evolutionCloudInit(apiKey: string): string {
  if (!/^[A-Za-z0-9]{32,128}$/.test(apiKey)) throw new EvolutionError("Chave inválida.");
  return `#!/bin/bash
# Evolution API para o CRM Marquinhos - instalacao automatica (Oracle Cloud, Ubuntu).
set -e
exec > /var/log/evolution-setup.log 2>&1
export DEBIAN_FRONTEND=noninteractive

# Memoria extra (a maquina gratuita pequena tem 1 GB)
if [ ! -f /swapfile ]; then fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab; fi

# Libera as portas 80 e 443 no firewall da imagem Ubuntu da Oracle
iptables -I INPUT -p tcp --dport 80 -j ACCEPT
iptables -I INPUT -p tcp --dport 443 -j ACCEPT
(apt-get install -y iptables-persistent || true) && (netfilter-persistent save || true)

curl -fsSL https://get.docker.com | sh
systemctl enable --now docker

mkdir -p /opt/evolution && cd /opt/evolution
IP=$(curl -fsS https://api.ipify.org || curl -fsS https://ifconfig.me)
HOST="$(echo "$IP" | tr . -).sslip.io"
cat > .env <<ENV
API_KEY=${apiKey}
PGPASS=$(openssl rand -hex 16)
HOST=$HOST
ENV

cat > Caddyfile <<'CADDY'
{$HOST} {
  reverse_proxy evolution:8080
}
CADDY

cat > docker-compose.yml <<'YML'
services:
  evolution:
    image: evoapicloud/evolution-api:${EVOLUTION_IMAGE_TAG}
    restart: always
    depends_on: [postgres, redis]
    environment:
      SERVER_URL: https://\${HOST}
      AUTHENTICATION_API_KEY: \${API_KEY}
      AUTHENTICATION_EXPOSE_IN_FETCH_INSTANCES: "false"
      DEL_INSTANCE: "false"
      DATABASE_ENABLED: "true"
      DATABASE_PROVIDER: postgresql
      DATABASE_CONNECTION_URI: postgresql://evolution:\${PGPASS}@postgres:5432/evolution?schema=public
      DATABASE_CONNECTION_CLIENT_NAME: evolution_crm
      DATABASE_SAVE_DATA_INSTANCE: "true"
      DATABASE_SAVE_DATA_NEW_MESSAGE: "true"
      DATABASE_SAVE_MESSAGE_UPDATE: "false"
      DATABASE_SAVE_DATA_CONTACTS: "true"
      DATABASE_SAVE_DATA_CHATS: "true"
      DATABASE_SAVE_DATA_HISTORIC: "true"
      CACHE_REDIS_ENABLED: "true"
      CACHE_REDIS_URI: redis://redis:6379/6
      CACHE_REDIS_PREFIX_KEY: evolution_crm
      CACHE_LOCAL_ENABLED: "false"
      CONFIG_SESSION_PHONE_CLIENT: CRM Marquinhos
      CONFIG_SESSION_PHONE_NAME: Chrome
      QRCODE_LIMIT: "30"
      LOG_LEVEL: ERROR,WARN
    volumes:
      - instances:/evolution/instances
  postgres:
    image: postgres:16-alpine
    restart: always
    environment:
      POSTGRES_USER: evolution
      POSTGRES_PASSWORD: \${PGPASS}
      POSTGRES_DB: evolution
    volumes:
      - pgdata:/var/lib/postgresql/data
  redis:
    image: redis:7-alpine
    restart: always
    command: redis-server --appendonly yes
    volumes:
      - redisdata:/data
  caddy:
    image: caddy:2
    restart: always
    ports: ["80:80", "443:443"]
    environment:
      HOST: \${HOST}
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile:ro
      - caddydata:/data
volumes:
  instances:
  pgdata:
  redisdata:
  caddydata:
YML

# O banco do WhatsApp so existe dentro do Docker (sem porta no PC). Se a Evolution
# nao conseguir entrar nele (senha antiga de uma instalacao anterior), recria o banco.
docker compose pull
docker compose up -d
sleep 25
if docker compose logs evolution --tail 80 2>&1 | grep -qE "password authentication failed|P1000|Authentication failed against database"; then
  echo "Banco antigo com outra senha: recriando o banco do WhatsApp..."
  docker compose down
  docker volume rm -f evolution_pgdata > /dev/null
  docker compose up -d
fi
echo "PRONTO: https://$HOST"
`;
}

/** Endereço do túnel gratuito da Cloudflare (muda quando o PC reinicia). */
export const isTunnelUrl = (url: string) => /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(url);

/**
 * Script para PowerShell (PC Windows com Docker Desktop): sobe Evolution, Postgres, Redis,
 * um túnel gratuito da Cloudflare (HTTPS sem mexer no roteador) e um "avisador" que manda
 * o endereço do túnel para o CRM a cada minuto. Só ASCII.
 */
export function evolutionWindowsScript(p: { apiKey: string; hookSecret: string; crmUrl: string; instance: string; pgPass: string }): string {
  for (const [k, v] of Object.entries(p)) {
    if (!/^[A-Za-z0-9:/._-]{3,200}$/.test(v)) throw new EvolutionError(`Valor inválido para o script: ${k}`);
  }
  const compose = String.raw`services:
  evolution:
    image: evoapicloud/evolution-api:__TAG__
    restart: always
    depends_on: [postgres, redis]
    environment:
      SERVER_URL: http://localhost:8080
      AUTHENTICATION_API_KEY: __API_KEY__
      AUTHENTICATION_EXPOSE_IN_FETCH_INSTANCES: "false"
      DEL_INSTANCE: "false"
      DATABASE_ENABLED: "true"
      DATABASE_PROVIDER: postgresql
      DATABASE_CONNECTION_URI: postgresql://evolution:__PGPASS__@postgres:5432/evolution?schema=public
      DATABASE_CONNECTION_CLIENT_NAME: evolution_crm
      DATABASE_SAVE_DATA_INSTANCE: "true"
      DATABASE_SAVE_DATA_NEW_MESSAGE: "true"
      DATABASE_SAVE_MESSAGE_UPDATE: "false"
      DATABASE_SAVE_DATA_CONTACTS: "true"
      DATABASE_SAVE_DATA_CHATS: "true"
      DATABASE_SAVE_DATA_HISTORIC: "true"
      CACHE_REDIS_ENABLED: "true"
      CACHE_REDIS_URI: redis://redis:6379/6
      CACHE_REDIS_PREFIX_KEY: evolution_crm
      CACHE_LOCAL_ENABLED: "false"
      CONFIG_SESSION_PHONE_CLIENT: CRM Marquinhos
      CONFIG_SESSION_PHONE_NAME: Chrome
      QRCODE_LIMIT: "30"
      LOG_LEVEL: ERROR,WARN
    volumes:
      - instances:/evolution/instances
  postgres:
    image: postgres:16-alpine
    restart: always
    environment:
      POSTGRES_USER: evolution
      POSTGRES_PASSWORD: __PGPASS__
      POSTGRES_DB: evolution
      POSTGRES_HOST_AUTH_METHOD: trust
    volumes:
      - pgdata:/var/lib/postgresql/data
  redis:
    image: redis:7-alpine
    restart: always
    command: redis-server --appendonly yes
    volumes:
      - redisdata:/data
  cloudflared:
    image: cloudflare/cloudflared:latest
    restart: always
    depends_on: [evolution]
    command: tunnel --no-autoupdate --metrics 0.0.0.0:2000 --url http://evolution:8080
  avisador:
    image: curlimages/curl:latest
    restart: always
    depends_on: [cloudflared]
    entrypoint: ["/bin/sh", "-c"]
    command:
      - |
        while true; do
          H=$$(curl -fsS http://cloudflared:2000/quicktunnel | sed -n 's/.*"hostname":"\([^"]*\)".*/\1/p')
          if [ -n "$$H" ]; then
            curl -fsS -X POST "__CRM_URL__/api/whatsapp/evolution-url" -H "x-webhook-secret: __HOOK__" -H "content-type: application/json" -d "{\"instance\":\"__INSTANCE__\",\"url\":\"https://$$H\"}" > /dev/null || true
          fi
          sleep 60
        done
volumes:
  instances:
  pgdata:
  redisdata:
`;
  const ps = String.raw`# Evolution API (WhatsApp) para o CRM Marquinhos - PC Windows com Docker Desktop.
# Cole tudo no PowerShell e aperte Enter. Pode rodar de novo sem problema.
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Write-Host "Instale e abra o Docker Desktop antes de rodar este script." -ForegroundColor Red; return }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Write-Host "Abra o Docker Desktop e espere ele ficar verde (Engine running)." -ForegroundColor Red; return }
$dir = Join-Path $env:USERPROFILE "evolution-crm"
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Set-Location $dir
if (Test-Path -LiteralPath docker-compose.yml) {
  Copy-Item -LiteralPath docker-compose.yml -Destination ("docker-compose.backup-" + (Get-Date -Format "yyyyMMdd-HHmmssfff") + ".yml") -ErrorAction Stop
}
@'
__COMPOSE__'@ | Set-Content -Encoding ascii -Path docker-compose.yml
# O banco do WhatsApp fica dentro do Docker (sem porta no PC).
# Nunca apagar volumes para corrigir uma falha de autenticacao.
docker compose pull
if ($LASTEXITCODE -ne 0) { Write-Host "Falha ao baixar imagens. Configuracao anterior preservada no backup." -ForegroundColor Red; return }
docker compose up -d
if ($LASTEXITCODE -ne 0) { Write-Host "Falha ao iniciar os servicos. Confira os logs; os volumes foram preservados." -ForegroundColor Red; return }
Start-Sleep -Seconds 25
if ((docker compose logs evolution --tail 80 2>&1 | Out-String) -match "password authentication failed|P1000|Authentication failed against database") {
  Write-Host "Erro de autenticacao no banco. Dados preservados. Revise as credenciais e o backup do compose antes de tentar novamente." -ForegroundColor Red
  return
}
Write-Host ""
Write-Host "PRONTO. Em 1 a 2 minutos o CRM recebe o endereco sozinho. Volte na Central de IA." -ForegroundColor Green
`;
  const fill = (s: string) => s
    .replaceAll("__TAG__", EVOLUTION_IMAGE_TAG)
    .replaceAll("__API_KEY__", p.apiKey)
    .replaceAll("__PGPASS__", p.pgPass)
    .replaceAll("__CRM_URL__", p.crmUrl)
    .replaceAll("__HOOK__", p.hookSecret)
    .replaceAll("__INSTANCE__", p.instance);
  return fill(ps).replace("__COMPOSE__", () => fill(compose)); // função: "$$" do compose não pode virar "$"
}

/** Número que leu o QR (dono da instância), quando a Evolution informa. */
export async function evolutionOwnerPhone(base: string, apiKey: string, instance: string): Promise<string | null> {
  const list = await call<Array<{ name?: string; ownerJid?: string; owner?: string; instance?: { instanceName?: string; owner?: string } }>>(base, apiKey, `/instance/fetchInstances?instanceName=${encodeURIComponent(instance)}`).catch(() => []);
  const hit = Array.isArray(list) ? list.find((i) => (i.name ?? i.instance?.instanceName) === instance) ?? list[0] : null;
  const jid = String(hit?.ownerJid ?? hit?.owner ?? hit?.instance?.owner ?? "");
  const digits = jid.split("@")[0].replace(/\D/g, "");
  return digits.length >= 10 ? digits : null;
}

/** Baixa o arquivo (áudio, foto, PDF) de uma mensagem recebida, já em base64. */
export async function evolutionMediaBase64(base: string, apiKey: string, instance: string, messageId: string, opts: { convertToMp4?: boolean } = {}): Promise<{ base64: string; mimetype: string | null }> {
  const data = await call<{ base64?: string; mimetype?: string; media?: string }>(base, apiKey, `/chat/getBase64FromMediaMessage/${encodeURIComponent(instance)}`, {
    method: "POST", body: { message: { key: { id: messageId } }, convertToMp4: opts.convertToMp4 ?? false },
  });
  const raw = data?.base64 ?? data?.media ?? "";
  if (!raw) throw new EvolutionError("A Evolution não devolveu o arquivo da mensagem.");
  return { base64: raw.replace(/^data:[^;]+;base64,/, ""), mimetype: data?.mimetype ?? null };
}
