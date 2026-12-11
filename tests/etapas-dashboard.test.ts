import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { countByGroup, etapaGroupFilter, groupOfEtapa, percentBr, OTHER_GROUP } from '@/lib/order-etapa-groups';

// QA-007: cada pedido ativo está em exatamente um grupo; o cartão e a lista usam a mesma tabela.
describe('grupos de etapa do dashboard', () => {
  test('toda etapa que a lista de Pedidos pode mostrar cai em um grupo (menos Cancelado/Finalizado)', () => {
    const sql = readFileSync('supabase/migrations/20261213090000_retirada_vem_do_orcamento.sql', 'utf8');
    const view = sql.slice(sql.indexOf('create or replace view public.v_order_overview'), sql.indexOf('create or replace function crm_private.sync_order_checklist'));
    const etapas = new Set<string>();
    for (const m of view.matchAll(/(?:then|else) '([^']+)'/g)) etapas.add(m[1]);
    for (const m of view.matchAll(/'(Produção: )' \|\| coalesce\(\(array\[([^\]]+)\]\)/g)) for (const n of m[2].split(',')) etapas.add(m[1] + n.trim().replace(/^'|'$/g, ''));
    etapas.add('Produção: em andamento');
    expect(etapas.size).toBeGreaterThanOrEqual(14);
    expect(etapas.has('Produção: Corte')).toBe(true);
    const orphan = [...etapas].filter(e => !['Cancelado', 'Finalizado'].includes(e) && groupOfEtapa(e) === OTHER_GROUP && !/^(Receber|Fazer|Conferir|Dizer|Validar|Revisar|Liberar|Avisar|Agendar|Registrar|Concluir|Instalação atrasada|Instalar em|Instalação marcada|Executar)/.test(e));
    expect(orphan).toEqual([]);
  });

  test('a soma dos grupos é sempre o total, com etapa desconhecida em "Outras etapas"', () => {
    const rows = [
      { etapa: 'Produção concluída', quantidade: 11 }, { etapa: 'Instalado', quantidade: 9 }, { etapa: 'Produção: Corte', quantidade: 3 },
      { etapa: 'Produção: Dobra', quantidade: 1 }, { etapa: 'Pronto para instalar', quantidade: 3 }, { etapa: 'Etapa nova qualquer', quantidade: 2 }, { etapa: null, quantidade: 1 },
    ];
    const { groups, total } = countByGroup(rows);
    expect(total).toBe(30);
    expect(groups.find(g => g.key === 'producao')?.count).toBe(4);
    expect(groups.find(g => g.key === 'outras')?.count).toBe(3);
    expect(groups.reduce((s, g) => s + g.count, 0)).toBe(total);
  });

  test('filtro da lista usa os mesmos padrões do grupo', () => {
    expect(etapaGroupFilter('producao')).toBe('etapa.like."Produção: *"');
    expect(etapaGroupFilter('corte')).toBe('etapa.eq."Aguardando liberação para corte"');
    expect(etapaGroupFilter('nao-existe')).toBeNull();
  });

  test('percentual nunca passa de 100% e usa vírgula decimal', () => {
    expect(percentBr(110, 100)).toBe('100%');
    expect(percentBr(34, 100)).toBe('34%');
    expect(percentBr(1, 3)).toBe('33,3%');
    expect(percentBr(5, 0)).toBe('0%');
  });
});
