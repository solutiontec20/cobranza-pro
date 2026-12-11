import {
  Component,
  OnChanges,
  SimpleChanges,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
} from '@angular/core';
import {
  form,
  FormField,
  max,
  maxLength,
  min,
  required,
  schema,
  submit,
  validate,
} from '@angular/forms/signals';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { CheckboxModule } from 'primeng/checkbox';
import { DialogModule } from 'primeng/dialog';
import { InputNumberModule } from 'primeng/inputnumber';
import { MessageModule } from 'primeng/message';
import { PaginatorModule } from 'primeng/paginator';
import { SelectModule } from 'primeng/select';
import { SkeletonModule } from 'primeng/skeleton';
import { TableModule } from 'primeng/table';
import { TagModule } from 'primeng/tag';
import {
  buildClientLoanHistory,
  ClientLoanHistoryRow,
} from '../../../../core/calculations/client-loan-history';
import { currentLimaDate, formatEsDate } from '../../../../core/calculations/date-time';
import {
  filterInstallments,
  filterPayments,
  InstallmentStatusFilter,
  pageFirst,
  pageItems,
  PaymentMethodFilter,
  PaymentStatusFilter,
} from '../../../../core/calculations/loan-detail-filtering';
import { newOperationId } from '../../../../core/calculations/operation-id';
import { roundMoney } from '../../../../core/calculations/money';
import {
  LoanFrequency,
  LoanInstallmentStatus,
  LoanPaymentMethod,
  LoanPaymentRecord,
  LoanStatus,
  RegisterLoanPaymentResult,
  RenewLoanResult,
  VoidLoanResult,
} from '../../../../core/models/loan.model';
import {
  LOAN_VOID_REASON_OPTIONS,
  PAYMENT_VOID_REASON_OPTIONS,
  resolveVoidReason,
  VoidReasonCode,
} from '../../../../core/models/void-reason.model';
import { EsDate } from '../../../../shared/pipes/es-date';
import { AccessControlService } from '../../../../core/services/access-control.service';
import { formatPen, PenCurrency } from '../../../../shared/pipes/pen-currency';
import { ClientLoanHistory } from '../../../../shared/ui/client-loan-history/client-loan-history';
import { LoanStatementActions } from '../../../../shared/ui/loan-statement-actions/loan-statement-actions';
import { ClientLoanHistoryStore } from '../../../loan-history/client-loan-history.store';
import {
  calculateLoanPaymentSummary,
  calculateLoanSummary,
  canEditLoan,
  firstDueOn,
  summarizePaymentSelection,
  toDateInput,
} from '../loan-calculations';
import {
  LoanEditReasonCode,
  LOAN_EDIT_REASON_OPTIONS,
  resolveLoanEditReason,
} from '../loan-edit-reasons';
import { LoansStore } from '../loans.store';

interface LoanEditModel {
  principal: number;
  interestRate: number;
  frequency: LoanFrequency;
  installmentCount: number;
  startedOn: string;
  reasonCode: LoanEditReasonCode | '';
  customReason: string;
}

interface PaymentFormModel {
  amount: number;
  paymentMethod: LoanPaymentMethod;
  /** Lima business date the money was received (`YYYY-MM-DD`). */
  paidOn: string;
  notes: string;
}

interface RenewFormModel {
  principal: number;
  interestRate: number;
  frequency: LoanFrequency;
  installmentCount: number;
  startedOn: string;
}

interface VoidReasonModel {
  reasonCode: VoidReasonCode | '';
  customReason: string;
}

/** Shared by the payment and loan void dialogs. */
const voidReasonSchema = schema<VoidReasonModel>((path) => {
  required(path.reasonCode, { message: 'Seleccioná un motivo.' });
  maxLength(path.customReason, 1000, { message: 'El motivo no puede superar 1000 caracteres.' });
  validate(path.customReason, ({ valueOf }) =>
    valueOf(path.reasonCode) === 'other' && valueOf(path.customReason).trim().length < 5
      ? { kind: 'required', message: 'Explicá el motivo en al menos 5 caracteres.' }
      : undefined,
  );
});

type TagSeverity = 'success' | 'warn' | 'danger' | 'secondary' | 'info';

const emptyEditModel = (): LoanEditModel => ({
  principal: 0,
  interestRate: 0,
  frequency: 'daily',
  installmentCount: 1,
  startedOn: '',
  reasonCode: '',
  customReason: '',
});

const emptyPaymentModel = (amount = 0, paidOn = ''): PaymentFormModel => ({
  amount,
  paymentMethod: 'cash',
  paidOn,
  notes: '',
});

const emptyRenewModel = (principal = 100): RenewFormModel => ({
  principal,
  interestRate: 20,
  frequency: 'daily',
  installmentCount: 24,
  startedOn: toDateInput(new Date()),
});

@Component({
  selector: 'app-admin-loan-detail',
  imports: [
    ButtonModule,
    CheckboxModule,
    ClientLoanHistory,
    DialogModule,
    EsDate,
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
  ],
  providers: [ClientLoanHistoryStore],
  templateUrl: `./loan-detail.html`,
})
export default class LoanDetailPage implements OnChanges {
  protected readonly store = inject(LoansStore);
  protected readonly access = inject(AccessControlService);
  protected readonly loanHistory = inject(ClientLoanHistoryStore);
  private readonly router = inject(Router);
  private readonly messageService = inject(MessageService);

  readonly loanId = input.required<string>();
  protected readonly editing = signal(false);
  protected readonly frequencyOptions: Array<{ label: string; value: LoanFrequency }> = [
    { label: 'Diario', value: 'daily' },
    { label: 'Semanal', value: 'weekly' },
    { label: 'Mensual', value: 'monthly' },
  ];
  protected readonly editReasonOptions = LOAN_EDIT_REASON_OPTIONS;
  protected readonly paymentMethodOptions: Array<{ label: string; value: LoanPaymentMethod }> = [
    { label: 'Efectivo', value: 'cash' },
    { label: 'Yape', value: 'yape' },
    { label: 'Plin', value: 'plin' },
    { label: 'Transferencia', value: 'transfer' },
  ];
  protected readonly voidPaymentReasonOptions = PAYMENT_VOID_REASON_OPTIONS;

  protected readonly detail = computed(() => {
    const detail = this.store.selectedDetail();
    return detail?.loan.id === this.loanId() ? detail : null;
  });
  protected readonly loanHistoryRows = computed(() =>
    buildClientLoanHistory(this.loanHistory.loans(), this.detail()?.loan ?? null),
  );
  protected readonly loanHistoryLink = (row: ClientLoanHistoryRow): string[] | null =>
    row.viewing ? null : ['/admin/prestamos', row.id];
  protected readonly firstCollectionDate = computed(
    () => this.detail()?.installments[0]?.dueDate ?? null,
  );
  protected readonly pageSizeOptions = [5, 10, 25];
  protected readonly installmentStatusOptions: Array<{
    label: string;
    value: InstallmentStatusFilter;
  }> = [
    { label: 'Todas las cuotas', value: 'all' },
    { label: 'Pendientes', value: 'pending' },
    { label: 'Parciales', value: 'partial' },
    { label: 'Vencidas', value: 'overdue' },
    { label: 'Pagadas', value: 'paid' },
  ];
  protected readonly paymentStatusOptions: Array<{
    label: string;
    value: PaymentStatusFilter;
  }> = [
    { label: 'Todos los pagos', value: 'all' },
    { label: 'Registrados', value: 'posted' },
    { label: 'Anulados', value: 'voided' },
  ];
  protected readonly paymentMethodFilterOptions: Array<{
    label: string;
    value: PaymentMethodFilter;
  }> = [{ label: 'Todos los medios', value: 'all' }, ...this.paymentMethodOptions];
  // Per-loan view state: it goes back to its default whenever the routed loan changes.
  protected readonly installmentStatusFilter = linkedSignal<string, InstallmentStatusFilter>({
    source: this.loanId,
    computation: () => 'all',
  });
  protected readonly installmentFirst = linkedSignal({ source: this.loanId, computation: () => 0 });
  protected readonly installmentRows = signal(10);
  protected readonly paymentStatusFilter = linkedSignal<string, PaymentStatusFilter>({
    source: this.loanId,
    computation: () => 'all',
  });
  protected readonly paymentMethodFilter = linkedSignal<string, PaymentMethodFilter>({
    source: this.loanId,
    computation: () => 'all',
  });
  protected readonly paymentFirst = linkedSignal({ source: this.loanId, computation: () => 0 });
  protected readonly paymentRows = signal(10);
  protected readonly filteredInstallments = computed(() =>
    filterInstallments(this.detail()?.installments ?? [], this.installmentStatusFilter()),
  );
  protected readonly installmentPageFirst = computed(() =>
    pageFirst(this.filteredInstallments().length, this.installmentFirst(), this.installmentRows()),
  );
  protected readonly visibleInstallments = computed(() =>
    pageItems(this.filteredInstallments(), this.installmentPageFirst(), this.installmentRows()),
  );
  protected readonly filteredPayments = computed(() =>
    filterPayments(
      this.detail()?.payments ?? [],
      this.paymentStatusFilter(),
      this.paymentMethodFilter(),
    ),
  );
  protected readonly paymentPageFirst = computed(() =>
    pageFirst(this.filteredPayments().length, this.paymentFirst(), this.paymentRows()),
  );
  protected readonly visiblePayments = computed(() =>
    pageItems(this.filteredPayments(), this.paymentPageFirst(), this.paymentRows()),
  );
  protected readonly selectedPaymentIds = linkedSignal<string, ReadonlySet<string>>({
    source: this.loanId,
    computation: () => new Set(),
  });
  protected readonly postedPayments = computed(() =>
    (this.detail()?.payments ?? []).filter((payment) => payment.status === 'posted'),
  );
  protected readonly paymentSelectionSummary = computed(() =>
    summarizePaymentSelection(this.detail()?.payments ?? [], this.selectedPaymentIds()),
  );
  protected readonly allPostedPaymentsSelected = computed(() => {
    const postedPayments = this.postedPayments();
    const selectedIds = this.selectedPaymentIds();
    return (
      postedPayments.length > 0 && postedPayments.every((payment) => selectedIds.has(payment.id))
    );
  });
  protected readonly paymentDialogVisible = signal(false);
  protected readonly paymentResult = signal<RegisterLoanPaymentResult | null>(null);
  /** Sent with every attempt of the open payment dialog, so a retry never pays twice. */
  private paymentOperationId = newOperationId();
  protected readonly paymentModel = signal<PaymentFormModel>(emptyPaymentModel());
  /** Lima date when the payment dialog opened: a payment cannot be dated after it. */
  protected readonly paymentMaxDate = signal(currentLimaDate());
  protected readonly paymentForm = form(this.paymentModel, (path) => {
    min(path.amount, 0.01, { message: 'El monto debe ser mayor que cero.' });
    required(path.paymentMethod, { message: 'Selecciona el medio de pago.' });
    required(path.paidOn, { message: 'Selecciona la fecha del pago.' });
    validate(path.paidOn, ({ valueOf }) => this.paymentDateError(valueOf(path.paidOn)));
    maxLength(path.notes, 500, { message: 'La observación no puede superar 500 caracteres.' });
  });
  protected readonly voidPaymentTarget = linkedSignal<string, LoanPaymentRecord | null>({
    source: this.loanId,
    computation: () => null,
  });
  protected readonly bulkVoidDialogVisible = linkedSignal({
    source: this.loanId,
    computation: () => false,
  });
  protected readonly voidPaymentDialogVisible = computed(
    () => this.bulkVoidDialogVisible() || this.voidPaymentTarget() !== null,
  );
  protected readonly voidPaymentDialogHeader = computed(() =>
    this.bulkVoidDialogVisible() ? 'Anular pagos seleccionados' : 'Anular pago',
  );
  protected readonly voidPaymentModel = signal<VoidReasonModel>({
    reasonCode: '',
    customReason: '',
  });
  protected readonly voidPaymentForm = form(this.voidPaymentModel, voidReasonSchema);
  protected readonly voidLoanReasonOptions = LOAN_VOID_REASON_OPTIONS;
  protected readonly voidLoanDialogVisible = linkedSignal({
    source: this.loanId,
    computation: () => false,
  });
  protected readonly voidLoanModel = signal<VoidReasonModel>({ reasonCode: '', customReason: '' });
  protected readonly voidLoanForm = form(this.voidLoanModel, voidReasonSchema);
  protected readonly postedPaymentsAmount = computed(() =>
    roundMoney(this.postedPayments().reduce((sum, payment) => sum + payment.amount, 0)),
  );
  /** What voiding this loan would do, as computed by the database when the dialog opened. */
  protected readonly voidLoanPreview = computed(() => {
    const preview = this.store.voidLoanPreview();
    return preview && preview.loanId === this.detail()?.loan.id ? preview : null;
  });
  protected readonly voidLoanCashDayNote = computed(() => {
    const preview = this.voidLoanPreview();
    if (!preview?.cashBusinessDate) return null;

    const cashDay = `Se registra en la caja del ${formatEsDate(preview.cashBusinessDate)}`;
    return preview.disbursedOn && preview.disbursedOn !== preview.cashBusinessDate
      ? `${cashDay}, porque el ${formatEsDate(preview.disbursedOn)} ya tiene el cierre validado.`
      : `${cashDay}.`;
  });
  protected readonly editModel = signal<LoanEditModel>(emptyEditModel());
  private readonly editBaseline = signal<Pick<
    LoanEditModel,
    'principal' | 'interestRate' | 'frequency' | 'installmentCount' | 'startedOn'
  > | null>(null);
  protected readonly editForm = form(this.editModel, (path) => {
    min(path.principal, 0.01, { message: 'El capital debe ser mayor que cero.' });
    min(path.interestRate, 0, { message: 'La tasa no puede ser negativa.' });
    min(path.installmentCount, 1, { message: 'Debe existir al menos una cuota.' });
    max(path.installmentCount, 32767, { message: 'La cantidad de cuotas es demasiado alta.' });
    required(path.startedOn, { message: 'Selecciona la fecha del préstamo.' });
    required(path.reasonCode, { message: 'Selecciona el motivo de la edición.' });
    maxLength(path.customReason, 500, {
      message: 'La justificación no puede superar 500 caracteres.',
    });
    validate(path.customReason, ({ valueOf }) =>
      valueOf(path.reasonCode) === 'other' && valueOf(path.customReason).trim().length === 0
        ? { kind: 'required', message: 'Ingresa una justificación.' }
        : undefined,
    );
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

  protected readonly renewDialogVisible = signal(false);
  protected readonly renewResult = signal<RenewLoanResult | null>(null);
  protected readonly renewModel = signal<RenewFormModel>(emptyRenewModel());
  protected readonly renewForm = form(this.renewModel, (path) => {
    min(path.principal, 0.01, { message: 'El capital debe ser mayor que cero.' });
    min(path.interestRate, 0, { message: 'La tasa no puede ser negativa.' });
    min(path.installmentCount, 1, { message: 'Debe existir al menos una cuota.' });
    max(path.installmentCount, 32767, { message: 'La cantidad de cuotas es demasiado alta.' });
    required(path.startedOn, { message: 'Selecciona la fecha del préstamo.' });
    validate(path.principal, ({ valueOf }) => {
      const minPrincipal = this.remainingBalance();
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

  protected readonly paymentSummary = computed(() => {
    const detail = this.detail();
    return calculateLoanPaymentSummary(detail?.loan.totalAmount ?? 0, detail?.payments ?? []);
  });
  protected readonly totalPaid = computed(() => this.paymentSummary().paidAmount);
  /** A voided loan owes nothing: its payments were voided before it. */
  protected readonly remainingBalance = computed(() =>
    this.detail()?.loan.status === 'voided' ? 0 : this.paymentSummary().remainingBalance,
  );
  protected readonly paidPercentage = computed(() => {
    const loan = this.detail()?.loan;
    if (!loan || loan.totalAmount <= 0) return 0;
    return Math.min(100, Math.max(0, (this.totalPaid() / loan.totalAmount) * 100));
  });
  protected readonly interestAmount = computed(() => {
    const loan = this.detail()?.loan;
    return loan ? loan.totalAmount - loan.principal : 0;
  });
  protected readonly canEdit = computed(() => {
    const detail = this.detail();
    return detail ? canEditLoan(detail.loan.status, detail.payments) : false;
  });
  /**
   * Mirrors `renew_loan`'s server-side rule: a loan can only be renewed while active or fully
   * paid off, and only when the client isn't blacklisted (more than 5 accumulated overdue days).
   */
  protected readonly canRenew = computed(() => {
    const detail = this.detail();
    if (!detail || (detail.loan.status !== 'active' && detail.loan.status !== 'paid')) return false;
    const maxOverdueDays = detail.installments.reduce(
      (max, installment) => Math.max(max, installment.overdueDays),
      0,
    );
    return maxOverdueDays <= 5;
  });
  protected readonly renewSummary = computed(() => {
    const model = this.renewModel();
    return calculateLoanSummary(model.principal, model.interestRate, model.installmentCount);
  });
  protected readonly renewFirstDueDate = computed(() => {
    const model = this.renewModel();
    return firstDueOn(model.startedOn, model.frequency);
  });
  protected readonly renewDisbursedPreview = computed(() =>
    Math.max(0, Math.round((this.renewModel().principal - this.remainingBalance()) * 100) / 100),
  );
  protected readonly clientInitials = computed(() =>
    (this.detail()?.client.fullName ?? '')
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((part) => part[0])
      .join('')
      .toUpperCase(),
  );
  protected readonly editSummary = computed(() => {
    const model = this.editModel();
    return calculateLoanSummary(model.principal, model.interestRate, model.installmentCount);
  });
  protected readonly hasEditChanges = computed(() => {
    const baseline = this.editBaseline();
    if (!baseline) return false;
    const value = this.editModel();
    return (
      baseline.principal !== value.principal ||
      baseline.interestRate !== value.interestRate ||
      baseline.frequency !== value.frequency ||
      baseline.installmentCount !== value.installmentCount ||
      baseline.startedOn !== value.startedOn
    );
  });
  protected readonly editFirstDueDate = computed(() => {
    const model = this.editModel();
    return firstDueOn(model.startedOn, model.frequency);
  });
  protected readonly quickPaymentAmounts = computed(() => {
    const detail = this.detail();
    const balance = this.remainingBalance();
    if (!detail || balance <= 0) return [];

    const nextInstallment =
      detail.installments.find((installment) => installment.outstandingAmount > 0)
        ?.outstandingAmount ?? detail.loan.installmentAmount;

    return [...new Set([5, 10, 15, nextInstallment, balance])]
      .filter((amount) => amount > 0 && amount <= balance)
      .map((amount) => Math.round(amount * 100) / 100);
  });
  protected readonly paymentAmountIsValid = computed(() => {
    const balance = this.remainingBalance();
    const amount = this.paymentModel().amount;
    return Number.isFinite(amount) && amount > 0 && amount <= balance;
  });
  protected readonly paymentBalancePreview = computed(() => {
    const balance = this.remainingBalance();
    const amount = this.paymentModel().amount;
    return Math.max(0, Math.round((balance - (Number.isFinite(amount) ? amount : 0)) * 100) / 100);
  });
  protected readonly selectedLoanReference = computed(() =>
    (this.detail()?.loan.id ?? '').slice(0, 8).toUpperCase(),
  );
  protected readonly confirmedPaymentBalance = computed(() => {
    const result = this.paymentResult();
    if (!result) return 0;

    return this.detail()?.payments.some((payment) => payment.id === result.paymentId)
      ? this.remainingBalance()
      : result.remainingBalance;
  });

  constructor() {
    this.loanHistory.track(() => {
      const detail = this.detail();
      return detail ? { clientId: detail.client.id, viewingLoanId: detail.loan.id } : null;
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['loanId']) void this.store.loadDetail(this.loanId());
  }

  protected changeInstallmentStatus(status: InstallmentStatusFilter): void {
    this.installmentStatusFilter.set(status);
    this.installmentFirst.set(0);
  }

  protected changeInstallmentPage(event: { first?: number; rows?: number }): void {
    this.installmentFirst.set(event.first ?? 0);
    this.installmentRows.set(event.rows ?? this.installmentRows());
  }

  protected changePaymentStatus(status: PaymentStatusFilter): void {
    this.paymentStatusFilter.set(status);
    this.paymentFirst.set(0);
  }

  protected changePaymentMethod(method: PaymentMethodFilter): void {
    this.paymentMethodFilter.set(method);
    this.paymentFirst.set(0);
  }

  protected changePaymentPage(event: { first?: number; rows?: number }): void {
    this.paymentFirst.set(event.first ?? 0);
    this.paymentRows.set(event.rows ?? this.paymentRows());
  }

  protected startEditing(): void {
    const loan = this.detail()?.loan;
    if (!loan || !this.canEdit()) return;

    this.store.clearError();
    this.editBaseline.set({
      principal: loan.principal,
      interestRate: loan.interestRate,
      frequency: loan.frequency,
      installmentCount: loan.installmentCount,
      startedOn: loan.startedOn,
    });
    this.editModel.set({
      principal: loan.principal,
      interestRate: loan.interestRate,
      frequency: loan.frequency,
      installmentCount: loan.installmentCount,
      startedOn: loan.startedOn,
      reasonCode: '',
      customReason: '',
    });
    this.editForm().reset();
    this.editing.set(true);
  }

  protected cancelEditing(): void {
    this.editing.set(false);
    this.store.clearError();
  }

  protected openPaymentDialog(): void {
    const detail = this.detail();
    const balance = this.remainingBalance();
    if (!detail || detail.loan.status !== 'active' || balance <= 0) return;

    const suggestedAmount =
      detail.installments.find((installment) => installment.outstandingAmount > 0)
        ?.outstandingAmount ?? detail.loan.installmentAmount;

    this.editing.set(false);
    this.store.clearError();
    this.paymentResult.set(null);
    const today = currentLimaDate();
    this.paymentMaxDate.set(today);
    this.paymentModel.set(emptyPaymentModel(Math.min(suggestedAmount, balance), today));
    this.paymentForm().reset();
    this.paymentOperationId = newOperationId();
    this.paymentDialogVisible.set(true);
  }

  protected closePaymentDialog(): void {
    if (this.store.paying()) return;
    this.paymentDialogVisible.set(false);
    this.paymentResult.set(null);
    this.store.clearError();
  }

  protected onPaymentDialogVisibleChange(visible: boolean): void {
    if (visible) {
      this.paymentDialogVisible.set(true);
      return;
    }
    this.closePaymentDialog();
  }

  protected selectPaymentAmount(amount: number): void {
    this.paymentModel.update((model) => ({ ...model, amount }));
  }

  /** A payment is dated between the loan start and today, both in Lima (`YYYY-MM-DD`). */
  private paymentDateError(paidOn: string) {
    if (!paidOn) return undefined;

    if (paidOn > this.paymentMaxDate()) {
      return { kind: 'futureDate', message: 'La fecha del pago no puede ser posterior a hoy.' };
    }

    const startedOn = this.detail()?.loan.startedOn;
    return startedOn && paidOn < startedOn
      ? {
          kind: 'beforeLoanStart',
          message: 'La fecha del pago no puede ser anterior al inicio del préstamo.',
        }
      : undefined;
  }

  protected submitPayment(): void {
    if (!this.paymentAmountIsValid()) return;

    void submit(this.paymentForm, async () => {
      const model = this.paymentModel();
      const result = await this.store.registerPayment({
        loanId: this.loanId(),
        amount: model.amount,
        paymentMethod: model.paymentMethod,
        paidOn: model.paidOn,
        notes: model.notes.trim(),
        operationId: this.paymentOperationId,
      });

      if (result) {
        this.paymentOperationId = newOperationId();
        this.paymentResult.set(result);
        this.messageService.add({
          severity: 'success',
          summary: 'Pago registrado',
          detail: 'El saldo y el cronograma fueron actualizados.',
        });
      }
    });
  }

  protected openVoidPaymentDialog(payment: LoanPaymentRecord): void {
    if (payment.status !== 'posted') return;
    this.store.clearError();
    this.voidPaymentModel.set({ reasonCode: '', customReason: '' });
    this.voidPaymentForm().reset();
    this.bulkVoidDialogVisible.set(false);
    this.voidPaymentTarget.set(payment);
  }

  protected isPaymentSelected(paymentId: string): boolean {
    return this.selectedPaymentIds().has(paymentId);
  }

  protected setPaymentSelected(payment: LoanPaymentRecord, selected: boolean): void {
    if (payment.status !== 'posted') return;
    this.selectedPaymentIds.update((current) => {
      const next = new Set(current);
      if (selected) next.add(payment.id);
      else next.delete(payment.id);
      return next;
    });
  }

  protected setAllPostedPaymentsSelected(selected: boolean): void {
    this.selectedPaymentIds.set(
      selected ? new Set(this.postedPayments().map((payment) => payment.id)) : new Set(),
    );
  }

  protected clearPaymentSelection(): void {
    this.selectedPaymentIds.set(new Set());
  }

  protected openBulkVoidPaymentDialog(): void {
    const selectedCount = this.paymentSelectionSummary().selectedCount;
    if (selectedCount === 0 || selectedCount > 100) return;
    this.store.clearError();
    this.voidPaymentModel.set({ reasonCode: '', customReason: '' });
    this.voidPaymentForm().reset();
    this.voidPaymentTarget.set(null);
    this.bulkVoidDialogVisible.set(true);
  }

  protected closeVoidPaymentDialog(): void {
    if (this.store.voidingPayment()) return;
    this.voidPaymentTarget.set(null);
    this.bulkVoidDialogVisible.set(false);
    this.store.clearError();
  }

  protected submitVoidPayment(): void {
    const payment = this.voidPaymentTarget();
    const bulkVoid = this.bulkVoidDialogVisible();
    if (!payment && !bulkVoid) return;

    void submit(this.voidPaymentForm, async () => {
      const model = this.voidPaymentModel();
      const reason = resolveVoidReason(model.reasonCode, model.customReason);
      if (!reason) return;

      if (bulkVoid) {
        const selectedIds = this.selectedPaymentIds();
        const paymentIds = this.postedPayments()
          .filter((postedPayment) => selectedIds.has(postedPayment.id))
          .map((postedPayment) => postedPayment.id);
        if (paymentIds.length === 0 || paymentIds.length > 100) return;

        const result = await this.store.voidPaymentsBulk({
          loanId: this.loanId(),
          paymentIds,
          reason,
        });

        if (result) {
          this.bulkVoidDialogVisible.set(false);
          this.clearPaymentSelection();
          this.messageService.add({
            severity: 'success',
            summary: 'Pagos anulados',
            detail: `${result.voidedCount} pagos por S/ ${result.voidedAmount.toFixed(2)} fueron anulados y auditados.`,
            life: 5000,
          });
        }
        return;
      }

      if (!payment) return;

      const succeeded = await this.store.voidPayment({
        paymentId: payment.id,
        loanId: this.loanId(),
        reason,
      });

      if (succeeded) {
        this.voidPaymentTarget.set(null);
        this.setPaymentSelected(payment, false);
        this.messageService.add({
          severity: 'success',
          summary: 'Pago anulado',
          detail:
            'El saldo, el cronograma y la caja fueron actualizados sin eliminar el historial.',
          life: 5000,
        });
      }
    });
  }

  protected openVoidLoanDialog(): void {
    const detail = this.detail();
    if (detail?.loan.status !== 'active') return;
    this.store.clearError();
    this.voidLoanModel.set({ reasonCode: '', customReason: '' });
    this.voidLoanForm().reset();
    this.voidLoanDialogVisible.set(true);
    // With posted payments the dialog only offers to void them first.
    if (this.postedPayments().length === 0) void this.store.loadVoidLoanPreview(detail.loan.id);
  }

  protected closeVoidLoanDialog(): void {
    if (this.store.voidingLoan()) return;
    this.voidLoanDialogVisible.set(false);
    this.store.clearError();
  }

  /** Posted payments block the loan void: opens the bulk void with all of them selected. */
  protected voidPaymentsFirst(): void {
    this.voidLoanDialogVisible.set(false);
    this.setAllPostedPaymentsSelected(true);
    this.openBulkVoidPaymentDialog();
  }

  protected submitVoidLoan(): void {
    const detail = this.detail();
    const preview = this.voidLoanPreview();
    if (
      !detail ||
      !preview ||
      detail.loan.status !== 'active' ||
      this.postedPayments().length > 0
    ) {
      return;
    }

    void submit(this.voidLoanForm, async () => {
      const model = this.voidLoanModel();
      const reason = resolveVoidReason(model.reasonCode, model.customReason);
      if (!reason) return;

      const result = await this.store.voidLoan({ loanId: detail.loan.id, reason });
      if (!result) return;

      this.voidLoanDialogVisible.set(false);
      this.loanHistory.reload();
      this.messageService.add({
        severity: 'success',
        summary: 'Préstamo anulado',
        detail: this.voidLoanSummary(result, preview.cashCollectorName),
        life: 6000,
      });
    });
  }

  private voidLoanSummary(result: VoidLoanResult, cashCollectorName: string | null): string {
    const parts: string[] = [];
    if (result.reversedAmount > 0) {
      const cashBox = cashCollectorName
        ? `la caja de ${cashCollectorName}`
        : 'la caja del cobrador';
      parts.push(`${formatPen(result.reversedAmount)} volvieron a ${cashBox}.`);
    }
    if (result.reopenedLoanStatus) {
      parts.push(
        `El préstamo anterior volvió a quedar ${result.reopenedLoanStatus === 'active' ? 'activo' : 'pagado'}.`,
      );
    }
    if (result.closedRequestCount > 0) {
      parts.push(
        result.closedRequestCount === 1
          ? 'Se cerró 1 solicitud pendiente del préstamo.'
          : `Se cerraron ${result.closedRequestCount} solicitudes pendientes del préstamo.`,
      );
    }
    return parts.join(' ') || 'El préstamo quedó anulado y auditado.';
  }

  protected saveChanges(): void {
    if (!this.hasEditChanges()) return;

    void submit(this.editForm, async () => {
      const model = this.editModel();
      const reason = resolveLoanEditReason(model.reasonCode, model.customReason);
      if (!reason) return;

      const updated = await this.store.update({
        loanId: this.loanId(),
        principal: model.principal,
        interestRate: model.interestRate,
        frequency: model.frequency,
        installmentCount: model.installmentCount,
        startedOn: model.startedOn,
        reason,
      });

      if (updated) {
        this.editing.set(false);
        this.messageService.add({
          severity: 'success',
          summary: 'Préstamo actualizado',
          detail: 'Las condiciones y el cronograma fueron recalculados correctamente.',
        });
      }
    });
  }

  protected openRenewDialog(): void {
    const detail = this.detail();
    if (!detail || !this.canRenew()) return;

    this.editing.set(false);
    this.store.clearError();
    this.renewResult.set(null);
    this.renewModel.set(
      emptyRenewModel(
        detail.loan.status === 'paid'
          ? detail.loan.principal
          : Math.max(this.remainingBalance(), detail.loan.principal),
      ),
    );
    this.renewForm().reset();
    this.renewDialogVisible.set(true);
  }

  protected closeRenewDialog(): void {
    if (this.store.renewing()) return;

    const result = this.renewResult();
    this.renewDialogVisible.set(false);
    this.renewResult.set(null);
    this.store.clearError();

    if (result) {
      this.router.navigate(['/admin/prestamos', result.loanId]);
    }
  }

  protected onRenewDialogVisibleChange(visible: boolean): void {
    if (visible) {
      this.renewDialogVisible.set(true);
      return;
    }
    this.closeRenewDialog();
  }

  protected submitRenewal(): void {
    void submit(this.renewForm, async () => {
      const model = this.renewModel();
      const result = await this.store.renew({
        loanId: this.loanId(),
        principal: model.principal,
        interestRate: model.interestRate,
        frequency: model.frequency,
        installmentCount: model.installmentCount,
        startedOn: model.startedOn,
      });

      if (result) {
        this.renewResult.set(result);
        this.messageService.add({
          severity: 'success',
          summary: 'Préstamo renovado',
          detail: 'El préstamo anterior se cerró y se generó un nuevo cronograma.',
        });
      }
    });
  }

  protected frequencyLabel(frequency: LoanFrequency): string {
    return this.frequencyOptions.find((option) => option.value === frequency)?.label ?? frequency;
  }

  protected loanStatusLabel(status: LoanStatus): string {
    return { active: 'Activo', paid: 'Pagado', renewed: 'Renovado', voided: 'Anulado' }[status];
  }

  protected loanStatusSeverity(status: LoanStatus): TagSeverity {
    return status === 'active' ? 'success' : status === 'voided' ? 'danger' : 'secondary';
  }

  protected installmentStatusLabel(status: LoanInstallmentStatus): string {
    return { pending: 'Pendiente', partial: 'Pago parcial', overdue: 'Vencido', paid: 'Pagado' }[
      status
    ];
  }

  protected installmentSeverity(status: LoanInstallmentStatus): TagSeverity {
    return { pending: 'secondary', partial: 'warn', overdue: 'danger', paid: 'success' }[
      status
    ] as TagSeverity;
  }

  protected paymentStatusLabel(status: LoanPaymentRecord['status']): string {
    return status === 'posted' ? 'Registrado' : 'Anulado';
  }

  protected paymentSeverity(status: LoanPaymentRecord['status']): TagSeverity {
    return status === 'posted' ? 'success' : 'danger';
  }

  protected paymentMethodLabel(method: string): string {
    const labels: Record<string, string> = {
      cash: 'Efectivo',
      yape: 'Yape',
      plin: 'Plin',
      transfer: 'Transferencia',
    };
    return labels[method.toLowerCase()] ?? method;
  }
}
