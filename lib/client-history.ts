import type { SupabaseClient } from "@supabase/supabase-js";

const LIMIT=25;
const SOURCES=[
  {table:"quotes",label:"Orçamento",prefix:"orcamentos",number:"quote_number",status:"status",fields:"id,quote_number,status,created_at,client_site_id"},
  {table:"orders",label:"Pedido",prefix:"pedidos",number:"order_number",status:"operational_status",fields:"id,order_number,operational_status,created_at,client_site_id,sale_id"},
  {table:"sales",label:"Venda",prefix:"vendas",number:"sale_number",status:"operational_status",fields:"id,sale_number,operational_status,created_at"},
  {table:"measurements",label:"Medição",prefix:"medicoes",number:"measurement_number",status:"status",fields:"id,measurement_number,status,created_at,order_id,quote_id"},
  {table:"service_orders",label:"Serviço",prefix:"servicos",number:"service_number",status:"status",fields:"id,service_number,status,created_at,order_id,quote_id"},
] as const;
type Raw=Record<string,unknown>;
export type HistoryRecord={id:string;kind:string;number:string;status:string;createdAt:string;href:string;siteId:string|null};
export type ClientHistoryData={records:HistoryRecord[];warnings:string[];accessibleSources:number;limited:boolean};
const str=(v:unknown)=>typeof v==="string"&&v?v:null;
type Source=typeof SOURCES[number];

/** Somente registros acessíveis da empresa e do cliente. A obra vem de vínculos
 * persistidos, não de endereço/telefone parecido. Não consulta valores financeiros. */
export async function loadClientHistory(db:SupabaseClient,companyId:string,clientId:string,knownSiteIds:readonly string[]):Promise<ClientHistoryData>{
  const warnings:string[]=[];
  const allowed=await Promise.all([...SOURCES.map(s=>s.table),"installations"].map(async resource=>{
    const r=await db.rpc("has_table_access",{resource,action:"select"});
    if(r.error)warnings.push("Não foi possível verificar acesso a uma das fontes.");
    return [resource,!r.error&&r.data===true] as const;
  }));
  const access=new Map(allowed);
  const results=await Promise.all(SOURCES.filter(s=>access.get(s.table)).map(async source=>{
    const r=await db.from(source.table).select(source.fields).eq("company_id",companyId).eq("client_id",clientId).order("created_at",{ascending:false}).order("id").limit(LIMIT+1);
    if(r.error)warnings.push("Não foi possível consultar: "+source.label.toLowerCase()+".");
    return {source,rows:(r.data??[]) as unknown as Raw[],failed:!!r.error};
  }));
  const rawByTable=new Map(results.map(r=>[r.source.table,r.rows]));
  const siteSet=new Set(knownSiteIds);
  const site=(v:unknown)=>typeof v==="string"&&siteSet.has(v)?v:null;
  const orderSites=new Map((rawByTable.get("orders")??[]).map(o=>[str(o.id),site(o.client_site_id)]));
  const quoteSites=new Map((rawByTable.get("quotes")??[]).map(q=>[str(q.id),site(q.client_site_id)]));
  const saleSites=new Map<string,Set<string|null>>();
  for(const o of rawByTable.get("orders")??[]){
    const sale=str(o.sale_id);if(sale){const set=saleSites.get(sale)??new Set<string|null>();set.add(site(o.client_site_id));saleSites.set(sale,set)}
  }
  const byParents=(r:Raw)=>{
    const o=str(r.order_id),q=str(r.quote_id);
    // Uma referência explícita a pedido prevalece; se ambos os vínculos são conhecidos e
    // discordam, não atribuir a uma obra por aproximação.
    const os=o?orderSites.get(o):undefined,qs=q?quoteSites.get(q):undefined;
    if(o&&q&&os!==undefined&&qs!==undefined&&os!==qs)return null;
    return o?os??null:qs??null;
  };
  let limited=results.some(r=>r.rows.length>LIMIT);
  const records:HistoryRecord[]=[];
  const toRecord=(r:Raw,s:Source):HistoryRecord|null=>{
    const id=str(r.id),createdAt=str(r.created_at);
    if(!id||!createdAt||!Number.isFinite(Date.parse(createdAt)))return null;
    // Vendas não armazenam obra. Não inferir a partir de uma amostra parcial de pedidos.
    const siteId=s.table==="orders"||s.table==="quotes"?site(r.client_site_id):s.table==="sales"?null:byParents(r);
    return {id,kind:s.label,number:str(r[s.number])??s.label,status:str(r[s.status])??"",createdAt,href:`/${s.prefix}/${id}`,siteId};
  };
  for(const result of results)for(const r of result.rows.slice(0,LIMIT)){const mapped=toRecord(r,result.source);if(mapped)records.push(mapped)}
  // Instalações não têm client_id. Só consultar pelos pedidos já validados neste cliente.
  const orderIds=[...orderSites.keys()].filter((v):v is string=>v!==null);
  if(access.get("installations")&&access.get("orders")&&orderIds.length){
    const r=await db.from("installations").select("id,order_id,status,created_at").eq("company_id",companyId).in("order_id",orderIds).order("created_at",{ascending:false}).order("id").limit(LIMIT+1);
    if(r.error)warnings.push("Não foi possível consultar instalações.");
    const rows=(r.data??[]) as unknown as Raw[];
    limited ||= rows.length>LIMIT;
    for(const row of rows.slice(0,LIMIT)){
      const id=str(row.id),createdAt=str(row.created_at);
      if(!id||!createdAt||!Number.isFinite(Date.parse(createdAt)))continue;
      records.push({id,kind:"Instalação",number:"Instalação",status:str(row.status)??"",createdAt,href:`/instalacoes/${id}`,siteId:orderSites.get(str(row.order_id))??null});
    }
  }
  records.sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)||a.href.localeCompare(b.href));
  return {records,warnings:[...new Set(warnings)],accessibleSources:allowed.filter(([,ok])=>ok).length,limited};
}
