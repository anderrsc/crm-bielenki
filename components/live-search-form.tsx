"use client";

import { useEffect, useRef, useTransition, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";

const FOCUS_KEY = "live-search:refocus";

/** Server-backed lists keep their filters and search the whole dataset as you type. */
export function LiveSearchForm({ children, className, action, query = "", delay = 300 }: {
  children: ReactNode; className?: string; action?: string; query?: string; delay?: number;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const form = useRef<HTMLFormElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composing = useRef(false);
  const typedEarly = useRef(false);
  const stuck = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [pending, startTransition] = useTransition();
  const cancel = () => { if (timer.current !== null) clearTimeout(timer.current); timer.current = null; };

  useEffect(() => {
    // Also handles back/forward without replacing the field while someone types.
    const sync = () => {
      cancel();
      const input = form.current?.elements.namedItem("q") as HTMLInputElement | null;
      if (input) input.value = !action || action === window.location.pathname ? new URLSearchParams(window.location.search).get("q") ?? "" : "";
    };
    window.addEventListener("popstate", sync);
    return () => { cancel(); window.removeEventListener("popstate", sync); };
  }, [action]);

  // A URL mudou: a navegação suave funcionou, o plano B não é mais necessário.
  useEffect(() => { if (stuck.current !== null) { clearTimeout(stuck.current); stuck.current = null; } }, [query, pathname]);

  useEffect(() => {
    // The persistent top bar keeps typing when its own results page opens.
    if (!action || pathname !== action) cancel();
  }, [pathname, action]);

  // Quem digita antes de a página terminar de carregar não dispara onChange.
  // Precisa rodar antes do efeito abaixo, que realinha o campo sem foco.
  useEffect(() => {
    const input = form.current?.elements.namedItem("q") as HTMLInputElement | null;
    if (!input || input.value === input.defaultValue) return;
    typedEarly.current = true;
    schedule();
    // Só na primeira montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const input = form.current?.elements.namedItem("q") as HTMLInputElement | null;
    if (input && !typedEarly.current && document.activeElement !== input) input.value = query;
    typedEarly.current = false;
  }, [query, pathname]);

  // Se a atualização da lista tirou o foco do campo (a tela recarrega e o foco cai na página),
  // devolve o foco ao campo, no fim do texto, só quando a pessoa estava digitando há instantes.
  useEffect(() => {
    let at = 0;
    try { at = Number(sessionStorage.getItem(FOCUS_KEY) ?? 0); } catch { return; }
    if (!at || Date.now() - at > 5000) return;
    const input = form.current?.elements.namedItem("q") as HTMLInputElement | null;
    if (!input || (document.activeElement && document.activeElement !== document.body && document.activeElement !== input)) return;
    if (document.activeElement !== input) { input.focus(); const end = input.value.length; input.setSelectionRange?.(end, end); }
    try { sessionStorage.removeItem(FOCUS_KEY); } catch { /* ignora */ }
  });

  const search = () => {
    cancel();
    if (!form.current || composing.current) return;
    const target = action ?? pathname;
    const params = target === pathname ? new URLSearchParams(window.location.search) : new URLSearchParams();
    for (const [key, value] of new FormData(form.current)) {
      if (typeof value !== "string") continue;
      if (value.trim()) params.set(key, value.trim()); else params.delete(key);
    }
    // A new term starts at the first page, retaining tabs and status filters.
    for (const key of ["pagina", "page", "erro", "salvo", "criado"]) params.delete(key);
    const href = target + (params.size ? `?${params}` : "");
    if (href === window.location.pathname + window.location.search) return;
    const term = ((form.current.elements.namedItem("q") as HTMLInputElement | null)?.value ?? "").trim();
    const field = form.current.elements.namedItem("q") as HTMLInputElement | null;
    if (field && document.activeElement === field) { try { sessionStorage.setItem(FOCUS_KEY, String(Date.now())); } catch { /* sem armazenamento: segue sem recuperar foco */ } }
    startTransition(() => router.replace(href, { scroll: false }));
    // Se a navegação suave travar (a tela fica "buscando" e a lista não muda), navega de forma direta.
    if (stuck.current !== null) clearTimeout(stuck.current);
    stuck.current = setTimeout(() => {
      stuck.current = null;
      const input = form.current?.elements.namedItem("q") as HTMLInputElement | null;
      // Só se a pessoa não digitou outra coisa nesse meio tempo.
      if (input && input.value.trim() === term && href !== window.location.pathname + window.location.search) window.location.assign(href);
    }, 8000);
  };
  const schedule = () => { cancel(); if (!composing.current) timer.current = setTimeout(search, delay); };

  return <form ref={form} action={action} className={className} role="search" aria-busy={pending}
    onChange={event => { if (event.target instanceof HTMLInputElement && event.target.name === "q") schedule(); }}
    onCompositionStart={() => { composing.current = true; cancel(); }}
    onCompositionEnd={() => { composing.current = false; schedule(); }}
    onSubmit={event => { event.preventDefault(); search(); }}>
    {children}
    <span className="sr-only" role="status" aria-live="polite">{pending ? "Buscando..." : ""}</span>
  </form>;
}
