import { TestBed } from '@angular/core/testing';
import { SUPABASE } from '../supabase/supabase-client';
import { SupabaseClientRepository } from './supabase-client.repository';

describe('SupabaseClientRepository', () => {
  const rpc = vi.fn();
  const from = vi.fn(() => {
    throw new Error('The paginated client list must not use sequential table reads.');
  });
  let repository: SupabaseClientRepository;

  beforeEach(() => {
    vi.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [SupabaseClientRepository, { provide: SUPABASE, useValue: { from, rpc } }],
    });
    repository = TestBed.inject(SupabaseClientRepository);
  });

  it('loads one client page and its financial summary through one RPC', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          id: 'client-1',
          document_number: '45678901',
          full_name: 'Ana Flores',
          phone: null,
          address: 'Av. Principal 123',
          notes: null,
          collector_id: 'collector-1',
          collector_name: 'María Quispe',
          active: true,
          created_at: '2026-10-20T00:00:00Z',
          outstanding_amount: 110,
          max_overdue_days: 6,
          is_blacklisted: true,
          total_count: 90,
        },
      ],
      error: null,
    });

    await expect(
      repository.list({
        pageIndex: 1,
        pageSize: 10,
        search: ' Ana ',
        collectorId: 'collector-1',
      }),
    ).resolves.toEqual({
      items: [
        {
          id: 'client-1',
          dni: '45678901',
          fullName: 'Ana Flores',
          phone: '',
          address: 'Av. Principal 123',
          collectorId: 'collector-1',
          collectorName: 'María Quispe',
          notes: '',
          active: true,
          createdAt: '2026-10-20T00:00:00Z',
          outstandingAmount: 110,
          overdueDays: 6,
          isBlacklisted: true,
        },
      ],
      total: 90,
    });
    expect(rpc).toHaveBeenCalledOnce();
    expect(rpc).toHaveBeenCalledWith('admin_list_clients_page', {
      p_page_index: 1,
      p_page_size: 10,
      p_search: 'Ana',
      p_collector_id: 'collector-1',
    });
    expect(from).not.toHaveBeenCalled();
  });

  it('preserves the filtered total when the requested page is empty', async () => {
    rpc.mockResolvedValue({
      data: [
        {
          id: null,
          document_number: null,
          full_name: null,
          phone: null,
          address: null,
          notes: null,
          collector_id: null,
          collector_name: null,
          active: null,
          created_at: null,
          outstanding_amount: null,
          max_overdue_days: null,
          is_blacklisted: null,
          total_count: 3,
        },
      ],
      error: null,
    });

    await expect(
      repository.list({ pageIndex: 10, pageSize: 10, search: '', collectorId: null }),
    ).resolves.toEqual({ items: [], total: 3 });
  });
});

describe('SupabaseClientRepository creation', () => {
  const single = vi.fn();
  const select = vi.fn(() => ({ single }));
  const insert = vi.fn((_row: Record<string, unknown>) => ({ select }));
  const from = vi.fn(() => ({ insert }));
  const getUser = vi.fn();
  let repository: SupabaseClientRepository;

  const input = {
    dni: '45689523',
    fullName: 'Wilder Frías Ruiz',
    phone: '918000111',
    address: 'Jr. B',
    collectorId: 'collector-1',
    notes: '',
  };
  const savedRow = {
    id: 'client-9',
    document_number: '45689523',
    full_name: 'Wilder Frías Ruiz',
    phone: '918000111',
    address: 'Jr. B',
    collector_id: 'collector-1',
    notes: null,
    active: true,
    created_at: '2026-12-08T15:00:00Z',
  };

  beforeEach(() => {
    vi.clearAllMocks();
    getUser.mockResolvedValue({ data: { user: { id: 'admin-1' } }, error: null });
    TestBed.configureTestingModule({
      providers: [
        SupabaseClientRepository,
        { provide: SUPABASE, useValue: { from, rpc: vi.fn(), auth: { getUser } } },
      ],
    });
    repository = TestBed.inject(SupabaseClientRepository);
  });

  it('sends the reason that confirms a possible duplicate, and none when it was not needed', async () => {
    single.mockResolvedValue({ data: savedRow, error: null });

    await repository.create({ ...input, duplicateReason: '  Es su padre, otra persona  ' });
    await repository.create(input);

    expect(insert.mock.calls.map(([row]) => row['duplicate_confirmation_reason'])).toEqual([
      'Es su padre, otra persona',
      null,
    ]);
  });

  it.each([
    ['Customer document must contain 8 digits', 'El DNI debe contener 8 dígitos.'],
    [
      'Customer phone must contain 9 digits and start with 9',
      'El teléfono debe contener 9 dígitos e iniciar en 9.',
    ],
    [
      'Possible duplicate customer requires a confirmation reason',
      'Hay clientes parecidos ya registrados. Revisá las coincidencias e indicá el motivo para registrarlo igual.',
    ],
    [
      'Duplicate confirmation reason must contain between 5 and 500 characters',
      'El motivo debe tener entre 5 y 500 caracteres.',
    ],
  ])('translates the creation error %s', async (databaseMessage, expectedMessage) => {
    single.mockResolvedValue({ data: null, error: { code: '22023', message: databaseMessage } });

    await expect(repository.create(input)).rejects.toMatchObject({
      code: 'VALIDATION',
      message: expectedMessage,
    });
  });
});
