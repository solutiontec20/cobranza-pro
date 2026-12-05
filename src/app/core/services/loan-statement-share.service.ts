import { Service } from '@angular/core';
import {
  buildLoanStatement,
  buildLoanStatementText,
  buildLoanStatementWhatsAppMessage,
  loanStatementFileName,
} from '../calculations/loan-statement';
import { formatWhatsAppNumber, toWhatsAppNumber, whatsAppChatUrl } from '../calculations/whatsapp';
import { LoanDetail } from '../models/loan.model';

export type LoanStatementShareResult = 'done' | 'cancelled';
export type LoanStatementFileKind = 'pdf' | 'png';

export interface LoanStatementWhatsAppLink {
  url: string;
  displayNumber: string;
}

const MIME_TEXT = 'text/plain';
const SHARE_TITLE = 'Estado de cuenta del préstamo';

export const LOAN_STATEMENT_MIME: Record<LoanStatementFileKind, string> = {
  pdf: 'application/pdf',
  png: 'image/png',
};

@Service()
export class LoanStatementShareService {
  canShareText(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  }

  /** Only some mobile browsers can attach a file of a given type to the native share sheet. */
  canShareFile(type: string = MIME_TEXT): boolean {
    if (
      !this.canShareText() ||
      typeof navigator.canShare !== 'function' ||
      typeof File === 'undefined'
    ) {
      return false;
    }
    const extension = type === MIME_TEXT ? 'txt' : (type.split('/')[1] ?? 'bin');
    return navigator.canShare({
      files: [new File([''], `estado-de-cuenta.${extension}`, { type })],
    });
  }

  canCopy(): boolean {
    return typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function';
  }

  shareText(detail: LoanDetail, issuedAt = new Date()): Promise<LoanStatementShareResult> {
    return this.share({ title: SHARE_TITLE, text: buildLoanStatementText(detail, issuedAt) });
  }

  shareFile(detail: LoanDetail, issuedAt = new Date()): Promise<LoanStatementShareResult> {
    const file = new File(
      [buildLoanStatementText(detail, issuedAt)],
      loanStatementFileName(detail, issuedAt),
      { type: MIME_TEXT },
    );
    return this.share({ title: SHARE_TITLE, files: [file] });
  }

  async copy(detail: LoanDetail, issuedAt = new Date()): Promise<void> {
    await navigator.clipboard.writeText(buildLoanStatementText(detail, issuedAt));
  }

  download(detail: LoanDetail, issuedAt = new Date()): void {
    const blob = new Blob([buildLoanStatementText(detail, issuedAt)], {
      type: `${MIME_TEXT};charset=utf-8`,
    });
    this.saveBlob(blob, loanStatementFileName(detail, issuedAt));
  }

  /** Downloads the PDF and drawing code in the background so a later share starts instantly. */
  async preloadRenderers(): Promise<void> {
    const [pdf] = await Promise.all([
      import('./loan-statement-pdf'),
      import('./loan-statement-image'),
    ]);
    await pdf.loadPdfLibraries();
  }

  /** Generates the PDF or PNG in the browser; jsPDF and the drawing code load only on first use. */
  async createFile(
    kind: LoanStatementFileKind,
    detail: LoanDetail,
    issuedAt = new Date(),
  ): Promise<File> {
    const statement = buildLoanStatement(detail, issuedAt);
    const blob =
      kind === 'pdf'
        ? await (await import('./loan-statement-pdf')).renderLoanStatementPdf(statement)
        : await (await import('./loan-statement-image')).renderLoanStatementImage(statement);
    return new File([blob], loanStatementFileName(detail, issuedAt, kind), {
      type: LOAN_STATEMENT_MIME[kind],
    });
  }

  shareGeneratedFile(file: File): Promise<LoanStatementShareResult> {
    return this.share({ title: SHARE_TITLE, files: [file] });
  }

  downloadFile(file: File): void {
    this.saveBlob(file, file.name);
  }

  /** Click-to-chat link with a short summary, or `null` when the client has no valid mobile. */
  whatsAppLink(detail: LoanDetail, issuedAt = new Date()): LoanStatementWhatsAppLink | null {
    const number = toWhatsAppNumber(detail.client.phone);
    if (!number) return null;
    const message = buildLoanStatementWhatsAppMessage(buildLoanStatement(detail, issuedAt));
    return { url: whatsAppChatUrl(number, message), displayNumber: formatWhatsAppNumber(number) };
  }

  private saveBlob(blob: Blob, fileName: string): void {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    // Revoking right away can cancel the download in some mobile browsers.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  private async share(data: ShareData): Promise<LoanStatementShareResult> {
    try {
      await navigator.share(data);
      return 'done';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return 'cancelled';
      }
      throw error;
    }
  }
}
