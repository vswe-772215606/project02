import { describe, expect, it } from 'vitest';

import { billName, confirmErrorOutcome, printFailureNotice } from './confirm-result';

const atTable = { tableName: 'Stol 5', orderType: 'DINE_IN', orderNumber: 'K3J9AB' } as const;
const takeaway = { tableName: null, orderType: 'TAKEAWAY', orderNumber: 'C29F05' } as const;

describe('printFailureNotice', () => {
  it('says nothing when the bill printed', () => {
    expect(printFailureNotice({ ...atTable, billPrinted: true, printErrorCode: null })).toBeNull();
  });

  it('tells the admin to check the printer and reprint', () => {
    const notice = printFailureNotice({ ...atTable, billPrinted: false, printErrorCode: 'PRINT_FAILED' });
    expect(notice?.title).toBe('Chek chiqmadi');
    expect(notice?.description).toContain('Printerni tekshiring');
  });

  it('points to Sozlamalar when no printer is chosen', () => {
    const notice = printFailureNotice({ ...atTable, billPrinted: false, printErrorCode: 'PRINTER_NOT_CONFIGURED' });
    expect(notice?.description).toContain('Sozlamalarda');
  });

  it('a failure with no code is a printer fault, not a missing printer', () => {
    const notice = printFailureNotice({ ...atTable, billPrinted: false, printErrorCode: null });
    expect({ fix: notice?.description.includes('Printerni tekshiring'), settings: notice?.description.includes('Sozlamalarda') })
      .toEqual({ fix: true, settings: false });
  });

  it('starts with the bill it is about, so stacked notices can be told apart', () => {
    const failed = { billPrinted: false, printErrorCode: 'PRINT_FAILED' };
    expect(printFailureNotice({ ...atTable, ...failed })?.description).toMatch(/^Stol 5: Hisob yopildi/);
    expect(printFailureNotice({ ...takeaway, ...failed })?.description).toMatch(/^Olib ketish #C29F05: Hisob yopildi/);
    expect(
      printFailureNotice({ ...atTable, billPrinted: false, printErrorCode: 'PRINTER_NOT_CONFIGURED' })?.description,
    ).toMatch(/^Stol 5: /);
  });
});

describe('billName', () => {
  it('names a bill by its table, as the queue does', () => {
    expect(billName(atTable)).toBe('Stol 5');
  });

  it('names a bill with no table by its number', () => {
    expect(billName(takeaway)).toBe('Olib ketish #C29F05');
    expect(billName({ tableName: null, orderType: 'DINE_IN', orderNumber: 'F63B17' })).toBe('Buyurtma #F63B17');
  });
});

describe('confirmErrorOutcome', () => {
  it('a bill another station closed leaves the ticket and reloads the queue', () => {
    expect(confirmErrorOutcome({ code: 'ILLEGAL_STATE', message: 'Bu hisob allaqachon yopilgan' }))
      .toEqual({ message: 'Bu hisob allaqachon yopilgan', leaveTicket: true, reloadOrder: true });
  });
  it('a bill that changed stays on the ticket and reloads it', () => {
    expect(confirmErrorOutcome({ code: 'PAYMENT_MISMATCH', message: "To'lovlar 8 000 so'm, hisob esa 16 000 so'm." }))
      .toEqual({ message: "To'lovlar 8 000 so'm, hisob esa 16 000 so'm.", leaveTicket: false, reloadOrder: true });
  });
  it('any other error stays on the ticket as it is', () => {
    expect(confirmErrorOutcome({ code: 'VALIDATION', message: "Nasiya summasi 0 dan katta bo'lishi kerak" }))
      .toEqual({ message: "Nasiya summasi 0 dan katta bo'lishi kerak", leaveTicket: false, reloadOrder: false });
  });
});
