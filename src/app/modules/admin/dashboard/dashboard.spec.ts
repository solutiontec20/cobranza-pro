import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { CollectorPerformanceEntry } from '../../../core/models/admin-dashboard.model';
import { AccessControlService } from '../../../core/services/access-control.service';
import { AdminDashboardStore } from './admin-dashboard.store';
import Dashboard from './dashboard';

const collectorPerformance: CollectorPerformanceEntry[] = [
  {
    id: 'collector-1',
    name: 'María Quispe Flores',
    dni: '12345678',
    clientsCount: 4,
    expectedToday: 40,
    collectedToday: 30,
    pendingToday: 10,
    delayedCount: 1,
  },
  {
    id: 'collector-2',
    name: 'Mario Flores',
    dni: '87654321',
    clientsCount: 3,
    expectedToday: 30,
    collectedToday: 30,
    pendingToday: 0,
    delayedCount: 0,
  },
];

describe('Dashboard page', () => {
  beforeEach(async () => {
    // jsdom has no matchMedia; the page reads it to pick the desktop layout.
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    TestBed.configureTestingModule({
      providers: [
        {
          provide: AdminDashboardStore,
          useValue: {
            summary: signal(null),
            collectorPerformance: signal(collectorPerformance),
            load: vi.fn(),
          },
        },
        { provide: AccessControlService, useValue: { can: () => true } },
      ],
    });
    TestBed.overrideComponent(Dashboard, { set: { template: '', imports: [] } });
    // The real template has @defer blocks, so its metadata resolves asynchronously.
    await TestBed.compileComponents();
  });

  afterEach(() => vi.unstubAllGlobals());

  it('finds a collector by several accent-free words in any order', () => {
    const page = TestBed.createComponent(Dashboard).componentInstance;

    page['performanceQuery'].set('flores maria');

    expect(page['filteredCollectorPerformance']().map((entry) => entry.id)).toEqual([
      'collector-1',
    ]);
  });
});
