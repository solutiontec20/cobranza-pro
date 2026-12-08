import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AccessControlService } from '../../../core/services/access-control.service';
import Audit from './audit';
import { AuditStore } from './audit.store';

describe('Audit', () => {
  const showCustomerHistory = vi.fn<AuditStore['showCustomerHistory']>();
  const setCustomerSearch = vi.fn<AuditStore['setCustomerSearch']>();

  function createPage(queryParams: Record<string, string>) {
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AuditStore,
          useValue: {
            showCustomerHistory,
            setCustomerSearch,
            customerSearch: signal(''),
            events: signal([]),
            actors: signal([]),
            page: signal(0),
            pageSize: 50,
          },
        },
        { provide: AccessControlService, useValue: { can: () => true } },
        {
          provide: ActivatedRoute,
          useValue: { queryParamMap: new BehaviorSubject(convertToParamMap(queryParams)) },
        },
      ],
    });
    TestBed.overrideTemplate(Audit, '');
    return TestBed.createComponent(Audit);
  }

  beforeEach(() => {
    showCustomerHistory.mockReset();
    setCustomerSearch.mockReset();
  });

  it('opens the history of the customer named in the link', async () => {
    const fixture = createPage({ cliente: ' 12345678 ' });
    await fixture.whenStable();

    expect(showCustomerHistory).toHaveBeenCalledExactlyOnceWith('12345678');
  });

  it('keeps the current filters when the link names no customer', async () => {
    const fixture = createPage({});
    await fixture.whenStable();

    expect(showCustomerHistory).not.toHaveBeenCalled();
  });

  it('applies the customer text only when the user searches, not on every keystroke', async () => {
    const fixture = createPage({});
    const page = fixture.componentInstance;
    await fixture.whenStable();
    const type = (value: string) =>
      page['updateCustomerDraft']({ target: { value } } as unknown as Event);

    type('4');
    type('4567');
    await fixture.whenStable();
    expect(setCustomerSearch).not.toHaveBeenCalled();

    page['searchCustomer']();
    expect(setCustomerSearch).toHaveBeenCalledExactlyOnceWith('4567');
  });
});
