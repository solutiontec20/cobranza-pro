/** What the person filling a customer form typed so far. */
export interface PossibleDuplicateQuery {
  dni: string;
  fullName: string;
  phone: string;
}

/** An existing customer that may be the person being registered, and the rules it matched. */
export interface PossibleDuplicateCustomer {
  customerId: string;
  dni: string;
  fullName: string;
  phone: string;
  collectorName: string;
  active: boolean;
  hasActiveLoan: boolean;
  sameDocument: boolean;
  sameName: boolean;
  samePhone: boolean;
  similarDocument: boolean;
}

export interface PossibleDuplicatePairCustomer {
  customerId: string;
  dni: string;
  fullName: string;
  phone: string;
  collectorName: string;
  active: boolean;
  hasActiveLoan: boolean;
  createdAt: string;
}

/** Two customers that may be the same person; `customer` was registered after `match`. */
export interface PossibleDuplicatePair {
  customer: PossibleDuplicatePairCustomer;
  match: PossibleDuplicatePairCustomer;
  /** Why `customer` was registered anyway, when the creation was confirmed. */
  confirmationReason: string | null;
  sameName: boolean;
  samePhone: boolean;
  similarDocument: boolean;
}
