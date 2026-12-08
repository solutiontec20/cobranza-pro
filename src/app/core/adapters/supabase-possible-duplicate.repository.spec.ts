import { TestBed } from '@angular/core/testing';
import { SUPABASE } from '../supabase/supabase-client';
import { SupabasePossibleDuplicateRepository } from './supabase-possible-duplicate.repository';

describe('SupabasePossibleDuplicateRepository', () => {
  const abortSignal = vi.fn();
  const rpc = vi.fn();
  let repository: SupabasePossibleDuplicateRepository;

  const respond = (response: { data: unknown; error: unknown }) => {
    const request = Object.assign(Promise.resolve(response), { abortSignal });
    abortSignal.mockReturnValue(request);
    rpc.mockReturnValue(request);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [SupabasePossibleDuplicateRepository, { provide: SUPABASE, useValue: { rpc } }],
    });
    repository = TestBed.inject(SupabasePossibleDuplicateRepository);
  });

  it('looks up what was typed and maps every match with its reasons', async () => {
    respond({
      data: [
        {
          customer_id: 'customer-1',
          document_number: '45211011',
          full_name: 'Moises Elias Verastegui',
          phone: null,
          collector_name: 'Iván Chico Perez',
          active: false,
          has_active_loan: false,
          same_document: false,
          same_name: false,
          same_phone: false,
          similar_document: true,
        },
      ],
      error: null,
    });
    const controller = new AbortController();

    await expect(
      repository.find({ dni: ' 40211011 ', fullName: '  moises  ', phone: '' }, controller.signal),
    ).resolves.toEqual([
      {
        customerId: 'customer-1',
        dni: '45211011',
        fullName: 'Moises Elias Verastegui',
        phone: '',
        collectorName: 'Iván Chico Perez',
        active: false,
        hasActiveLoan: false,
        sameDocument: false,
        sameName: false,
        samePhone: false,
        similarDocument: true,
      },
    ]);
    expect(rpc).toHaveBeenCalledWith('find_possible_duplicate_customers', {
      p_document_number: '40211011',
      p_full_name: 'moises',
      p_phone: undefined,
    });
    expect(abortSignal).toHaveBeenCalledWith(controller.signal);
  });

  it('maps each pair of the report with the newer customer first', async () => {
    respond({
      data: [
        {
          customer_id: 'customer-2',
          document_number: '45689523',
          full_name: 'Wilder Frías Ruiz',
          phone: '918845314',
          collector_name: 'Iván Chico Perez',
          active: true,
          has_active_loan: true,
          created_at: '2026-11-24T15:00:00Z',
          confirmation_reason: null,
          match_customer_id: 'customer-1',
          match_document_number: '19256120',
          match_full_name: 'Wilder Frías Ruiz',
          match_phone: null,
          match_collector_name: 'Miguel Erasmo Nizama',
          match_active: false,
          match_has_active_loan: false,
          match_created_at: '2026-11-19T15:00:00Z',
          same_name: true,
          same_phone: false,
          similar_document: false,
        },
      ],
      error: null,
    });

    await expect(repository.listPairs()).resolves.toEqual([
      {
        customer: {
          customerId: 'customer-2',
          dni: '45689523',
          fullName: 'Wilder Frías Ruiz',
          phone: '918845314',
          collectorName: 'Iván Chico Perez',
          active: true,
          hasActiveLoan: true,
          createdAt: '2026-11-24T15:00:00Z',
        },
        match: {
          customerId: 'customer-1',
          dni: '19256120',
          fullName: 'Wilder Frías Ruiz',
          phone: '',
          collectorName: 'Miguel Erasmo Nizama',
          active: false,
          hasActiveLoan: false,
          createdAt: '2026-11-19T15:00:00Z',
        },
        confirmationReason: null,
        sameName: true,
        samePhone: false,
        similarDocument: false,
      },
    ]);
    expect(rpc).toHaveBeenCalledWith('admin_list_possible_duplicate_customers');
  });

  it('reports missing permissions and other failures in Spanish', async () => {
    respond({
      data: null,
      error: { code: '42501', message: 'Only administrators or supervisors' },
    });
    await expect(repository.listPairs()).rejects.toMatchObject({
      code: 'AUTH_UNAUTHORIZED',
      message: 'No tenés permisos para ver estos datos.',
    });

    respond({ data: null, error: { code: '08006', message: 'connection failure' } });
    await expect(
      repository.find({ dni: '45211011', fullName: '', phone: '' }),
    ).rejects.toMatchObject({
      code: 'SUPABASE_RPC',
      message: 'No se pudieron buscar clientes parecidos.',
    });
  });
});
