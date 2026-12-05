import {
  afterNextRender,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { MessageService } from 'primeng/api';
import { ButtonModule } from 'primeng/button';
import { LoanDetail } from '../../../core/models/loan.model';
import {
  LOAN_STATEMENT_MIME,
  LoanStatementFileKind,
  LoanStatementShareService,
} from '../../../core/services/loan-statement-share.service';

type StatementAction =
  | 'share-pdf'
  | 'share-png'
  | 'download-pdf'
  | 'download-png'
  | 'share-text'
  | 'share-txt'
  | 'download-txt'
  | 'copy';

const KIND_LABEL: Record<LoanStatementFileKind, string> = { pdf: 'PDF', png: 'imagen' };

interface MoreOption {
  action: StatementAction;
  label: string;
  icon: string;
  run: () => Promise<void>;
}

let nextInstanceId = 0;

@Component({
  selector: 'app-loan-statement-actions',
  imports: [ButtonModule],
  host: { class: 'block' },
  template: `
    @if (detail().loan.status !== 'voided') {
      <div role="group" aria-label="Estado de cuenta del préstamo" class="flex flex-col gap-3">
        <div>
          <h3 class="m-0 text-sm font-semibold text-surface-800 dark:text-surface-100">
            Estado de cuenta
          </h3>
          <p class="mt-1 mb-0 text-xs text-surface-500 dark:text-surface-400">
            Cronograma de pagos y pagos recibidos para enviar al cliente en PDF, imagen o WhatsApp.
          </p>
        </div>

        <div class="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap">
          @if (whatsApp(); as link) {
            <a
              pButton
              severity="success"
              class="w-full justify-center sm:w-auto"
              [href]="link.url"
              target="_blank"
              rel="noopener noreferrer"
            >
              <i class="pi pi-whatsapp" aria-hidden="true"></i>
              WhatsApp {{ link.displayNumber }}
              <span class="sr-only">(se abre en otra pestaña)</span>
            </a>
          }
          @for (kind of fileKinds; track kind) {
            <button
              pButton
              type="button"
              severity="secondary"
              variant="outlined"
              class="w-full justify-center sm:w-auto"
              [disabled]="busy() !== null"
              [attr.aria-busy]="isBusy(kind) ? 'true' : null"
              (click)="canShare[kind] ? shareFile(kind) : downloadFile(kind)"
            >
              <i
                [class]="isBusy(kind) ? 'pi pi-spin pi-spinner' : kindIcon[kind]"
                aria-hidden="true"
              ></i>
              {{ canShare[kind] ? 'Compartir' : 'Descargar' }} {{ kindLabel[kind] }}
            </button>
          }
          <button
            pButton
            type="button"
            severity="secondary"
            variant="text"
            class="w-full justify-center sm:w-auto"
            [attr.aria-expanded]="showMore()"
            [attr.aria-controls]="moreId"
            (click)="showMore.set(!showMore())"
          >
            <i
              [class]="showMore() ? 'pi pi-chevron-up' : 'pi pi-chevron-down'"
              aria-hidden="true"
            ></i>
            Más opciones
          </button>
        </div>

        <div
          [id]="moreId"
          [hidden]="!showMore()"
          class="grid grid-cols-1 gap-2 border-t border-surface-200 pt-3 sm:flex sm:flex-wrap dark:border-surface-700"
        >
          @for (option of moreOptions; track option.action) {
            <button
              pButton
              type="button"
              severity="secondary"
              variant="outlined"
              size="small"
              class="w-full justify-center sm:w-auto"
              [disabled]="busy() !== null"
              [attr.aria-busy]="busy() === option.action ? 'true' : null"
              (click)="option.run()"
            >
              <i
                [class]="busy() === option.action ? 'pi pi-spin pi-spinner' : option.icon"
                aria-hidden="true"
              ></i>
              {{ option.label }}
            </button>
          }
        </div>

        @if (!whatsApp()) {
          <p class="m-0 text-xs text-surface-500 dark:text-surface-400">
            El cliente no tiene un celular válido registrado, por eso no se muestra WhatsApp.
          </p>
        }
      </div>
    }
  `,
})
export class LoanStatementActions {
  readonly detail = input.required<LoanDetail>();

  protected readonly statement = inject(LoanStatementShareService);
  private readonly messageService = inject(MessageService);

  protected readonly fileKinds: readonly LoanStatementFileKind[] = ['pdf', 'png'];
  protected readonly kindLabel = KIND_LABEL;
  protected readonly kindIcon: Record<LoanStatementFileKind, string> = {
    pdf: 'pi pi-file-pdf',
    png: 'pi pi-image',
  };
  protected readonly canShare: Record<LoanStatementFileKind, boolean> = {
    pdf: this.statement.canShareFile(LOAN_STATEMENT_MIME.pdf),
    png: this.statement.canShareFile(LOAN_STATEMENT_MIME.png),
  };

  protected readonly busy = signal<StatementAction | null>(null);
  protected readonly showMore = signal(false);
  protected readonly moreId = `loan-statement-more-${nextInstanceId++}`;
  protected readonly whatsApp = computed(() => this.statement.whatsAppLink(this.detail()));
  /** Downloads when the main buttons share, plus the original plain-text options. */
  protected readonly moreOptions: readonly MoreOption[] = [
    ...this.fileKinds
      .filter((kind) => this.canShare[kind])
      .map<MoreOption>((kind) => ({
        action: `download-${kind}`,
        label: `Descargar ${KIND_LABEL[kind]}`,
        icon: 'pi pi-download',
        run: () => this.downloadFile(kind),
      })),
    ...(this.statement.canShareText()
      ? [
          {
            action: 'share-text',
            label: 'Compartir texto',
            icon: 'pi pi-share-alt',
            run: () => this.shareText(),
          } satisfies MoreOption,
        ]
      : []),
    ...(this.statement.canShareFile()
      ? [
          {
            action: 'share-txt',
            label: 'Enviar archivo .txt',
            icon: 'pi pi-paperclip',
            run: () => this.shareTxt(),
          } satisfies MoreOption,
        ]
      : []),
    {
      action: 'download-txt',
      label: 'Descargar .txt',
      icon: 'pi pi-download',
      run: () => this.downloadTxt(),
    },
    ...(this.statement.canCopy()
      ? [
          {
            action: 'copy',
            label: 'Copiar texto',
            icon: 'pi pi-copy',
            run: () => this.copy(),
          } satisfies MoreOption,
        ]
      : []),
  ];

  /** Kept only when the browser rejects a share for lack of a recent tap, so the next tap is instant. */
  private readonly prepared = new Map<LoanStatementFileKind, { detail: LoanDetail; file: File }>();

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (!this.canShare.pdf && !this.canShare.png) return;
      // Sharing must start right after the tap, so phones download the PDF code while idle.
      const warmUp = () => void this.statement.preloadRenderers().catch(() => undefined);
      if ('requestIdleCallback' in window) {
        const handle = window.requestIdleCallback(warmUp, { timeout: 4000 });
        destroyRef.onDestroy(() => window.cancelIdleCallback(handle));
      } else {
        const handle = setTimeout(warmUp, 1500);
        destroyRef.onDestroy(() => clearTimeout(handle));
      }
    });
  }

  protected isBusy(kind: LoanStatementFileKind): boolean {
    const action = this.busy();
    return action === `share-${kind}` || action === `download-${kind}`;
  }

  protected shareFile(kind: LoanStatementFileKind): Promise<void> {
    return this.run(
      `share-${kind}`,
      async () => {
        const file = await this.fileFor(kind);
        try {
          await this.statement.shareGeneratedFile(file);
          this.prepared.delete(kind);
        } catch (error) {
          if (error instanceof DOMException && error.name === 'NotAllowedError') {
            this.prepared.set(kind, { detail: this.detail(), file });
            this.messageService.add({
              severity: 'info',
              summary: `El ${KIND_LABEL[kind]} está listo`,
              detail: `Toque "Compartir ${KIND_LABEL[kind]}" otra vez para enviarlo.`,
            });
            return;
          }
          throw error;
        }
      },
      `No se pudo compartir el ${KIND_LABEL[kind]}.`,
    );
  }

  protected downloadFile(kind: LoanStatementFileKind): Promise<void> {
    return this.run(
      `download-${kind}`,
      async () => {
        this.statement.downloadFile(await this.statement.createFile(kind, this.detail()));
        this.notify(
          kind === 'pdf' ? 'PDF descargado' : 'Imagen descargada',
          'Revise la carpeta de descargas del dispositivo.',
        );
      },
      `No se pudo generar el ${KIND_LABEL[kind]}.`,
    );
  }

  protected shareText(): Promise<void> {
    return this.run(
      'share-text',
      async () => {
        await this.statement.shareText(this.detail());
      },
      'No se pudo compartir.',
    );
  }

  protected shareTxt(): Promise<void> {
    return this.run(
      'share-txt',
      async () => {
        await this.statement.shareFile(this.detail());
      },
      'No se pudo compartir.',
    );
  }

  protected downloadTxt(): Promise<void> {
    return this.run(
      'download-txt',
      async () => {
        this.statement.download(this.detail());
        this.notify(
          'Estado de cuenta descargado',
          'Revise la carpeta de descargas del dispositivo.',
        );
      },
      'No se pudo descargar el archivo.',
    );
  }

  protected copy(): Promise<void> {
    return this.run(
      'copy',
      async () => {
        await this.statement.copy(this.detail());
        this.notify('Texto copiado', 'Ya puede pegarlo en WhatsApp, correo o un mensaje.');
      },
      'No se pudo copiar el texto.',
    );
  }

  private async fileFor(kind: LoanStatementFileKind): Promise<File> {
    const ready = this.prepared.get(kind);
    if (ready && ready.detail === this.detail()) return ready.file;
    this.prepared.delete(kind);
    return this.statement.createFile(kind, this.detail());
  }

  private async run(
    action: StatementAction,
    task: () => Promise<void>,
    failure: string,
  ): Promise<void> {
    if (this.busy()) return;
    this.busy.set(action);
    try {
      await task();
    } catch {
      this.messageService.add({
        severity: 'error',
        summary: 'Estado de cuenta',
        detail: `${failure} Intente nuevamente o use otra opción.`,
      });
    } finally {
      this.busy.set(null);
    }
  }

  private notify(summary: string, detail: string): void {
    this.messageService.add({ severity: 'success', summary, detail });
  }
}
