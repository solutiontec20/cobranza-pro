import { TestBed } from '@angular/core/testing';
import { FunctionsHttpError } from '@supabase/supabase-js';

import { SUPABASE } from '../supabase/supabase-client';
import { SupabaseCollectorRepository } from './supabase-collector.repository';

const updateInput = {
  collectorId: 'collector-1',
  fullName: 'Cobrador Uno',
  phone: '912345678',
  reason: 'Cambió de número de celular.',
};

const deactivateInput = {
  collectorId: 'collector-1',
  active: false,
  reason: 'Dejó la empresa.',
};

const resetPinInput = { collectorId: 'collector-1', reason: 'Olvidó su PIN.' };

describe('SupabaseCollectorRepository', () => {
  const rpc = vi.fn();
  const invoke = vi.fn();
  let repository: SupabaseCollectorRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        SupabaseCollectorRepository,
        { provide: SUPABASE, useValue: { rpc, functions: { invoke } } },
      ],
    });
    repository = TestBed.inject(SupabaseCollectorRepository);
  });

  it.each([
    [
      '42501',
      'COLLECTOR_UPDATE_FORBIDDEN',
      'AUTH_UNAUTHORIZED',
      'Solo un administrador puede editar los datos del cobrador.',
    ],
    ['22023', 'COLLECTOR_UPDATE_REASON_REQUIRED', 'VALIDATION', 'Ingresá el motivo de la edición.'],
    ['P0002', 'COLLECTOR_NOT_FOUND', 'VALIDATION', 'No se encontró el cobrador.'],
    ['22023', 'COLLECTOR_NAME_REQUIRED', 'VALIDATION', 'Ingresá el nombre completo del cobrador.'],
    [
      '22023',
      'COLLECTOR_PHONE_INVALID',
      'VALIDATION',
      'El teléfono debe contener 9 dígitos e iniciar en 9.',
    ],
  ])(
    'translates the %s %s profile update error',
    async (code, message, expectedCode, expectedMessage) => {
      rpc.mockResolvedValueOnce({
        data: null,
        error: { code, message, details: null, hint: null },
      });

      await expect(repository.update(updateInput)).rejects.toMatchObject({
        code: expectedCode,
        message: expectedMessage,
      });
    },
  );

  it('shows the Spanish fallback instead of an unexpected database message on update', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '57014',
        message: 'canceling statement due to statement timeout',
        details: null,
        hint: null,
      },
    });

    await expect(repository.update(updateInput)).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'No se pudo editar el cobrador.',
    });
  });

  it('rejects a profile update that returns no collector', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null });

    await expect(repository.update(updateInput)).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'La edición no devolvió el cobrador actualizado.',
    });
  });

  it('explains that a collector with active customers cannot be deactivated', async () => {
    rpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: 'P0001',
        message: 'COLLECTOR_HAS_ACTIVE_CUSTOMERS',
        details: 'The collector has 3 active customer(s) assigned.',
        hint: null,
      },
    });

    await expect(repository.setActive(deactivateInput)).rejects.toMatchObject({
      code: 'VALIDATION',
      message:
        'No podés desactivar al cobrador mientras tenga clientes activos. Reasigná su cartera primero.',
    });
  });

  it('rejects a status change that returns no collector', async () => {
    rpc.mockResolvedValueOnce({ data: [], error: null });

    await expect(repository.setActive(deactivateInput)).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'La actualización no devolvió el cobrador.',
    });
  });

  it('rejects a collector creation response without the created collector', async () => {
    invoke.mockResolvedValueOnce({ data: {}, error: null });

    await expect(
      repository.create({
        fullName: 'Cobrador Uno',
        dni: '45678901',
        phone: null,
        temporaryPin: '482917',
      }),
    ).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'La creación no devolvió el cobrador registrado.',
    });
  });

  it('shows the message returned by the PIN reset function', async () => {
    invoke.mockResolvedValueOnce({
      data: null,
      error: new FunctionsHttpError(
        new Response(JSON.stringify({ message: 'Seleccioná un cobrador.' }), { status: 400 }),
      ),
    });

    await expect(repository.resetPin(resetPinInput)).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'Seleccioná un cobrador.',
    });
  });

  it('rejects a PIN reset response without a temporary PIN', async () => {
    invoke.mockResolvedValueOnce({
      data: { collectorId: 'collector-1', collectorName: 'Cobrador Uno' },
      error: null,
    });

    await expect(repository.resetPin(resetPinInput)).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'El restablecimiento no devolvió un PIN temporal.',
    });
  });
});
