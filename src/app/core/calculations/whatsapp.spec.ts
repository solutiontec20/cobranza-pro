import { describe, expect, it } from 'vitest';

import { formatWhatsAppNumber, toWhatsAppNumber, whatsAppChatUrl } from './whatsapp';

describe('toWhatsAppNumber', () => {
  it('adds the Peru country code to a 9-digit mobile number', () => {
    expect(toWhatsAppNumber('987654321')).toBe('51987654321');
  });

  it('accepts numbers that already have the country code, spaces or symbols', () => {
    expect(toWhatsAppNumber('51987654321')).toBe('51987654321');
    expect(toWhatsAppNumber('+51 987 654 321')).toBe('51987654321');
    expect(toWhatsAppNumber(' 987-654-321 ')).toBe('51987654321');
  });

  it('rejects empty values, landlines and anything that is not a Peruvian mobile', () => {
    for (const phone of [
      null,
      undefined,
      '',
      '   ',
      '014567890',
      '87654321',
      '9876543210',
      '52987654321',
    ]) {
      expect(toWhatsAppNumber(phone)).toBeNull();
    }
  });
});

describe('whatsAppChatUrl', () => {
  it('builds a click-to-chat link with the encoded message', () => {
    expect(whatsAppChatUrl('51987654321', 'Hola María\n• Saldo: S/ 70.00')).toBe(
      'https://wa.me/51987654321?text=Hola%20Mar%C3%ADa%0A%E2%80%A2%20Saldo%3A%20S%2F%2070.00',
    );
  });
});

describe('formatWhatsAppNumber', () => {
  it('shows the local mobile number in groups of three', () => {
    expect(formatWhatsAppNumber('51987654321')).toBe('987 654 321');
  });
});
