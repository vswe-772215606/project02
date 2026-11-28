import { describe, expect, it } from 'vitest';
import { Errors } from './errors';

describe('order errors', () => {
  it('a closed bill answers 409 in Uzbek and names its status', () => {
    const e = Errors.OrderNotOpen('CLOSED');
    expect({ code: e.code, http: e.httpStatus, message: e.message, details: e.details })
      .toEqual({ code: 'ILLEGAL_STATE', http: 409, message: 'Bu hisob allaqachon yopilgan', details: { status: 'CLOSED' } });
  });

  it('a cancelled order says so', () => {
    expect(Errors.OrderNotOpen('CANCELED').message).toBe('Bu buyurtma bekor qilingan');
  });

  it('a payment mismatch states both sums with spaces', () => {
    const e = Errors.PaymentMismatch(8000, 16000);
    expect({ code: e.code, http: e.httpStatus, message: e.message, details: e.details }).toEqual({
      code: 'PAYMENT_MISMATCH',
      http: 400,
      message: "To'lovlar 8 000 so'm, hisob esa 16 000 so'm. Hisob o'zgargan bo'lishi mumkin — qayta tekshiring.",
      details: { paid: 8000, due: 16000 },
    });
  });
});
