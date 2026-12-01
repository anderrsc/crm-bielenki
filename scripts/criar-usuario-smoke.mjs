// Cria (ou renova a senha de) o usuário do monitor automático do site (smoke test).
// Roda DENTRO do container do CRM na VPS, com a chave de serviço que já está lá:
//   docker exec -i crm-bielenki node --input-type=module < scripts/criar-usuario-smoke.mjs
// Escreve no stdout as variáveis do smoke test (guardadas na VPS em smoke.env, só root lê).
import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !service || !anon) throw new Error("Faltam as chaves do Supabase no container");
const email = "monitor@bielenki.com.br";
const password = randomBytes(24).toString("base64url");
const db = createClient(url, service, { auth: { persistSession: false } });

const { data: company, error: companyError } = await db.from("companies").select("id").order("created_at").limit(1).single();
if (companyError || !company) throw new Error(`Empresa não encontrada: ${companyError?.message}`);

let id;
const created = await db.auth.admin.createUser({
  email, password, email_confirm: true,
  app_metadata: { company_id: company.id }, user_metadata: { full_name: "Monitor automático do site" },
});
if (created.data?.user) id = created.data.user.id;
else {
  for (let page = 1; !id && page <= 20; page++) {
    const { data } = await db.auth.admin.listUsers({ page, perPage: 200 });
    id = data?.users?.find((u) => u.email?.toLowerCase() === email)?.id;
    if (!data?.users?.length) break;
  }
  if (!id) throw new Error(`Usuário não criado: ${created.error?.message}`);
  const { error } = await db.auth.admin.updateUserById(id, { password, ban_duration: "none" });
  if (error) throw new Error(`Senha não renovada: ${error.message}`);
}
const profile = await db.from("profiles").upsert({ id, company_id: company.id, full_name: "Monitor automático do site", email, status: "ativo" }, { onConflict: "id" });
if (profile.error) throw new Error(`Perfil: ${profile.error.message}`);
// Precisa abrir todas as telas do menu para conferir se carregam.
const role = await db.from("user_roles").upsert({ company_id: company.id, profile_id: id, role: "gerente" }, { onConflict: "profile_id,role", ignoreDuplicates: true });
if (role.error) throw new Error(`Cargo: ${role.error.message}`);

process.stdout.write(`SMOKE_TEST_EMAIL=${email}\nSMOKE_TEST_PASSWORD=${password}\nSMOKE_TEST_SUPABASE_URL=${url}\nSMOKE_TEST_SUPABASE_ANON_KEY=${anon}\n`);
