import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MessageService } from 'primeng/api';
import {
  CreateCollectorClientInput,
  CreateCollectorClientResult,
} from '../../../core/models/collector-portfolio.model';
import { PossibleDuplicateCustomer } from '../../../core/models/possible-duplicate.model';
import {
  POSSIBLE_DUPLICATE_REPOSITORY,
  PossibleDuplicateRepository,
} from '../../../core/repositories/possible-duplicate.repository';
import { CollectionDashboardStore } from '../collection-dashboard.store';
import CollectorClients from './clients';

const ownCustomer: PossibleDuplicateCustomer = {
  customerId: 'customer-1',
  dni: '45211011',
  fullName: 'Moises Elias Verastegui Santacruz',
  phone: '918845314',
  collectorName: 'Iván Chico Perez',
  active: true,
  hasActiveLoan: false,
  sameDocument: false,
  sameName: false,
  samePhone: true,
  similarDocument: true,
};

const created: CreateCollectorClientResult = {
  customerId: 'customer-9',
  loanId: 'loan-9',
  totalAmount: 120,
  baseInstallmentAmount: 5,
  lastInstallmentAmount: 5,
  firstDueOn: '2026-12-09',
};

describe('CollectorClients', () => {
  const create =
    vi.fn<(input: CreateCollectorClientInput) => Promise<CreateCollectorClientResult | null>>();
  const find = vi.fn<PossibleDuplicateRepository['find']>();
  const navigate = vi.fn();

  beforeEach(async () => {
    create.mockReset().mockResolvedValue(created);
    find.mockReset().mockResolvedValue([]);
    navigate.mockReset().mockResolvedValue(true);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: CollectionDashboardStore,
          useValue: {
            load: vi.fn().mockResolvedValue(undefined),
            clearError: vi.fn(),
            create,
            saving: signal(false),
            error: signal(null),
            loading: signal(false),
            filteredClients: signal([]),
          },
        },
        { provide: POSSIBLE_DUPLICATE_REPOSITORY, useValue: { find } },
        { provide: Router, useValue: { navigate } },
        { provide: MessageService, useValue: { add: vi.fn() } },
      ],
    });
    TestBed.overrideComponent(CollectorClients, { set: { template: '', imports: [] } });
    await TestBed.compileComponents();
  });

  async function openNewClientForm() {
    const fixture = TestBed.createComponent(CollectorClients);
    const page = fixture.componentInstance;
    await fixture.whenStable();
    page['openCreateDialog']();
    return { fixture, page };
  }

  it('accepts only an 8-digit DNI and a mobile of 9 digits that starts with 9', async () => {
    const { page } = await openNewClientForm();

    page['clientModel'].update((model) => ({ ...model, dni: '1234567890', phone: '45544192' }));

    expect(
      page['clientForm']
        .dni()
        .errors()
        .map((error) => error.message),
    ).toEqual(['El DNI debe contener 8 dígitos.']);
    expect(
      page['clientForm']
        .phone()
        .errors()
        .map((error) => error.message),
    ).toEqual(['El teléfono debe contener 9 dígitos e iniciar en 9.']);

    page['clientModel'].update((model) => ({ ...model, dni: '27182818', phone: '955555555' }));

    expect(page['clientForm'].dni().errors()).toEqual([]);
    expect(page['clientForm'].phone().errors()).toEqual([]);
  });

  it('asks why a client like one of the portfolio is another person and sends that reason', async () => {
    find.mockResolvedValue([ownCustomer]);
    const { fixture, page } = await openNewClientForm();

    page['clientModel'].update((model) => ({
      ...model,
      dni: '40211011',
      fullName: 'Pedro Nuevo Cliente',
      phone: '918845314',
      address: 'Av. Cobrador A',
    }));
    fixture.detectChanges();

    await vi.waitFor(() => expect(page['possibleDuplicates'].matches()).toEqual([ownCustomer]), {
      timeout: 2000,
    });
    expect(
      page['clientForm']
        .duplicateReason()
        .errors()
        .map((error) => error.message),
    ).toEqual(['Indicá por qué es otra persona (mínimo 5 caracteres).']);

    page['clientModel'].update((model) => ({
      ...model,
      duplicateReason: 'Comparten el celular de la familia',
    }));
    page['saveClient']();

    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        dni: '40211011',
        duplicateReason: 'Comparten el celular de la familia',
      }),
    );
  });

  it('opens the existing client instead of registering it again', async () => {
    const { page } = await openNewClientForm();

    page['openExistingClient']('customer-1');

    expect(page['dialogVisible']()).toBe(false);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/cobrador/cliente', 'customer-1']);
    expect(create).not.toHaveBeenCalled();
  });

  it('registers a client without matches as before, without asking for a reason', async () => {
    const { fixture, page } = await openNewClientForm();

    page['clientModel'].update((model) => ({
      ...model,
      dni: '27182818',
      fullName: 'Ana Torres Vega',
      phone: '934567812',
      address: 'Av. Cobrador A',
    }));
    fixture.detectChanges();
    await vi.waitFor(() => expect(find).toHaveBeenCalled(), { timeout: 2000 });

    expect(page['clientForm'].duplicateReason().errors()).toEqual([]);

    page['saveClient']();

    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ dni: '27182818', phone: '934567812', duplicateReason: '' }),
    );
  });
});
