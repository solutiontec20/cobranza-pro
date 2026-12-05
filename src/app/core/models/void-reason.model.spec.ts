import { resolveVoidReason } from './void-reason.model';

describe('void reasons', () => {
  it('resolves predefined reasons to their auditable label', () => {
    expect(resolveVoidReason('payment_duplicate', '')).toBe('Pago registrado por duplicado');
    expect(resolveVoidReason('loan_not_disbursed', '')).toBe('Desembolso no realizado');
  });

  it('requires and trims the explanation when Other is selected', () => {
    expect(resolveVoidReason('other', '   ')).toBeNull();
    expect(resolveVoidReason('other', '  El cliente desconoció el desembolso  ')).toBe(
      'El cliente desconoció el desembolso',
    );
  });
});
