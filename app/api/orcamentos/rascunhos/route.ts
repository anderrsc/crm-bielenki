import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';

// Rota fixa (e não server action) de propósito: o endereço não muda a cada publicação,
// então uma aba aberta na versão antiga continua salvando o rascunho.
const COLUMNS = 'id,kind,quote_id,title,total,data,base_version,saved_at,saved_quote_id';
const draftSchema = z.object({
  id: z.uuid(),
  kind: z.enum(['calhas', 'esquadrias', 'triagem']),
  quote_id: z.uuid().nullable(),
  title: z.string().max(400),
  total: z.number().finite().min(0).max(999_999_999),
  data: z.record(z.string(), z.unknown()),
  base_version: z.string().max(80).nullable(),
  saved_at: z.iso.datetime(),
});

const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

async function session(req: NextRequest) {
  const db = await createClient();
  const { data: { user } } = await db.auth.getUser();
  const owner = req.headers.get('x-crm-draft-owner');
  // Clientes antigos continuam compatíveis; abas novas não sincronizam para outro login.
  return user && (!owner || owner === user.id) ? db : null;
}

export async function GET(req: NextRequest) {
  const db = await session(req);
  if (!db) return json({ error: 'Sessão expirada' }, 401);
  const id = req.nextUrl.searchParams.get('id');
  if (id) {
    if (!z.uuid().safeParse(id).success) return json({ error: 'Rascunho inválido' }, 400);
    const { data, error } = await db.from('quote_drafts').select(COLUMNS).eq('id', id).maybeSingle();
    return error ? json({ error: 'Não foi possível carregar o rascunho' }, 500) : json({ draft: data });
  }
  const { data, error } = await db.from('quote_drafts').select('id,kind,quote_id,title,total,saved_at')
    .is('saved_quote_id', null).order('saved_at', { ascending: false }).limit(100);
  return error ? json({ error: 'Não foi possível carregar os rascunhos' }, 500) : json({ drafts: data });
}

export async function PUT(req: NextRequest) {
  const db = await session(req);
  if (!db) return json({ error: 'Sessão expirada' }, 401);
  const text = await req.text();
  if (text.length > 400_000) return json({ error: 'Rascunho grande demais' }, 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: 'Rascunho inválido' }, 400); }
  const parsed = draftSchema.safeParse(body);
  if (!parsed.success) return json({ error: 'Rascunho inválido' }, 400);
  const { data, error } = await db.rpc('save_quote_draft', { p: parsed.data });
  return error ? json({ error: 'Não foi possível salvar o rascunho' }, 500) : json(data);
}

export async function DELETE(req: NextRequest) {
  const db = await session(req);
  if (!db) return json({ error: 'Sessão expirada' }, 401);
  const id = req.nextUrl.searchParams.get('id') ?? '';
  if (!z.uuid().safeParse(id).success) return json({ error: 'Rascunho inválido' }, 400);
  const { error } = await db.from('quote_drafts').delete().eq('id', id);
  return error ? json({ error: 'Não foi possível descartar o rascunho' }, 500) : json({ ok: true });
}
