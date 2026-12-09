"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export function CalheiroLogout() {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return <button type="button" className="button-ghost" disabled={busy} onClick={async () => {
    setBusy(true);
    await createClient().auth.signOut();
    router.push("/login");
    router.refresh();
  }}>{busy ? "Saindo…" : "Sair"}</button>;
}
