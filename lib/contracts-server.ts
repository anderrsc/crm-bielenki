import type { SupabaseClient } from "@supabase/supabase-js";
import { EMPTY_TEMPLATE, itemFromSale, newContract, type ContractData, type ContractItem, type ContractTemplate } from "@/lib/contracts";
import { todayISO } from "@/lib/utils";

export type ContractRow = {
  id: string; version: number; status: "rascunho" | "assinado" | "substituido"; total: number; entry_amount: number; data: ContractData;
  signed_on: string | null; signed_file_name: string | null; signed_file_path: string | null; launched_at: string | null; updated_at: string;
};
export type ContractScreen = {
  orderId: string; orderNumber: string; client: string; saleId: string | null; cancelled: boolean;
  saleTotal: number; account: { total: number; paid: number; installments: number } | null; canLaunch: boolean;
  template: ContractTemplate | null; contracts: ContractRow[]; initial: ContractData; saleItems: ContractItem[];
};

export async function loadContractTemplate(db: SupabaseClient): Promise<ContractTemplate | null> {
  const { data } = await db.from("contract_templates").select("title,contractor,signer,intro,blocks").maybeSingle();
  return (data as ContractTemplate | null) ?? null;
}

type Company = { name: string; trade_name: string | null; tax_id: string | null; phone: string | null; email: string | null; address: string | null; neighborhood: string | null; city: string | null; state: string | null };

export function contractorText(company: Company | null) {
  if (!company) return "";
  const place = [company.address, company.neighborhood].filter(Boolean).join(" – "), city = [company.city, company.state].filter(Boolean).join("/");
  return [company.trade_name || company.name, company.tax_id && `CNPJ: ${company.tax_id}`, place, city, company.phone && `Telefone: ${company.phone}`, company.email && `E-mail: ${company.email}`].filter(Boolean).join("\n");
}

export async function loadCompany(db: SupabaseClient): Promise<Company | null> {
  const { data } = await db.from("companies").select("name,trade_name,tax_id,phone,email,address,neighborhood,city,state").limit(1).maybeSingle();
  return (data as Company | null) ?? null;
}

/** Tudo da tela do contrato de um pedido; null quando o pedido não existe ou o acesso não permite. */
export async function loadContract(db: SupabaseClient, orderId: string): Promise<ContractScreen | null> {
  const found = await db.from("orders")
    .select("id,order_number,wvetro_number,operational_status,sale_id,client:clients(name,tax_id,phone,address,neighborhood,city,state,postal_code),sale:sales(total)")
    .eq("id", orderId).maybeSingle();
  if (found.error || !found.data) return null;
  const order = found.data as unknown as {
    order_number: string; wvetro_number: string | null; operational_status: string; sale_id: string | null; sale: { total: number } | null;
    client: { name: string; tax_id: string | null; phone: string | null; address: string | null; neighborhood: string | null; city: string | null; state: string | null; postal_code: string | null } | null;
  };
  const [items, quote, company, template, contracts, account, rights] = await Promise.all([
    db.from("sale_items").select("product,description,quantity").eq("sale_id", order.sale_id),
    db.from("quotes").select("quote_number,wvetro_number,subtotal,freight,discount").eq("sale_id", order.sale_id).limit(1).maybeSingle(),
    loadCompany(db),
    loadContractTemplate(db),
    db.from("contracts").select("id,version,status,total,entry_amount,data,signed_on,signed_file_name,signed_file_path,launched_at,updated_at").eq("order_id", orderId).order("version", { ascending: false }),
    db.from("financial_entries").select("total_amount,paid_amount,installment_count").eq("sale_id", order.sale_id).eq("entry_type", "receber").eq("origin", "venda").neq("status", "cancelado"),
    db.rpc("has_table_access", { resource: "financial_entries", action: "update" }),
  ]);
  if (contracts.error) return null;
  const client = order.client, rows = (contracts.data ?? []) as unknown as ContractRow[];
  const saleRows = (items.data ?? []) as { product: string; description: string | null; quantity: number }[];
  const proposal = quote.data as { quote_number: string; wvetro_number: string | null; subtotal: number; freight: number; discount: number } | null;
  const base: ContractTemplate = { ...EMPTY_TEMPLATE, ...(template ?? {}) };
  if (!base.contractor) base.contractor = contractorText(company);
  const street = [client?.address, client?.neighborhood].filter(Boolean).join(" – "), city = [client?.city, client?.state?.trim()].filter(Boolean).join("/");
  const current = rows.find((r) => r.status === "rascunho") ?? rows.find((r) => r.status === "assinado");
  const accounts = (account.data ?? []) as { total_amount: number; paid_amount: number; installment_count: number | null }[];
  return {
    orderId, orderNumber: order.order_number, client: client?.name ?? "Cliente", saleId: order.sale_id, cancelled: order.operational_status === "cancelado",
    saleTotal: Number(order.sale?.total ?? 0), canLaunch: rights.data === true,
    account: accounts.length === 1 ? { total: Number(accounts[0].total_amount), paid: Number(accounts[0].paid_amount), installments: Number(accounts[0].installment_count ?? 1) } : null,
    template, contracts: rows, saleItems: saleRows.map(itemFromSale),
    initial: current?.data ?? newContract({
      template: base, today: todayISO(), number: order.wvetro_number ?? proposal?.wvetro_number ?? proposal?.quote_number ?? order.order_number,
      city: company?.city ?? "", saleTotal: Number(order.sale?.total ?? 0), items: saleRows,
      quote: proposal ? { subtotal: Number(proposal.subtotal), freight: Number(proposal.freight), discount: Number(proposal.discount) } : null,
      client: { name: client?.name ?? "", doc: client?.tax_id ?? "", address: street, city, cep: client?.postal_code ?? "", phone: client?.phone ?? "" },
      workAddress: [street, city].filter(Boolean).join(", "),
    }),
  };
}
