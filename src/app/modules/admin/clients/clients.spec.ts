import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, ParamMap, Router, convertToParamMap } from '@angular/router';
import { MessageService } from 'primeng/api';
import { BehaviorSubject } from 'rxjs';
import { AccessControlService } from '../../../core/services/access-control.service';
import Clients from './clients';
import { ClientsStore } from './clients.store';

describe('Clients', () => {
  const initialize = vi.fn<(collectorId?: string | null) => Promise<void>>();
  const setCollectorFilter = vi.fn<(collectorId: string | null) => Promise<void>>();
  const setSearch = vi.fn<(search: string) => Promise<void>>();
  let queryParamMap: BehaviorSubject<ParamMap>;

  beforeEach(async () => {
    initialize.mockReset().mockResolvedValue(undefined);
    setCollectorFilter.mockReset().mockResolvedValue(undefined);
    setSearch.mockReset().mockResolvedValue(undefined);
    queryParamMap = new BehaviorSubject(convertToParamMap({ collectorId: 'collector-1' }));

    TestBed.configureTestingModule({
      providers: [
        {
          provide: ClientsStore,
          useValue: { initialize, setCollectorFilter, setSearch, clients: signal([]) },
        },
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
});
