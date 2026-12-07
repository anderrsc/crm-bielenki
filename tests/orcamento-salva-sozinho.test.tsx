// @vitest-environment jsdom
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

vi.mock("@/app/(crm)/actions", () => ({ saveGutterQuote: vi.fn(), updateGutterQuote: vi.fn() }));
vi.mock("@/app/(crm)/client-options-actions", () => ({ searchClientOptions: vi.fn(async () => ({ items: [] })) }));
vi.mock("@/app/(crm)/quote-reader-actions", () => ({ readQuotePdf: vi.fn() }));
import { GutterQuote } from "@/components/gutter-quote";
import { listLocal } from "@/lib/quote-draft-store";

const rates = { matrix: [], paints: [] };
const clients = [{ id: "00000000-0000-4000-8000-000000000010", name: "Maria" }];
const sent: Record<string, any>[] = [];
let online = true;
let resultStatus = "ok";
let sessionMismatch = false;
beforeEach(() => {
  localStorage.clear(); sent.length = 0; online = true; resultStatus="ok"; sessionMismatch=false;
  window.history.replaceState(null, "", "/orcamentos/calhas");
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    if (!online) throw new Error("sem internet");
    if (init?.method === "PUT") { sent.push(JSON.parse(String(init.body))); return sessionMismatch?new Response(JSON.stringify({error:"Sessão expirada"}),{status:401}):new Response(JSON.stringify({ status: resultStatus })); }
    return new Response(JSON.stringify({ draft: null, drafts: [] }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const open = () => render(<GutterQuote prices={[]} rates={rates} clients={clients} userId="u1" />);
const notes = (container: HTMLElement) => container.querySelector("textarea")!;

test("so abrir a tela nao cria rascunho", async () => {
  open();
  await new Promise((r) => setTimeout(r, 50));
  expect(listLocal("u1")).toHaveLength(0);
  expect(window.location.search).toBe("");
});

test("cada alteracao fica salva na hora e volta ao reabrir, mesmo sem internet", async () => {
  online = false;
  const first = open();
  fireEvent.change(screen.getByLabelText("Cliente"), { target: { value: clients[0].id } });
  fireEvent.change(notes(first.container), { target: { value: "portão azul" } });
  const [saved] = listLocal("u1");
  expect(saved.data.notes).toBe("portão azul");
  expect(saved.title).toBe("Maria");
  expect(window.location.search).toBe(`?rascunho=${saved.id}`);
  first.unmount(); // fechou sem querer / publicação nova recarregou
  const again = open();
  await waitFor(() => expect(notes(again.container).value).toBe("portão azul"));
  expect((screen.getByLabelText("Cliente") as HTMLSelectElement).value).toBe(clients[0].id);
  expect(screen.getByText(/Recuperamos o que você tinha preenchido/)).toBeTruthy();
});

test("envia ao sistema e avisa que salvou", async () => {
  const view = open();
  fireEvent.change(notes(view.container), { target: { value: "no sistema" } });
  await waitFor(() => expect(sent.at(-1)?.data.notes).toBe("no sistema"), { timeout: 4000 });
  await waitFor(() => expect(screen.getByText(/Salvo automaticamente/)).toBeTruthy(), { timeout: 3000 });
  expect(view.container.querySelector<HTMLInputElement>('input[name="draft_id"]')!.value).toBe(sent[0].id);
});

test("sair da tela envia o que ainda faltava", async () => {
  const view = open();
  fireEvent.change(notes(view.container), { target: { value: "saindo" } });
  view.unmount();
  await waitFor(() => expect(sent.at(-1)?.data.notes).toBe("saindo"));
});

test("versão antiga não aparece como salva e permanece recuperável", async () => {
  resultStatus="old";
  const view=open();
  fireEvent.change(notes(view.container),{target:{value:"alteração local"}});
  await waitFor(()=>expect(screen.getByText(/Outra versão existe no sistema/)).toBeTruthy(),{timeout:4000});
  expect(listLocal("u1")[0]).toMatchObject({synced:false,conflict:true,data:{notes:"alteração local"}});
  expect(screen.queryByText(/Salvo automaticamente hoje/)).toBeNull();
  expect((screen.getByRole("button",{name:"Salvar orçamento"}) as HTMLButtonElement).disabled).toBe(true);
  view.unmount();
  const again=open();
  await waitFor(()=>expect(notes(again.container).value).toBe("alteração local"));
  expect(screen.getByText(/Confira as duas versões/)).toBeTruthy();
});
test("sessão divergente preserva alterações e identifica a conta na sincronização",async()=>{
  sessionMismatch=true;
  const view=open();
  fireEvent.change(notes(view.container),{target:{value:"não enviar para outra conta"}});
  await waitFor(()=>expect(screen.getByText(/Sessão alterada/)).toBeTruthy(),{timeout:4000});
  expect(listLocal("u1")[0]).toMatchObject({synced:false,data:{notes:"não enviar para outra conta"}});
  const call=vi.mocked(fetch).mock.calls.find(([,init])=>init?.method==="PUT");
  expect(call?.[1]?.headers).toMatchObject({"X-CRM-Draft-Owner":"u1"});
});
