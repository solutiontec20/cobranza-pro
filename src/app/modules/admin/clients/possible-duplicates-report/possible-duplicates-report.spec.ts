import { TestBed } from '@angular/core/testing';
import { PossibleDuplicatePair } from '../../../../core/models/possible-duplicate.model';
import {
  POSSIBLE_DUPLICATE_REPOSITORY,
  PossibleDuplicateRepository,
} from '../../../../core/repositories/possible-duplicate.repository';
import { PossibleDuplicatesReport } from './possible-duplicates-report';

const pair: PossibleDuplicatePair = {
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
  confirmationReason: 'Es su padre, otra persona',
  sameName: true,
  samePhone: true,
  similarDocument: false,
};

describe('PossibleDuplicatesReport', () => {
  const listPairs = vi.fn<PossibleDuplicateRepository['listPairs']>();

  beforeEach(() => {
    listPairs.mockReset();
    TestBed.configureTestingModule({
      providers: [{ provide: POSSIBLE_DUPLICATE_REPOSITORY, useValue: { listPairs } }],
    });
  });

  async function render() {
    const fixture = TestBed.createComponent(PossibleDuplicatesReport);
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('shows each pair with both customers, why they match and the confirmation reason', async () => {
    listPairs.mockResolvedValue([pair]);
    const fixture = await render();
    const searched: string[] = [];
    fixture.componentInstance.searchClient.subscribe((dni) => searched.push(dni));
    const element: HTMLElement = fixture.nativeElement;
    const text = element.textContent ?? '';

    expect(text).toContain('1 caso para revisar');
    expect(text).toContain('Mismo nombre');
    expect(text).toContain('Mismo teléfono');
    expect(text).not.toContain('DNI parecido');
    expect(text).toContain('Registrado después');
    expect(text).toContain('DNI 45689523 · 918845314');
    expect(text).toContain('Registrado antes');
    expect(text).toContain('DNI 19256120 · Sin teléfono');
    expect(text).toContain('Cobrador: Miguel Erasmo Nizama');
    expect(text).toContain('Inactivo');
    expect(text).toContain('Registrado igual porque: Es su padre, otra persona');

    const searchButtons = [...element.querySelectorAll('button')].filter((button) =>
      button.textContent?.includes('Buscar en Clientes'),
    );
    searchButtons[1].click();
    expect(searched).toEqual(['19256120']);
  });

  it('says when there is nothing to review and offers a retry when loading fails', async () => {
    listPairs.mockResolvedValueOnce([]);
    const empty = await render();
    expect(empty.nativeElement.textContent).toContain('No hay posibles duplicados.');

    listPairs.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([pair]);
    const failed = await render();
    const element: HTMLElement = failed.nativeElement;
    expect(element.querySelector('[role="alert"]')).not.toBeNull();

    [...element.querySelectorAll('button')]
      .find((button) => button.textContent?.includes('Reintentar'))
      ?.click();
    await failed.whenStable();
    failed.detectChanges();

    expect(listPairs).toHaveBeenCalledTimes(3);
    expect(element.textContent).toContain('1 caso para revisar');
  });
});
