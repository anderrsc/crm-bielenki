import { describe, expect, test } from 'vitest';
import { formatBrPhone, phoneKey, samePhone, waDigits } from '@/lib/whatsapp/phone';

describe('telefones do WhatsApp x cadastro', () => {
  test('mesmo número em formatos diferentes', () => {
    expect(samePhone('5547999990000', '(47) 99999-0000')).toBe(true);
    expect(samePhone('554799990000', '(47) 99999-0000')).toBe(true); // sem o 9 extra
    expect(samePhone('5547999990000', '(48) 99999-0000')).toBe(false); // DDD diferente
    expect(samePhone('5547999990000', '')).toBe(false);
  });
  test('chave e formato', () => {
    expect(phoneKey('+55 (47) 99999-0000')).toBe('4799990000');
    expect(formatBrPhone('5547999990000')).toBe('(47) 99999-0000');
    expect(formatBrPhone('554799990000')).toBe('(47) 99999-0000');
    expect(formatBrPhone('554733710000')).toBe('(47) 3371-0000');
  });
});

import { brCity } from '@/lib/whatsapp/phone';
describe('cidade padrão', () => {
  test('Jaraguá vira Jaraguá do Sul', () => {
    for (const c of ['Jaraguá', 'jaragua', 'JARAGUA DO SUL', 'Jaraguá do Sul - SC', 'jgs']) expect(brCity(c)).toBe('Jaraguá do Sul');
    expect(brCity('Guaramirim')).toBe('Guaramirim');
  });
});

describe('numeros de outros paises', () => {
  test('americano nao vira DDD brasileiro', () => {
    expect(formatBrPhone('17472201692')).toBe('+1 (747) 220-1692');
    expect(formatBrPhone('447911123456')).toBe('+44 7911123456');
    expect(formatBrPhone('351912345678')).toBe('+351 912345678');
  });
  test('numeros brasileiros continuam iguais', () => {
    expect(formatBrPhone('5547999990000')).toBe('(47) 99999-0000');
    expect(formatBrPhone('47999990000')).toBe('(47) 99999-0000');
    expect(formatBrPhone('11999990000')).toBe('(11) 99999-0000');
    expect(formatBrPhone('1733221234')).toBe('(17) 3322-1234');
  });
  test('compara estrangeiro sem confundir com brasileiro', () => {
    expect(samePhone('17472201692', '+1 (747) 220-1692')).toBe(true);
    expect(samePhone('17472201692', '(17) 97220-1692')).toBe(false);
  });
  test('link do whatsapp so poe 55 em numero brasileiro', () => {
    expect(waDigits('(47) 99999-0000')).toBe('5547999990000');
    expect(waDigits('+1 (747) 220-1692')).toBe('17472201692');
    expect(waDigits('5547999990000')).toBe('5547999990000');
  });
});