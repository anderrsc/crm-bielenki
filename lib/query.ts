export function pageNumber(value?: string) {
  const page = Number(value ?? 1);
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

/** Texto sem acentos e em minúsculas, para comparar o que foi digitado. */
export const foldText = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

const ACCENTS: Record<string, string> = { a: 'aáàâãä', c: 'cç', e: 'eéèêë', i: 'iíìîï', n: 'nñ', o: 'oóòôõö', u: 'uúùûü' };

/**
 * Expressão para o filtro `imatch` (ignora maiúsculas) que acha o texto com ou sem acento:
 * "joao" encontra "João" e vice-versa. O que foi digitado vale ao pé da letra; vazio acha tudo.
 */
export function accentPattern(value: string) {
  return [...foldText(value)].map(ch => ACCENTS[ch] ? `[${ACCENTS[ch]}]` : ch.replace(/[\\^$.*+?()[\]{}|]/, '\\$&')).join('') || '^';
}

// PostgREST treats commas, parentheses and periods as filter syntax. Quoting
// the pattern preserves literal input instead of building extra conditions.
export function searchFilter(columns: string[], value: string) {
  const quoted = accentPattern(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  return columns.map(column => `${column}.imatch."${quoted}"`).join(',');
}
