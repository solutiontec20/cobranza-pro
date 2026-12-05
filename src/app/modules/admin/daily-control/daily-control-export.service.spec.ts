import { DailyControlRow } from '../../../core/models/daily-control.model';
import { toDailyControlCsv } from './daily-control-export.service';

const row: DailyControlRow = {
  loanId: 'loan-1', clientId: 'client-1', clientDni: '45678901',
  clientName: 'María "Majo" López', collectorId: 'collector-1', collectorName: 'José Pérez',
  principalAmount: 300, totalAmount: 360, startedOn: '2026-10-01', endDate: '2026-10-30',
  installmentAmount: 12, scheduledOnDate: 12, collectedOnDate: 8.5, paidToDate: 180,
  balanceAsOf: 180, oldestUnpaidDueDate: '2026-10-18', overdueDays: 3, status: 'overdue',
};

describe('toDailyControlCsv', () => {
  it('creates an Excel-friendly UTF-8 CSV and escapes text safely', () => {
    const csv = toDailyControlCsv([row]);

    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"María ""Majo"" López"');
    expect(csv).toContain('"8.50"');
    expect(csv).toContain('"Con atraso"');
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('stops a client name from running as a spreadsheet formula', () => {
    const csv = toDailyControlCsv([{ ...row, clientName: '=HYPERLINK("http://x","y")' }]);

    expect(csv).toContain(`\r\n"'=HYPERLINK(""http://x"",""y"")";"45678901";`);
  });

  it.each([
    ['@', '@SUM(1+1)', `"'@SUM(1+1)"`],
    ['+', '+1+1', `"'+1+1"`],
    ['-', '-2+3', `"'-2+3"`],
    ['a tab', '\t=1+1', `"'\t=1+1"`],
    ['a carriage return', '\r=1+1', `"'\r=1+1"`],
    ['a line feed', '\n=1+1', `"'\n=1+1"`],
    ['a full-width =', '＝1+1', `"'＝1+1"`],
    ['a full-width +', '＋1+1', `"'＋1+1"`],
    ['a full-width -', '－2+3', `"'－2+3"`],
    ['a full-width @', '＠SUM(1+1)', `"'＠SUM(1+1)"`],
  ])('stops a collector name starting with %s from running as a formula', (_, name, cell) => {
    const csv = toDailyControlCsv([{ ...row, collectorName: name }]);

    expect(csv).toContain(`;"45678901";${cell};`);
  });

  it('keeps a negative amount as a plain number', () => {
    const csv = toDailyControlCsv([{ ...row, balanceAsOf: -12.5 }]);

    expect(csv).toContain(';"180.00";"-12.50";"2026-10-18";');
  });
});
