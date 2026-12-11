import { describe, expect, test } from 'vitest';
import { fillQuickReply, quickReplyQuery } from '@/lib/quick-replies';

describe('respostas prontas', () => {
  test('coloca o primeiro nome', () => {
    expect(fillQuickReply('{nome}, me manda uma foto', 'FABIANO silva')).toBe('Fabiano, me manda uma foto');
    expect(fillQuickReply('{nome}, me manda uma foto', '(47) 99999-0000')).toBe('Me manda uma foto');
    expect(fillQuickReply('Olá {nome}!', null)).toBe('Olá !'.replace(' !', '!'));
  });
  test('atalho com barra', () => {
    expect(quickReplyQuery('/pi')).toBe('pi');
    expect(quickReplyQuery('/')).toBe('');
    expect(quickReplyQuery('/pix agora')).toBeNull();
    expect(quickReplyQuery('oi')).toBeNull();
  });
});

describe('campos [entre colchetes] sem preencher (QA-008)', () => {
  test('acha o que ficou por preencher e deixa passar texto normal', async () => {
    const { unfilledPlaceholders, placeholderError } = await import('@/lib/quick-replies');
    expect(unfilledPlaceholders('Segue nossa chave Pix: [chave]. Local: [link do Google Maps]')).toEqual(['[chave]', '[link do Google Maps]']);
    expect(placeholderError('Segue nossa chave Pix: [chave].')).toMatch(/\[chave\]/);
    expect(placeholderError('Atendemos de segunda a sexta, das 8h às 18h.')).toBeNull();
    expect(placeholderError('Orçamento 1882 (50% de entrada)')).toBeNull();
  });
  test('os atalhos que já vêm prontos não carregam campo por preencher', async () => {
    const { QUICK_REPLY_DEFAULTS, unfilledPlaceholders } = await import('@/lib/quick-replies');
    for (const r of QUICK_REPLY_DEFAULTS) expect(unfilledPlaceholders(r.body), r.shortcut).toEqual([]);
  });
});
