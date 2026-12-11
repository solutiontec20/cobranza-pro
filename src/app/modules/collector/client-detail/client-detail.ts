import {
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  OnChanges,
  signal,
  SimpleChanges,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  form,
  FormField,
  max,
  maxLength,
  min,
  minLength,
  required,
  submit,
  validate,
} from '@angular/forms/signals';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { filter } from 'rxjs';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { MessageModule } from 'primeng/message';
import { PaginatorModule } from 'primeng/paginator';
import { SelectModule } from 'primeng/select';
import { SkeletonModule } from 'primeng/skeleton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import { ToastModule } from 'primeng/toast';
import {
  buildClientLoanHistory,
  ClientLoanHistoryRow,
  currentClientLoanId,
} from '../../../core/calculations/client-loan-history';
import {
  filterInstallments,
  filterPayments,
  InstallmentStatusFilter,
  pageFirst,
  pageItems,
  PaymentMethodFilter,
  PaymentStatusFilter,
} from '../../../core/calculations/loan-detail-filtering';
import {
  calculateLoanSummary,
  firstDueOn,
  toDateInput,
} from '../../../core/calculations/loan-calculations';
import { newOperationId } from '../../../core/calculations/operation-id';
import { CreateCollectorLoanResult } from '../../../core/models/collector-portfolio.model';
import { CorrectionRequestType } from '../../../core/models/correction-request.model';
import {
  LoanEditReasonCode,
  LOAN_EDIT_REASON_OPTIONS,
  resolveLoanEditReason,
} from '../../../core/models/correction-reason.model';
import {
  LoanFrequency,
  LoanInstallmentStatus,
  LoanPaymentMethod,
  LoanPaymentRecord,
  RegisterLoanPaymentResult,
  RenewLoanResult,
} from '../../../core/models/loan.model';
import {
  LOAN_VOID_REASON_OPTIONS,
  PAYMENT_VOID_REASON_OPTIONS,
  resolveVoidReason,
  VoidReasonCode,
} from '../../../core/models/void-reason.model';
import { CollectionDashboardStore } from '../collection-dashboard.store';
import { CollectionRisk } from '../collection.model';
import { CollectorLoanStore } from './collector-loan.store';
import { EsDate } from '../../../shared/pipes/es-date';
import { PenCurrency } from '../../../shared/pipes/pen-currency';
import { ClientLoanHistory } from '../../../shared/ui/client-loan-history/client-loan-history';
import { LoanStatementActions } from '../../../shared/ui/loan-statement-actions/loan-statement-actions';
import { CorrectionRequestsStore } from '../../correction-requests/correction-requests.store';
import { ClientLoanHistoryStore } from '../../loan-history/client-loan-history.store';

interface PaymentFormModel {
  amount: number;
  paymentMethod: LoanPaymentMethod;
  notes: string;
}

interface CorrectionRequestFormModel {
  reasonCode: LoanEditReasonCode | VoidReasonCode | '';
  customReason: string;
}

interface CorrectionRequestTarget {
  requestType: CorrectionRequestType;
  payment: LoanPaymentRecord | null;
}

const emptyPaymentModel = (amount = 0): PaymentFormModel => ({
  amount,
  paymentMethod: 'cash',
  notes: '',
});

interface RenewFormModel {
  principal: number;
  interestRate: number;
  frequency: LoanFrequency;
  installmentCount: number;
  startedOn: string;
}

const emptyRenewModel = (principal = 100): RenewFormModel => ({
  principal,
  interestRate: 20,
  frequency: 'daily',
  installmentCount: 24,
  startedOn: toDateInput(new Date()),
});

interface CreateLoanFormModel {
  principal: number;
  interestRate: number;
  frequency: LoanFrequency;
  installmentCount: number;
  startedOn: string;
}

const emptyCreateLoanModel = (): CreateLoanFormModel => ({
  principal: 100,
  interestRate: 20,
  frequency: 'daily',
  installmentCount: 24,
  startedOn: toDateInput(new Date()),
});

type TagSeverity = 'success' | 'warn' | 'danger' | 'secondary' | 'info';

@Component({
  selector: 'app-client-detail',
  imports: [
    ButtonModule,
    ClientLoanHistory,
    EsDate,
    DialogModule,
    FormField,
    FormsModule,
    InputNumberModule,
    LoanStatementActions,
    MessageModule,
    PaginatorModule,
    PenCurrency,
    RouterLink,
    SelectModule,
    SkeletonModule,
    TableModule,
    TagModule,
    ToastModule,
  ],
  providers: [MessageService, ClientLoanHistoryStore],
  templateUrl: './client-detail.html',
})
export default class ClientDetail implements OnChanges {
  private readonly router = inject(Router);
  private readonly messageService = inject(MessageService);
  protected readonly store = inject(CollectionDashboardStore);
  protected readonly loanStore = inject(CollectorLoanStore);
  protected readonly correctionRequestsStore = inject(CorrectionRequestsStore);
  protected readonly loanHistory = inject(ClientLoanHistoryStore);

  protected readonly loadingRows = [1, 2, 3];
  protected readonly paymentMethodOptions: Array<{ label: string; value: LoanPaymentMethod }> = [
    { label: 'Efectivo', value: 'cash' },
    { label: 'Yape', value: 'yape' },
    { label: 'Plin', value: 'plin' },
    { label: 'Transferencia', value: 'transfer' },
  ];

  readonly id = input.required<string>();
  /** Set by `cliente/:id/prestamo/:loanId`: a previous loan of the client, shown read-only. */
  readonly loanId = input<string>();
  readonly readOnly = computed(() => !!this.loanId());
  private readonly viewKey = computed(() => `${this.id()}|${this.loanId() ?? ''}`);
  private readonly resolvingLoan = signal(false);
  private initializationSequence = 0;

  readonly client = computed(() => this.store.clients().find((client) => client.id === this.id()));
  readonly entry = computed(() => this.store.entryFor(this.id()));
  readonly detail = computed(() => {
    const detail = this.loanStore.detail();
    if (detail?.client.id !== this.id()) return null;
    const loanId = this.loanId();
    return !loanId || detail.loan.id === loanId ? detail : null;
  });
  readonly loan = computed(() => this.detail()?.loan ?? null);

  readonly loading = computed(
    () => this.store.loading() || this.resolvingLoan() || this.loanStore.loadingDetail(),
  );
  readonly notFound = computed(() => !this.loading() && !this.store.loading() && !this.client());
  readonly pastLoanNotFound = computed(
    () => this.readOnly() && !this.loading() && !this.notFound() && !this.detail(),
  );
  readonly canRegisterPayment = computed(() => {
    const loan = this.loan();
    return !this.readOnly() && !!loan && loan.status === 'active' && loan.balance > 0;
  });
  readonly canRequestPaymentVoid = computed(() => !this.readOnly());

  readonly loanHistoryRows = computed(() =>
    buildClientLoanHistory(this.loanHistory.loans(), this.loan()),
  );
  /** The client's current loan opens on the regular client page; the others, read-only. */
  protected readonly loanHistoryLink = (row: ClientLoanHistoryRow): string[] | null => {
    if (row.viewing) return null;
    return row.id === currentClientLoanId(this.loanHistory.loans())
      ? ['/cobrador/cliente', this.id()]
      : ['/cobrador/cliente', this.id(), 'prestamo', row.id];
  };

  readonly installments = computed(() => this.detail()?.installments ?? []);
  readonly firstCollectionDate = computed(() => this.installments()[0]?.dueDate ?? null);
  readonly payments = computed(() => this.detail()?.payments ?? []);
  readonly pageSizeOptions = [5, 10, 25];
  readonly installmentStatusOptions: Array<{
    label: string;
    value: InstallmentStatusFilter;
  }> = [
    { label: 'Todas las cuotas', value: 'all' },
    { label: 'Pendientes', value: 'pending' },
    { label: 'Parciales', value: 'partial' },
    { label: 'Vencidas', value: 'overdue' },
    { label: 'Pagadas', value: 'paid' },
  ];
  readonly paymentStatusOptions: Array<{
    label: string;
    value: PaymentStatusFilter;
  }> = [
    { label: 'Todos los pagos', value: 'all' },
    { label: 'Registrados', value: 'posted' },
    { label: 'Anulados', value: 'voided' },
  ];
  readonly paymentMethodFilterOptions: Array<{
    label: string;
    value: PaymentMethodFilter;
  }> = [{ label: 'Todos los medios', value: 'all' }, ...this.paymentMethodOptions];
  // Filters and page positions return to their defaults whenever the route opens another client
  // or another loan.
  readonly installmentStatusFilter = linkedSignal<string, InstallmentStatusFilter>({
    source: this.viewKey,
    computation: () => 'all',
  });
  readonly installmentFirst = linkedSignal<string, number>({
    source: this.viewKey,
    computation: () => 0,
  });
  readonly installmentRows = signal(10);
  readonly paymentStatusFilter = linkedSignal<string, PaymentStatusFilter>({
    source: this.viewKey,
    computation: () => 'all',
  });
  readonly paymentMethodFilter = linkedSignal<string, PaymentMethodFilter>({
    source: this.viewKey,
    computation: () => 'all',
  });
  readonly paymentFirst = linkedSignal<string, number>({
    source: this.viewKey,
    computation: () => 0,
  });
  readonly paymentRows = signal(10);
  readonly filteredInstallments = computed(() =>
    filterInstallments(this.installments(), this.installmentStatusFilter()),
  );
  readonly installmentPageFirst = computed(() =>
    pageFirst(this.filteredInstallments().length, this.installmentFirst(), this.installmentRows()),
  );
  readonly visibleInstallments = computed(() =>
    pageItems(this.filteredInstallments(), this.installmentPageFirst(), this.installmentRows()),
  );
  readonly filteredPayments = computed(() =>
    filterPayments(this.payments(), this.paymentStatusFilter(), this.paymentMethodFilter()),
  );
  readonly paymentPageFirst = computed(() =>
    pageFirst(this.filteredPayments().length, this.paymentFirst(), this.paymentRows()),
  );
  readonly visiblePayments = computed(() =>
    pageItems(this.filteredPayments(), this.paymentPageFirst(), this.paymentRows()),
  );

  // Payment dialog state
  readonly paymentDialogVisible = signal(false);
  readonly paymentResult = signal<RegisterLoanPaymentResult | null>(null);
  /** Sent with every attempt of the open payment dialog, so a retry never pays twice. */
  private paymentOperationId = newOperationId();
  readonly paymentModel = signal<PaymentFormModel>(emptyPaymentModel());
  readonly paymentForm = form(this.paymentModel, (path) => {
    min(path.amount, 0.01, { message: 'El monto debe ser mayor que cero.' });
    required(path.paymentMethod, { message: 'Selecciona el medio de pago.' });
    maxLength(path.notes, 500, { message: 'La observación no puede superar 500 caracteres.' });
  });
  readonly paymentAmountIsValid = computed(() => {
    const balance = this.loan()?.balance ?? 0;
    const amount = this.paymentModel().amount;
    return Number.isFinite(amount) && amount > 0 && amount <= balance;
  });
  readonly paymentBalancePreview = computed(() => {
    const balance = this.loan()?.balance ?? 0;
    const amount = this.paymentModel().amount;
    return Math.max(0, Math.round((balance - (Number.isFinite(amount) ? amount : 0)) * 100) / 100);
  });
  readonly quickPaymentAmounts = computed(() => {
    const loan = this.loan();
    const balance = loan?.balance ?? 0;
    if (!loan || balance <= 0) return [];

    const nextInstallment =
      this.installments().find((installment) => installment.outstandingAmount > 0)
        ?.outstandingAmount ?? loan.installmentAmount;

    return [...new Set([5, 10, 15, nextInstallment, balance])]
      .filter((amount) => amount > 0 && amount <= balance)
      .map((amount) => Math.round(amount * 100) / 100);
  });

  readonly correctionDialogTarget = signal<CorrectionRequestTarget | null>(null);
  readonly correctionRequestModel = signal<CorrectionRequestFormModel>({
    reasonCode: 'other',
    customReason: '',
  });
  readonly correctionRequestForm = form(this.correctionRequestModel, (path) => {
    required(path.reasonCode, { message: 'Seleccioná un motivo.' });
    maxLength(path.customReason, 500, { message: 'El motivo no puede superar 500 caracteres.' });
    validate(path.customReason, ({ valueOf }) => {
      if (valueOf(path.reasonCode) !== 'other') return undefined;
      return valueOf(path.customReason).trim().length >= 10
        ? undefined
        : { kind: 'required', message: 'Detallá el motivo en al menos 10 caracteres.' };
    });
  });
  readonly correctionReasonOptions = computed(() => {
    const requestType = this.correctionDialogTarget()?.requestType;
    if (requestType === 'edit_loan') return LOAN_EDIT_REASON_OPTIONS;
    return requestType === 'void_payment' ? PAYMENT_VOID_REASON_OPTIONS : LOAN_VOID_REASON_OPTIONS;
  });
  readonly correctionReasonLabel = computed(() =>
    this.correctionDialogTarget()?.requestType === 'edit_loan'
      ? 'Motivo de la edición'
      : 'Motivo de la anulación',
  );
  readonly canRequestLoanEdit = computed(
    () => !this.readOnly() && this.loan()?.status === 'active',
  );
  readonly canRequestLoanVoid = computed(
    () => !this.readOnly() && this.loan()?.status === 'active',
  );
  readonly hasPostedPayments = computed(() =>
    this.payments().some((payment) => payment.status === 'posted'),
  );
  readonly correctionDialogTitle = computed(() => {
    const requestType = this.correctionDialogTarget()?.requestType;
    return {
      edit_loan: 'Solicitar edición del préstamo',
      void_loan: 'Solicitar anulación del préstamo',
      void_payment: 'Solicitar anulación del pago',
    }[requestType ?? 'edit_loan'];
  });

  // Renewal dialog state.
  // Business rule: blacklisted clients (>5 accumulated overdue days) cannot renew; clients who
  // are up to date or who already fully paid off their loan can. Renewing closes the previous
  // loan and opens a new one — reuse that path instead of creating a brand-new client, since a
  // customer's loan history should stay linked.
  readonly renewDialogVisible = signal(false);
  readonly renewResult = signal<RenewLoanResult | null>(null);
  readonly renewModel = signal<RenewFormModel>(emptyRenewModel());
  readonly renewForm = form(this.renewModel, (path) => {
    min(path.principal, 0.01, { message: 'El capital debe ser mayor que cero.' });
    min(path.interestRate, 0, { message: 'La tasa no puede ser negativa.' });
    min(path.installmentCount, 1, { message: 'Debe existir al menos una cuota.' });
    max(path.installmentCount, 32767, { message: 'La cantidad de cuotas es demasiado alta.' });
    required(path.startedOn, { message: 'Seleccioná la fecha del préstamo.' });
    validate(path.principal, ({ valueOf }) => {
      const minPrincipal = this.loan()?.balance ?? 0;
      return valueOf(path.principal) >= minPrincipal
        ? undefined
        : {
            kind: 'belowOutstanding',
            message: `El capital debe ser al menos el saldo pendiente (S/ ${minPrincipal.toFixed(2)}).`,
          };
    });
    validate(path.installmentCount, ({ valueOf }) => {
      const summary = calculateLoanSummary(
        valueOf(path.principal),
        valueOf(path.interestRate),
        valueOf(path.installmentCount),
      );
      return summary.baseInstallmentAmount > 0 && summary.lastInstallmentAmount > 0
        ? undefined
        : { kind: 'invalidSchedule', message: 'La cantidad de cuotas genera importes inválidos.' };
    });
  });
  protected readonly renewFrequencyOptions: Array<{ label: string; value: LoanFrequency }> = [
    { label: 'Diario', value: 'daily' },
    { label: 'Semanal', value: 'weekly' },
    { label: 'Mensual', value: 'monthly' },
  ];
  readonly renewSummary = computed(() => {
    const model = this.renewModel();
    return calculateLoanSummary(model.principal, model.interestRate, model.installmentCount);
  });
  readonly renewFirstDueDate = computed(() => {
    const model = this.renewModel();
    return firstDueOn(model.startedOn, model.frequency);
  });
  readonly renewDisbursedPreview = computed(() => {
    const balance = this.loan()?.balance ?? 0;
    return Math.max(0, Math.round((this.renewModel().principal - balance) * 100) / 100);
  });

  /**
   * A loan can only be renewed while it's active or fully paid off, and only when the client
   * isn't blacklisted (more than 5 accumulated overdue days) — mirrors `renew_loan`'s server-side
   * rule so the UI doesn't offer an action the backend will reject anyway.
   */
  readonly canRenew = computed(() => {
    const loan = this.loan();
    const risk = this.client()?.risk;
    return (
      !this.readOnly() &&
      !!loan &&
      (loan.status === 'active' || loan.status === 'paid') &&
      risk !== 'defaulted'
    );
  });

  // "Create loan" dialog state — for a customer who already exists in the collector's portfolio
  // but has no loan to renew (never had one, e.g. registered by an admin without one, or their
  // only loan isn't active/paid). Prefer renewal when `canRenew()` is true so the loan history
  // stays linked; blacklisted customers get neither action, same as the server-side rule.
  readonly createLoanDialogVisible = signal(false);
  readonly createLoanResult = signal<CreateCollectorLoanResult | null>(null);
  readonly createLoanModel = signal<CreateLoanFormModel>(emptyCreateLoanModel());
  readonly createLoanForm = form(this.createLoanModel, (path) => {
    min(path.principal, 0.01, { message: 'El capital debe ser mayor que cero.' });
    min(path.interestRate, 0, { message: 'La tasa no puede ser negativa.' });
    min(path.installmentCount, 1, { message: 'Debe existir al menos una cuota.' });
    max(path.installmentCount, 32767, { message: 'La cantidad de cuotas es demasiado alta.' });
    required(path.startedOn, { message: 'Seleccioná la fecha del préstamo.' });
    validate(path.installmentCount, ({ valueOf }) => {
      const summary = calculateLoanSummary(
        valueOf(path.principal),
        valueOf(path.interestRate),
        valueOf(path.installmentCount),
      );
      return summary.baseInstallmentAmount > 0 && summary.lastInstallmentAmount > 0
        ? undefined
        : { kind: 'invalidSchedule', message: 'La cantidad de cuotas genera importes inválidos.' };
    });
  });
  readonly createLoanSummary = computed(() => {
    const model = this.createLoanModel();
    return calculateLoanSummary(model.principal, model.interestRate, model.installmentCount);
  });
  readonly createLoanFirstDueDate = computed(() => {
    const model = this.createLoanModel();
    return firstDueOn(model.startedOn, model.frequency);
  });
  readonly canCreateLoan = computed(() => {
    if (this.readOnly() || this.canRenew()) return false;
    const client = this.client();
    return !!client && client.risk !== 'defaulted';
  });

  constructor() {
    this.correctionRequestsStore.changes$
      .pipe(
        filter(
          (change) =>
            change.eventType === 'UPDATE' &&
            change.status === 'resolved' &&
            change.requestType === 'void_payment',
        ),
        takeUntilDestroyed(),
      )
      .subscribe((change) => {
        const loan = this.loan();
        if (!loan || loan.id !== change.loanId) return;
        void Promise.all([this.loanStore.loadDetail(loan.id), this.store.load()]);
      });

    this.loanHistory.track(() => {
      const detail = this.detail();
      return detail ? { clientId: detail.client.id, viewingLoanId: detail.loan.id } : null;
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['id'] || changes['loanId']) void this.initialize(this.id(), this.loanId());
  }

  changeInstallmentStatus(status: InstallmentStatusFilter): void {
    this.installmentStatusFilter.set(status);
    this.installmentFirst.set(0);
  }

  changeInstallmentPage(event: { first?: number; rows?: number }): void {
    this.installmentFirst.set(event.first ?? 0);
    this.installmentRows.set(event.rows ?? this.installmentRows());
  }

  changePaymentStatus(status: PaymentStatusFilter): void {
    this.paymentStatusFilter.set(status);
    this.paymentFirst.set(0);
  }

  changePaymentMethod(method: PaymentMethodFilter): void {
    this.paymentMethodFilter.set(method);
    this.paymentFirst.set(0);
  }

  changePaymentPage(event: { first?: number; rows?: number }): void {
    this.paymentFirst.set(event.first ?? 0);
    this.paymentRows.set(event.rows ?? this.paymentRows());
  }

  private async initialize(customerId: string, previousLoanId?: string): Promise<void> {
    const sequence = ++this.initializationSequence;
    this.resolvingLoan.set(true);

    try {
      if (this.store.clients().length === 0 && !this.store.loading()) {
        await this.store.load();
      }

      if (sequence !== this.initializationSequence) return;

      const loanId = previousLoanId ?? (await this.store.findLoanId(customerId));
      if (sequence !== this.initializationSequence) return;

      if (loanId) {
        await this.loanStore.loadDetail(loanId);
      }
    } finally {
      if (sequence === this.initializationSequence) {
        this.resolvingLoan.set(false);
      }
    }
  }

  goBack() {
    this.router.navigate(['/cobrador/clientes']);
  }

  openPaymentModal() {
    const loan = this.loan();
    const balance = loan?.balance ?? 0;
    if (!loan || !this.canRegisterPayment()) return;

    const suggestedAmount =
      this.installments().find((installment) => installment.outstandingAmount > 0)
        ?.outstandingAmount ?? loan.installmentAmount;

    this.loanStore.clearError();
    this.paymentResult.set(null);
    this.paymentModel.set(emptyPaymentModel(Math.min(suggestedAmount, balance)));
    this.paymentForm().reset();
    this.paymentOperationId = newOperationId();
    this.paymentDialogVisible.set(true);
  }

  closePaymentModal() {
    if (this.loanStore.paying()) return;
    this.paymentDialogVisible.set(false);
    this.paymentResult.set(null);
    this.loanStore.clearError();
  }

  onPaymentDialogVisibleChange(visible: boolean): void {
    if (visible) {
      this.paymentDialogVisible.set(true);
      return;
    }
    this.closePaymentModal();
  }

  selectQuickAmount(amount: number) {
    this.paymentModel.update((model) => ({ ...model, amount }));
  }

  submitPayment() {
    const loan = this.loan();
    if (!loan || !this.paymentAmountIsValid()) return;

    void submit(this.paymentForm, async () => {
      const model = this.paymentModel();
      const result = await this.loanStore.registerPayment({
        loanId: loan.id,
        amount: model.amount,
        paymentMethod: model.paymentMethod,
        notes: model.notes.trim(),
        operationId: this.paymentOperationId,
      });

      if (result) {
        this.paymentOperationId = newOperationId();
        this.paymentResult.set(result);
        this.messageService.add({
          severity: 'success',
          summary: 'Pago registrado',
          detail: `S/ ${result.allocatedAmount.toFixed(2)} registrado para ${this.client()?.fullName}`,
          life: 4000,
        });
      } else if (this.loanStore.error()) {
        this.messageService.add({
          severity: 'error',
          summary: 'Error al registrar',
          detail: this.loanStore.error() ?? '',
          life: 5000,
        });
      }
    });
  }

  // ----------------------------------------------------------------
  // Renewal (only offered when `canRenew()` is true — see above).
  // ----------------------------------------------------------------

  openRenewDialog() {
    const loan = this.loan();
    if (!loan || !this.canRenew()) return;

    this.loanStore.clearError();
    this.renewResult.set(null);
    this.renewModel.set(
      emptyRenewModel(
        loan.status === 'paid' ? loan.principal : Math.max(loan.balance, loan.principal),
      ),
    );
    this.renewForm().reset();
    this.renewDialogVisible.set(true);
  }

  closeRenewDialog() {
    if (this.loanStore.renewing()) return;
    this.renewDialogVisible.set(false);
    this.renewResult.set(null);
    this.loanStore.clearError();
  }

  onRenewDialogVisibleChange(visible: boolean): void {
    if (visible) {
      this.renewDialogVisible.set(true);
      return;
    }
    this.closeRenewDialog();
  }

  submitRenewal() {
    const loan = this.loan();
    if (!loan) return;

    void submit(this.renewForm, async () => {
      const model = this.renewModel();
      const result = await this.loanStore.renew({
        loanId: loan.id,
        principal: model.principal,
        interestRate: model.interestRate,
        frequency: model.frequency,
        installmentCount: model.installmentCount,
        startedOn: model.startedOn,
      });

      if (result) {
        this.renewResult.set(result);
        await this.store.load();
        this.messageService.add({
          severity: 'success',
          summary: 'Préstamo renovado',
          detail: `Se renovó el préstamo de ${this.client()?.fullName}.`,
          life: 4000,
        });
      } else if (this.loanStore.error()) {
        this.messageService.add({
          severity: 'error',
          summary: 'Error al renovar',
          detail: this.loanStore.error() ?? '',
          life: 5000,
        });
      }
    });
  }

  // ----------------------------------------------------------------
  // Create loan for an existing customer with no eligible loan to renew
  // (only offered when `canCreateLoan()` is true — see above).
  // ----------------------------------------------------------------

  openCreateLoanDialog() {
    if (!this.canCreateLoan()) return;

    this.store.clearError();
    this.createLoanResult.set(null);
    this.createLoanModel.set(emptyCreateLoanModel());
    this.createLoanForm().reset();
    this.createLoanDialogVisible.set(true);
  }

  closeCreateLoanDialog() {
    if (this.store.saving()) return;
    this.createLoanDialogVisible.set(false);
    this.createLoanResult.set(null);
    this.store.clearError();
  }

  onCreateLoanDialogVisibleChange(visible: boolean): void {
    if (visible) {
      this.createLoanDialogVisible.set(true);
      return;
    }
    this.closeCreateLoanDialog();
  }

  submitCreateLoan() {
    const customerId = this.id();
    if (!customerId) return;

    void submit(this.createLoanForm, async () => {
      const model = this.createLoanModel();
      const result = await this.store.createLoanForCustomer({
        customerId,
        principal: model.principal,
        interestRate: model.interestRate,
        frequency: model.frequency,
        installmentCount: model.installmentCount,
        startedOn: model.startedOn,
      });

      if (result) {
        this.createLoanResult.set(result);
        await this.loanStore.loadDetail(result.loanId);
        this.messageService.add({
          severity: 'success',
          summary: 'Préstamo creado',
          detail: `Se creó un préstamo nuevo para ${this.client()?.fullName}.`,
          life: 4000,
        });
      } else if (this.store.error()) {
        this.messageService.add({
          severity: 'error',
          summary: 'Error al crear el préstamo',
          detail: this.store.error() ?? '',
          life: 5000,
        });
      }
    });
  }

  // ----------------------------------------------------------------
  // Persisted correction requests. Collectors never receive mutation privileges.
  // ----------------------------------------------------------------

  openLoanCorrectionRequest(requestType: 'edit_loan' | 'void_loan'): void {
    if (requestType === 'edit_loan' && !this.canRequestLoanEdit()) return;
    if (requestType === 'void_loan' && !this.canRequestLoanVoid()) return;
    this.openCorrectionRequest({ requestType, payment: null });
  }

  openPaymentCorrectionRequest(payment: LoanPaymentRecord): void {
    if (payment.status !== 'posted' || !this.canRequestPaymentVoid()) return;
    this.openCorrectionRequest({ requestType: 'void_payment', payment });
  }

  closeCorrectionRequest(): void {
    if (this.correctionRequestsStore.saving()) return;
    this.correctionDialogTarget.set(null);
    this.correctionRequestsStore.clearError();
  }

  submitCorrectionRequest(): void {
    const target = this.correctionDialogTarget();
    const loan = this.loan();
    if (!target || !loan) return;

    void submit(this.correctionRequestForm, async () => {
      const model = this.correctionRequestModel();
      const reason =
        target.requestType === 'edit_loan'
          ? resolveLoanEditReason(model.reasonCode as LoanEditReasonCode | '', model.customReason)
          : resolveVoidReason(model.reasonCode as VoidReasonCode | '', model.customReason);
      if (!reason) return;

      const receipt = await this.correctionRequestsStore.create({
        requestType: target.requestType,
        loanId: loan.id,
        paymentId: target.payment?.id ?? null,
        reason,
      });

      if (receipt) {
        this.messageService.add({
          severity: 'success',
          summary: 'Solicitud enviada',
          detail: 'El administrador recibirá la solicitud en sus notificaciones.',
          life: 4000,
        });
        this.correctionDialogTarget.set(null);
      } else if (this.correctionRequestsStore.error()) {
        this.messageService.add({
          severity: 'error',
          summary: 'No se pudo enviar',
          detail: this.correctionRequestsStore.error() ?? '',
          life: 5000,
        });
      }
    });
  }

  private openCorrectionRequest(target: CorrectionRequestTarget): void {
    this.correctionRequestsStore.clearError();
    this.correctionDialogTarget.set(target);
    this.correctionRequestModel.set({
      reasonCode: '',
      customReason: '',
    });
    this.correctionRequestForm().reset();
  }

  // ----------------------------------------------------------------
  // Labels / severities
  // ----------------------------------------------------------------

  getInstallmentSeverity(status: LoanInstallmentStatus): TagSeverity {
    return { pending: 'secondary', partial: 'warn', overdue: 'danger', paid: 'success' }[
      status
    ] as TagSeverity;
  }

  getInstallmentLabel(status: LoanInstallmentStatus): string {
    return { pending: 'Pendiente', partial: 'Parcial', overdue: 'Vencido', paid: 'Pagado' }[status];
  }

  paymentStatusLabel(status: LoanPaymentRecord['status']): string {
    return status === 'posted' ? 'Registrado' : 'Anulado';
  }

  paymentSeverity(status: LoanPaymentRecord['status']): TagSeverity {
    return status === 'posted' ? 'success' : 'secondary';
  }

  paymentMethodLabel(method: string): string {
    const labels: Record<string, string> = {
      cash: 'Efectivo',
      yape: 'Yape',
      plin: 'Plin',
      transfer: 'Transferencia',
    };
    return labels[method] ?? method;
  }

  getRiskSeverity(): TagSeverity {
    const risk = this.client()?.risk;
    return this.riskSeverity(risk);
  }

  riskSeverity(risk: CollectionRisk | undefined): TagSeverity {
    switch (risk) {
      case 'current':
      case 'paid':
        return 'success';
      case 'warning':
      case 'late':
        return 'warn';
      case 'defaulted':
        return 'danger';
      default:
        return 'secondary';
    }
  }

  riskLabel(): string {
    const client = this.client();
    if (!client) return '';
    switch (client.risk) {
      case 'current':
        return `Al día (${client.overdueDays} d)`;
      case 'paid':
        return 'Sin préstamo activo';
      case 'warning':
      case 'late':
        return `Atraso (${client.overdueDays} d)`;
      case 'defaulted':
        return `Moroso (${client.overdueDays} d)`;
    }
  }

  loanStatusLabel(status: string): string {
    return (
      { active: 'Activo', paid: 'Pagado', renewed: 'Renovado', voided: 'Anulado' }[status] ?? status
    );
  }
}
