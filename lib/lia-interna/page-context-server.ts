import type { SupabaseClient } from "@supabase/supabase-js";
import { parseLiaPage } from "./page-context";

/** Usa a mesma sessão do funcionário, sem service role, com permissão e empresa explícitas. */
export async function resolveLiaPage(db:SupabaseClient,companyId:string,path:unknown) {
  const page=parseLiaPage(path);
  if(!page)return null;
  const access=await db.rpc("has_table_access",{resource:page.resource,action:"select"});
  if(access.error||access.data!==true)return null;
  const result=await db.from(page.resource).select(page.columns).eq("id",page.id).eq("company_id",companyId).maybeSingle();
  if(result.error||!result.data)return null;
  const record = result.data as unknown as Record<string,unknown>;
  return {type:page.label,record};
}
