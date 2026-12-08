import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, ParamMap, Router, convertToParamMap } from '@angular/router';
import { MessageService } from 'primeng/api';
import { BehaviorSubject } from 'rxjs';
import { CreateClientInput } from '../../../core/models/client.model';
import { PossibleDuplicateCustomer } from '../../../core/models/possible-duplicate.model';
import {
  POSSIBLE_DUPLICATE_REPOSITORY,
  PossibleDuplicateRepository,
} from '../../../core/repositories/possible-duplicate.repository';
import { AccessControlService } from '../../../core/services/access-control.service';
import Clients from './clients';
import { ClientsStore } from './clients.store';

const possibleDuplicate: PossibleDuplicateCustomer = {
  customerId: 'customer-1',
  dni: '19256120',
  fullName: 'Wilder Frías Ruiz',
  phone: '918845314',
  collectorName: 'Iván Chico Perez',
  active: true,
  hasActiveLoan: true,
  sameDocument: false,
  sameName: true,
  samePhone: false,
  similarDocument: false,
};

describe('Clients', () => {
  const initialize = vi.fn<(collectorId?: string | null) => Promise<void>>();
  const setCollectorFilter = vi.fn<(collectorId: string | null) => Promise<void>>();
  const setSearch = vi.fn<(search: string) => Promise<void>>();
  const create = vi.fn<(input: CreateClientInput) => Promise<boolean>>();
  const find = vi.fn<PossibleDuplicateRepository['find']>();
  let queryParamMap: BehaviorSubject<ParamMap>;

  beforeEach(async () => {
    initialize.mockReset().mockResolvedValue(undefined);
    setCollectorFilter.mockReset().mockResolvedValue(undefined);
    setSearch.mockReset().mockResolvedValue(undefined);
    create.mockReset().mockResolvedValue(true);
    find.mockReset().mockResolvedValue([]);
    queryParamMap = new BehaviorSubject(convertToParamMap({ collectorId: 'collector-1' }));

    TestBed.configureTestingModule({
      providers: [
        {
          provide: ClientsStore,
          useValue: {
            initialize,
            setCollectorFilter,
            setSearch,
            create,
            clearError: vi.fn(),
            clients: signal([]),
            collectors: signal([{ id: 'collector-1', fullName: 'Iván Chico Perez' }]),
            saving: signal(false),
          },
        },
        { provide: POSSIBLE_DUPLICATE_REPOSITORY, useValue: { find } },
        { provide: AccessControlService, useValue: { can: () => false, canAny: () => false } },
        { provide: MessageService, useValue: { add: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        {
          provide: ActivatedRoute,
          useValue: {
            queryParamMap,
            snapshot: { queryParamMap: queryParamMap.value },
          },
        },
      ],
    });
    TestBed.overrideTemplate(Clients, '');
    await TestBed.compileComponents();
  });

  it('follows the collector filter in the URL', async () => {
    const fixture = TestBed.createComponent(Clients);
    await fixture.whenStable();

    expect(initialize).toHaveBeenCalledExactlyOnceWith('collector-1');

    queryParamMap.next(convertToParamMap({ collectorId: 'collector-2' }));
    await fixture.whenStable();
    expect(setCollectorFilter).toHaveBeenLastCalledWith('collector-2');

    queryParamMap.next(convertToParamMap({}));
    await fixture.whenStable();
    expect(setCollectorFilter).toHaveBeenLastCalledWith(null);
  });

  it('syncs the store with the empty search box when the page opens again', async () => {
    const fixture = TestBed.createComponent(Clients);
    await fixture.whenStable();

    // The route-level store outlives the page, so a previous search must not survive a revisit.
    await vi.waitFor(() => expect(setSearch).toHaveBeenCalledExactlyOnceWith(''), {
      timeout: 1000,
    });
  });

  it('sends only the last search text to the store once the typing pauses', async () => {
    const fixture = TestBed.createComponent(Clients);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    const type = (value: string) => page['updateSearch']({ target: { value } } as unknown as Event);

    type('a');
    await fixture.whenStable();
    type('an');
    await fixture.whenStable();
    type('ana');
    await fixture.whenStable();

    expect(setSearch).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(setSearch).toHaveBeenCalled(), { timeout: 1000 });
    expect(setSearch).toHaveBeenCalledExactlyOnceWith('ana');
  });

  it('accepts only an 8-digit DNI and a mobile of 9 digits that starts with 9', async () => {
    const fixture = TestBed.createComponent(Clients);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    page['openCreateDialog']();

    page['clientModel'].update((model) => ({ ...model, dni: '123456789', phone: '812345678' }));

    expect(page['clientForm'].dni().errors().map((error) => error.message)).toEqual([
      'El DNI debe contener 8 dígitos.',
    ]);
    expect(page['clientForm'].phone().errors().map((error) => error.message)).toEqual([
      'El teléfono debe contener 9 dígitos e iniciar en 9.',
    ]);

    page['clientModel'].update((model) => ({ ...model, dni: '12345678', phone: '' }));

    expect(page['clientForm'].dni().errors()).toEqual([]);
    expect(page['clientForm'].phone().errors()).toEqual([]);
  });

  it('asks why a possible duplicate is another person and registers it with that reason', async () => {
    find.mockResolvedValue([possibleDuplicate]);
    const fixture = TestBed.createComponent(Clients);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    page['openCreateDialog']();

    page['clientModel'].update((model) => ({
      ...model,
      dni: '45689523',
      fullName: 'Wilder Frías Ruiz',
      collectorId: 'collector-1',
      address: 'Jr. B',
    }));
    fixture.detectChanges();

    await vi.waitFor(() => expect(page['possibleDuplicates'].matches()).toEqual([possibleDuplicate]), {
      timeout: 2000,
    });
    expect(find).toHaveBeenLastCalledWith(
      { dni: '45689523', fullName: 'wilder frias ruiz', phone: '' },
      expect.any(AbortSignal),
    );
    expect(page['clientForm'].duplicateReason().errors().map((error) => error.message)).toEqual([
      'Indicá por qué es otra persona (mínimo 5 caracteres).',
    ]);

    page['clientModel'].update((model) => ({ ...model, duplicateReason: 'Es su padre, otra persona' }));
    page['saveClient']();

    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ dni: '45689523', duplicateReason: 'Es su padre, otra persona' }),
    );
  });

  it('registers a client without matches as before, without asking for a reason', async () => {
    const fixture = TestBed.createComponent(Clients);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    page['openCreateDialog']();

    page['clientModel'].update((model) => ({
      ...model,
      dni: '70112233',
      fullName: 'Ana Torres Vega',
      phone: '934567812',
      collectorId: 'collector-1',
      address: 'Jr. C',
    }));
    fixture.detectChanges();
    await vi.waitFor(() => expect(find).toHaveBeenCalled(), { timeout: 2000 });

    expect(page['clientForm'].duplicateReason().errors()).toEqual([]);

    page['saveClient']();

    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ dni: '70112233', phone: '934567812', duplicateReason: '' }),
    );
  });
});
