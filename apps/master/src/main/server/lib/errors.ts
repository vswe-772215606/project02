import { formatUZS } from './format';

export class AppError extends Error {
  constructor(
    public code: string,
    public httpStatus: number,
    message: string,
    public details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

const ORDER_NOT_OPEN: Record<string, string> = {
  CLOSED: 'Bu hisob allaqachon yopilgan',
  CANCELED: 'Bu buyurtma bekor qilingan',
};

export const Errors = {
  Unauthorized: () => new AppError('UNAUTHORIZED', 401, 'Authentication required'),
  Forbidden: (msg = 'Forbidden') => new AppError('FORBIDDEN', 403, msg),
  NotFound: (entity: string) => new AppError('NOT_FOUND', 404, `${entity} not found`),
  Conflict: (msg: string) => new AppError('CONFLICT', 409, msg),
  Business: (code: string, msg: string, httpStatus = 409, details?: unknown) =>
    new AppError(code, httpStatus, msg, details),
  Validation: (msg: string, details?: unknown) =>
    new AppError('VALIDATION', 400, msg, details),
  IllegalStateTransition: (from: string, to: string) =>
    new AppError('ILLEGAL_STATE', 409, `Cannot transition from ${from} to ${to}`),
  OutOfStock: (itemName: string, parentDishName?: string) =>
    new AppError(
      'OUT_OF_STOCK',
      409,
      parentDishName
        ? `${itemName} (${parentDishName} uchun) yetarli emas`
        : `${itemName} yetarli emas`,
      parentDishName ? { ingredientName: itemName, parentDishName } : { ingredientName: itemName },
    ),
  ItemUnavailable: (itemName: string) =>
    new AppError('ITEM_UNAVAILABLE', 409, `${itemName} hozir mavjud emas`, { itemName }),
  TableBusy: () => new AppError('CONFLICT', 409, 'Bu stolda ochiq buyurtma bor'),
  PrintFailed: (msg: string, details?: unknown) =>
    new AppError('PRINT_FAILED', 500, msg, details),
  Locked: (until: Date) =>
    new AppError('LOCKED', 423, `Account locked until ${until.toISOString()}`, { until }),
  LineNotLive: () => new AppError('LINE_NOT_LIVE', 409, "Bu qator allaqachon olib tashlangan"),
  OrderNotOpen: (status: string) =>
    new AppError('ILLEGAL_STATE', 409, ORDER_NOT_OPEN[status] ?? "Buyurtma holati o'zgargan — ro'yxatni yangilang", { status }),
  PaymentMismatch: (paid: number, due: number) =>
    new AppError(
      'PAYMENT_MISMATCH',
      400,
      `To'lovlar ${formatUZS(paid)} so'm, hisob esa ${formatUZS(due)} so'm. Hisob o'zgargan bo'lishi mumkin — qayta tekshiring.`,
      { paid, due },
    ),
  PrinterNotConfigured: () => new AppError('PRINTER_NOT_CONFIGURED', 409, 'Chek printeri tanlanmagan'),
  DebtMetadataRequired: () =>
    new AppError('DEBT_METADATA_REQUIRED', 400, 'Qarz uchun qarzdor ma\'lumoti kiritilishi shart'),
  DebtAlreadyExists: () =>
    new AppError('DEBT_ALREADY_EXISTS', 409, 'Bu buyurtma uchun qarz allaqachon yaratilgan'),
  DebtNotOpen: () =>
    new AppError('DEBT_NOT_OPEN', 409, 'Qarz allaqachon yopilgan yoki mavjud emas'),
  DebtOverpay: () =>
    new AppError('DEBT_OVERPAY', 400, 'To\'lov summasi qolgan qarzdan katta bo\'lishi mumkin emas'),
  DebtAlreadyWrittenOff: () =>
    new AppError('DEBT_ALREADY_WRITTEN_OFF', 409, 'Bu qarz allaqachon hisobdan chiqarilgan'),
  ExpenseImmutable: () =>
    new AppError('EXPENSE_IMMUTABLE', 409, 'Chiqim yozuvini to\'g\'ridan-to\'g\'ri o\'zgartirib bo\'lmaydi'),
  ExpenseAlreadyReversed: () =>
    new AppError('EXPENSE_ALREADY_REVERSED', 409, 'Bu chiqim allaqachon bekor qilingan'),
  ExpenseAlreadyWrittenOff: () =>
    new AppError('EXPENSE_ALREADY_WRITTEN_OFF', 409, 'Bu avans allaqachon hisobdan chiqarilgan'),
  AvansReversed: () =>
    new AppError('AVANS_REVERSED', 409, 'Bu avans bekor qilingan'),
  AvansHasReturns: () =>
    new AppError('AVANS_HAS_RETURNS', 409, "Bu avansdan pul qaytgan. Avval qaytgan pulni hisobga oling — avansni bekor qilib bo'lmaydi."),
  AvansWrittenOff: () =>
    new AppError('AVANS_WRITTEN_OFF', 409, "Bu avans yo'qotish deb yozilgan — bekor qilib bo'lmaydi."),
  PastDayNeedsCorrection: () =>
    new AppError('PAST_DAY_NEEDS_CORRECTION', 409, "Bu kun yopilgan. Uni tuzatish uchun \"O'tgan kun\"ni tanlang"),
  FutureDay: () =>
    new AppError('FUTURE_DAY', 400, "Kelgusi kunga chiqim yozib bo'lmaydi"),
  DishSoldKindLocked: () =>
    new AppError('DISH_SOLD_KIND_LOCKED', 409, "Bu taom sotilgan. Turini o'zgartirib bo'lmaydi — yangi taom qo'shing."),
  FutureMoment: () =>
    new AppError('FUTURE_MOMENT', 400, "Kelajakdagi vaqt bilan chiqim yozib bo'lmaydi."),
  ExpenseReversalInvalid: (msg = 'Chiqimni bekor qilish so\'rovi noto\'g\'ri') =>
    new AppError('EXPENSE_REVERSAL_INVALID', 400, msg),
  DayAlreadyClosed: () =>
    new AppError('DAY_ALREADY_CLOSED', 409, 'Bu kun allaqachon yopilgan'),
  DayCloseTooEarly: () =>
    new AppError(
      'DAY_CLOSE_TOO_EARLY',
      409,
      "Ertalabki sanoq kechagi kunni yopdi. Bugungi kunni 12:00 dan keyin yopish mumkin.",
    ),
  /** With the new Kutilgan only where it is known at the refusal; without it the message quotes none. */
  DayCloseStale: (expected?: number) =>
    expected === undefined
      ? new AppError('DAY_CLOSE_STALE', 409, "Kassa o'zgardi. Qaytadan oching va yangi Kutilganni ko'ring.")
      : new AppError('DAY_CLOSE_STALE', 409, `Kassa o'zgardi: Kutilgan endi ${formatUZS(expected)}. Qayta tekshiring.`, { expected }),
  DayCloseNotLatest: () =>
    new AppError('DAY_CLOSE_NOT_LATEST', 409, 'Faqat oxirgi yopishni tuzatish mumkin'),
  /** `lastClosedAt`: the latest close's moment, "30.11 23:10" (Tashkent), so the admin sees until when. */
  DayCloseClock: (lastClosedAt?: string) =>
    new AppError(
      'DAY_CLOSE_CLOCK',
      409,
      "Kompyuter vaqti noto'g'ri: oxirgi yopilishdan oldingi vaqt ko'rsatilmoqda. Sana va vaqtni tekshiring."
        + (lastClosedAt ? ` Oxirgi yopilish vaqti: ${lastClosedAt}. Kompyuter vaqti undan oldin.` : ''),
    ),
};
