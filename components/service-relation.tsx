"use client";

import { useEffect, useState } from "react";
import { ClientSelect } from "@/components/client-select";
import { clientOrderOptions } from "@/app/(crm)/client-options-actions";

type OrderOption = { id: string; order_number: string; client_name?: string | null };
const fold = (text: string) => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

/** Pedido anterior e cliente do serviço, com busca. Com cliente escolhido, só aparecem os pedidos dele. */
export function ServiceRelation({ clients, orders, orderId, clientId }: {
  clients: { id: string; name: string }[]; orders: OrderOption[]; orderId: string; clientId: string;
}) {
  const [client, setClient] = useState(clientId);
  const [order, setOrder] = useState(orderId);
  const [query, setQuery] = useState("");
  const [own, setOwn] = useState<OrderOption[] | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!client) { setOwn(null); setError(undefined); return; }
    let current = true;
    clientOrderOptions(client).then(result => {
      if (!current) return;
      setOwn(result.items); setError(result.error);
      setOrder(chosen => (chosen && !result.items.some(item => item.id === chosen) ? "" : chosen));
    }).catch(() => { if (current) { setOwn([]); setError("Não foi possível consultar os pedidos."); } });
    return () => { current = false; };
  }, [client]);

  const base = client ? (own ?? []) : orders;
  const term = fold(query.trim());
  const shown = term ? base.filter(o => fold(`${o.order_number} ${o.client_name ?? ""}`).includes(term)) : base;
  const visible = order && !shown.some(o => o.id === order) ? [...(base.find(o => o.id === order) ? [base.find(o => o.id === order)!] : []), ...shown] : shown;

  const status = client
    ? own === null ? "Buscando pedidos…"
      : !own.length ? "Este cliente não tem pedidos."
      : term && !shown.length ? `Nenhum pedido deste cliente combina com "${query.trim()}" (ele tem ${own.length}). Limpe a busca para ver todos.`
      : `${shown.length} pedido(s) deste cliente.`
    : term && !shown.length ? `Nenhum pedido encontrado para "${query.trim()}".` : "Escolha o cliente para ver só os pedidos dele.";

  return <>
    <div><span className="label">Pedido anterior (se houver)</span>
      <div className="space-y-2">
        <input className="field" type="search" aria-label="Buscar pedido" placeholder={client ? "Buscar entre os pedidos do cliente…" : "Buscar pelo número do pedido ou nome do cliente…"} value={query} onChange={event => setQuery(event.target.value)} />
        <select name="order_id" className="field" aria-label="Pedido anterior" value={order} onChange={event => setOrder(event.target.value)}>
          <option value="">Nenhum</option>
          {visible.map(o => <option key={o.id} value={o.id}>{o.order_number}{!client && o.client_name ? ` · ${o.client_name}` : ""}</option>)}
        </select>
        <p role="status" className="text-xs text-ink/55">{error ?? status}</p>
      </div></div>
    <div><span className="label">Cliente</span>
      <ClientSelect items={clients} name="client_id" required={false} value={client} onChange={setClient} /></div>
  </>;
}
