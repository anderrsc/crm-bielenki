// Internet fraca: o envio (com fotos e vídeos) fica guardado no celular até chegar.
export type Pending = { key: string; token: string };
export type PendingIssue = Pending & { phase: number; worker: string; kind: string; description: string; photos: Blob[] };

const STORE = "problemas";
function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("os-fabrica", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}
export const savePending = <T extends Pending>(item: T) => run("readwrite", s => s.put(item));
export const removePending = (key: string) => run("readwrite", s => s.delete(key));
export const listPending = async <T extends Pending = PendingIssue>(token: string) => ((await run("readonly", s => s.getAll())) as T[]).filter(i => i.token === token);

/** Reduz a foto da câmera (vários MB) para um JPEG leve antes de guardar e enviar. */
export async function shrinkPhoto(file: File, max = 1600): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error("foto"))), "image/jpeg", 0.8));
}
