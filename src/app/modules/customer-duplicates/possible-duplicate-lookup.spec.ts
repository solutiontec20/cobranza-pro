import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  PossibleDuplicateCustomer,
  PossibleDuplicateQuery,
} from '../../core/models/possible-duplicate.model';
import {
  POSSIBLE_DUPLICATE_REPOSITORY,
  PossibleDuplicateRepository,
} from '../../core/repositories/possible-duplicate.repository';
import {
  injectPossibleDuplicateLookup,
  POSSIBLE_DUPLICATE_TYPING_DELAY_MS,
} from './possible-duplicate-lookup';

const match: PossibleDuplicateCustomer = {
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

describe('injectPossibleDuplicateLookup', () => {
  const find = vi.fn<PossibleDuplicateRepository['find']>();
  let query: ReturnType<typeof signal<PossibleDuplicateQuery | null>>;

  function createLookup() {
    TestBed.configureTestingModule({
      providers: [{ provide: POSSIBLE_DUPLICATE_REPOSITORY, useValue: { find } }],
    });
    return runInInjectionContext(TestBed.inject(Injector), () =>
      injectPossibleDuplicateLookup(() => query()),
    );
  }

  async function settle(milliseconds = 0) {
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(milliseconds);
  }

  beforeEach(() => {
    vi.useFakeTimers();
    find.mockReset().mockResolvedValue([match]);
    query = signal<PossibleDuplicateQuery | null>(null);
  });

  afterEach(() => vi.useRealTimers());

  it('waits for a pause in typing and looks up only what the rules can compare', async () => {
    const lookup = createLookup();

    query.set({ dni: '4568', fullName: 'Wilder', phone: '91' });
    await settle(POSSIBLE_DUPLICATE_TYPING_DELAY_MS);
    query.set({ dni: '4568952', fullName: 'wilder  FRÍAS', phone: '+51 918 845 314' });
    await settle(POSSIBLE_DUPLICATE_TYPING_DELAY_MS - 1);
    query.set({ dni: '45689523', fullName: 'wilder  FRÍAS ruiz', phone: '+51 918 845 314' });
    await settle(POSSIBLE_DUPLICATE_TYPING_DELAY_MS - 1);

    expect(find).not.toHaveBeenCalled();

    await settle(1);

    expect(find).toHaveBeenCalledExactlyOnceWith(
      { dni: '45689523', fullName: 'wilder frias ruiz', phone: '918845314' },
      expect.any(AbortSignal),
    );
    expect(lookup.matches()).toEqual([match]);
  });

  it('looks up right away when asked, for example after the database reported a match', async () => {
    query.set({ dni: '', fullName: 'Wilder Frías Ruiz', phone: '' });
    const lookup = createLookup();
    await settle();

    lookup.refresh();
    await settle();

    expect(find).toHaveBeenCalledOnce();
    expect(lookup.matches()).toEqual([match]);
  });

  it('clears the warning when the form stops looking up and hides it when a lookup fails', async () => {
    query.set({ dni: '', fullName: 'Wilder Frías Ruiz', phone: '' });
    const lookup = createLookup();
    await settle(POSSIBLE_DUPLICATE_TYPING_DELAY_MS);
    expect(lookup.matches()).toEqual([match]);

    query.set(null);
    await settle();
    expect(lookup.matches()).toEqual([]);

    find.mockRejectedValue(new Error('offline'));
    query.set({ dni: '', fullName: 'Ana Torres Vega', phone: '' });
    await settle(POSSIBLE_DUPLICATE_TYPING_DELAY_MS);
    expect(lookup.matches()).toEqual([]);
  });
});
