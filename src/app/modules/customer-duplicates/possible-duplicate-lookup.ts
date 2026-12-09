import { computed, inject, signal, Signal, untracked } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { debounce, map, merge, Observable, of, Subject, switchMap, timer } from 'rxjs';
import { toSearchWords } from '../../core/calculations/text';
import {
  PossibleDuplicateCustomer,
  PossibleDuplicateQuery,
} from '../../core/models/possible-duplicate.model';
import { POSSIBLE_DUPLICATE_REPOSITORY } from '../../core/repositories/possible-duplicate.repository';

/** Pause after the last keystroke before looking up, so typing does not query every letter. */
export const POSSIBLE_DUPLICATE_TYPING_DELAY_MS = 400;

export interface PossibleDuplicateLookup {
  /** Customers that may be the person being registered; empty while nothing comparable was typed. */
  readonly matches: Signal<readonly PossibleDuplicateCustomer[]>;
  /** Looks up the current data right away, without waiting for the typing pause. */
  refresh(): void;
}

/**
 * Keeps the "¿Es este cliente?" matches of a customer form up to date. `query` returns null while
 * the form must not look up (closed dialog, editing an existing client). Runs in an injection
 * context and stops with it. The database repeats the check on save, so a failed lookup only hides
 * the warning.
 */
export function injectPossibleDuplicateLookup(
  query: () => PossibleDuplicateQuery | null,
): PossibleDuplicateLookup {
  const repository = inject(POSSIBLE_DUPLICATE_REPOSITORY);
  const matches = signal<readonly PossibleDuplicateCustomer[]>([]);
  const comparable = computed(() => comparableQuery(query()), { equal: sameQuery });
  const refreshes = new Subject<void>();

  const lookUp = (current: PossibleDuplicateQuery) =>
    new Observable<PossibleDuplicateCustomer[]>((subscriber) => {
      const controller = new AbortController();
      repository.find(current, controller.signal).then(
        (found) => {
          subscriber.next(found);
          subscriber.complete();
        },
        () => {
          subscriber.next([]);
          subscriber.complete();
        },
      );
      return () => controller.abort();
    });

  merge(
    // Clearing is immediate; only new data waits for the typing pause.
    toObservable(comparable).pipe(
      debounce((current) => (current ? timer(POSSIBLE_DUPLICATE_TYPING_DELAY_MS) : of(0))),
    ),
    refreshes.pipe(map(() => untracked(comparable))),
  )
    .pipe(
      switchMap((current) => (current ? lookUp(current) : of([]))),
      takeUntilDestroyed(),
    )
    .subscribe((found) => matches.set(found));

  return { matches: matches.asReadonly(), refresh: () => refreshes.next() };
}

/** The parts the database rules can compare, or null when none of them can match yet. */
function comparableQuery(query: PossibleDuplicateQuery | null): PossibleDuplicateQuery | null {
  if (!query) return null;

  const dni = query.dni.trim();
  const phoneDigits = query.phone.replace(/\D/g, '');
  const words = toSearchWords(query.fullName);
  const comparable: PossibleDuplicateQuery = {
    dni: /^\d{8}$/.test(dni) ? dni : '',
    fullName: words.length >= 2 ? words.join(' ') : '',
    phone: /^(?:51)?9\d{8}$/.test(phoneDigits) ? phoneDigits.slice(-9) : '',
  };

  return comparable.dni || comparable.fullName || comparable.phone ? comparable : null;
}

function sameQuery(
  left: PossibleDuplicateQuery | null,
  right: PossibleDuplicateQuery | null,
): boolean {
  return (
    left === right ||
    (left !== null &&
      right !== null &&
      left.dni === right.dni &&
      left.fullName === right.fullName &&
      left.phone === right.phone)
  );
}
