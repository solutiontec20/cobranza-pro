import { InjectionToken } from '@angular/core';
import {
  PossibleDuplicateCustomer,
  PossibleDuplicatePair,
  PossibleDuplicateQuery,
} from '../models/possible-duplicate.model';

export interface PossibleDuplicateRepository {
  /** Customers that may be the person being registered; a collector only sees the own portfolio. */
  find(
    query: PossibleDuplicateQuery,
    abortSignal?: AbortSignal,
  ): Promise<PossibleDuplicateCustomer[]>;
  /** Every pair of customers that may be the same person, newest first (back office only). */
  listPairs(abortSignal?: AbortSignal): Promise<PossibleDuplicatePair[]>;
}

export const POSSIBLE_DUPLICATE_REPOSITORY = new InjectionToken<PossibleDuplicateRepository>(
  'POSSIBLE_DUPLICATE_REPOSITORY',
);
