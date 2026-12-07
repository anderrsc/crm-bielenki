// Cópia do rascunho neste computador (localStorage para os dados, IndexedDB para os anexos).
export type DraftKind = "calhas" | "esquadrias" | "triagem";

export type LocalDraft = {
  v: 1;
  id: string;
  kind: DraftKind;
  quote_id: string | null;
  title: string;
  total: number;
  data: Record<string, unknown>;
  base_version: string | null;
  saved_at: string;
  /** O servidor já tem esta mesma versão. */
  synced: boolean;
  /** Há outra versão no servidor; não reenviar automaticamente. */
  conflict?: boolean;
};

export const DRAFT_API = "/api/orcamentos/rascunhos";
const PREFIX = "crm-orc:";
export const draftKey = (userId: string, id: string) => `${PREFIX}${userId}:${id}`;

export function readLocal(userId: string, id: string): LocalDraft | null {
  try {
    const value = JSON.parse(localStorage.getItem(draftKey(userId, id)) ?? "null");
    return value?.v === 1 && value.data ? value : null;
  } catch { return null; }
}

export function writeLocal(userId: string, draft: LocalDraft): boolean {
  try { localStorage.setItem(draftKey(userId, draft.id), JSON.stringify(draft)); return true; } catch { return false; }
}

export function listLocal(userId: string): LocalDraft[] {
  const found: LocalDraft[] = [];
  try {
    const prefix = draftKey(userId, "");
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith(prefix)) continue;
      const draft = readLocal(userId, key.slice(prefix.length));
      if (draft) found.push(draft);
    }
  } catch { /* sem storage */ }
  return found;
}

export function removeLocal(userId: string, id: string) {
  try { localStorage.removeItem(draftKey(userId, id)); } catch { /* sem storage */ }
  void storeFiles(id, []);
}

/** Depois de salvar o orçamento, apaga a cópia local seja de quem for o login. */
export function removeLocalById(id: string) {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith(PREFIX) && key.endsWith(`:${id}`)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch { /* sem storage */ }
  void storeFiles(id, []);
}

/* ─── Anexos ───────────────────────────────────────────────────────────── */
const STORE = "files";
function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  return new Promise((resolve) => {
    const request = indexedDB.open("crm-orcamento-anexos", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => resolve(null);
  });
}

export async function storeFiles(id: string, files: File[]) {
  const db = await open();
  if (!db) return;
  try {
    const store = db.transaction(STORE, "readwrite").objectStore(STORE);
    if (files.length) store.put(files, id); else store.delete(id);
  } catch { /* sem espaço: os anexos ficam só na tela */ }
  db.close();
}

export async function loadFiles(id: string): Promise<File[]> {
  const db = await open();
  if (!db) return [];
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, "readonly").objectStore(STORE).get(id);
      request.onsuccess = () => { db.close(); resolve((request.result as File[] | undefined) ?? []); };
      request.onerror = () => { db.close(); resolve([]); };
    } catch { db.close(); resolve([]); }
  });
}

/** Uma resposta atrasada não pode marcar/apagar uma versão local mais recente. */
export function acknowledgeLocal(userId:string,sent:LocalDraft,result:"ok"|"old"|"saved"):boolean {
  const current=readLocal(userId,sent.id);
  if(!current||current.saved_at!==sent.saved_at||canonicalDraftData(current.data)!==canonicalDraftData(sent.data))return false;
  if(result==="saved"){removeLocal(userId,sent.id);return true;}
  return writeLocal(userId,{...current,synced:result==="ok",conflict:result==="old"});
}
export function draftHeaders(userId:string):Record<string,string>{
  return {"Content-Type":"application/json",...(userId&&userId!=="local"?{"X-CRM-Draft-Owner":userId}:{})};
}

/** JSONB do PostgreSQL pode reorganizar chaves sem mudar o conteúdo. */
export function canonicalDraftData(data:unknown):string {
  return JSON.stringify(data,(_key,value)=>value&&typeof value==="object"&&!Array.isArray(value)
    ?Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]])):value);
}
