import { describe, expect, it } from 'vitest';

import type { DayMoney } from '@/api/reports';
import { bugunFigures, drawerFigures, financeTiles, signedKassa } from './day-money-view';

const NB = '\u00a0';
// 07-day's day (money rules §3.9): Sotuv 165 000, Xizmat haqi 25 000, Tan narx 73 000, Kirim 180 000
// (naqd 130 000, karta 50 000), Chiqim 170 000 (all naqd), Xarajat 40 000, Kassa 130 000 - 170 000 = -40 000, Foyda 52 000.
const day: DayMoney = {
  sotuv: '165000', xizmatHaqi: '25000', tanNarx: '73000',
  kirim: { naqd: '130000', karta: '50000', jami: '180000' },
  chiqim: { naqd: '170000', karta: '0', jami: '170000' },
  xarajat: '40000', kassa: '-40000', foyda: '52000',
};

describe('bugunFigures', () => {
  it('reads the four words from the ledger, in order, with their notes', () => {
    expect(bugunFigures(day)).toEqual([
      { label: 'Sotuv', value: `165${NB}000`, note: `Xizmat haqi 25${NB}000 alohida` },
      { label: 'Kassa', value: `-40${NB}000`, note: 'Naqd: kirim − chiqim' },
      { label: 'Chiqim', value: `170${NB}000`, note: `Naqd 170${NB}000 · Karta 0` },
      { label: 'Foyda', value: `52${NB}000`, note: 'Sotuv − Tan narx − Xarajat' },
    ]);
  });

  it('shows a dash for every value while the ledger is loading', () => {
    expect(bugunFigures(undefined).map((f) => f.value)).toEqual(['—', '—', '—', '—']);
  });
});

describe('signedKassa', () => {
  it('puts + on zero and above and keeps the ASCII minus below', () => {
    expect([signedKassa('95000'), signedKassa('0'), signedKassa('-40000')]).toEqual([`+95${NB}000`, '+0', `-40${NB}000`]);
  });
});

describe('financeTiles', () => {
  it('leads with Sotuv, Tan narx, Xarajat and Foyda from money', () => {
    expect(financeTiles(day, 12)).toEqual([
      { label: 'Sotuv', value: `165${NB}000`, note: '12 ta porsiya' },
      { label: 'Tan narx', value: `73${NB}000`, note: 'Sotilgan ovqat tan narxi' },
      { label: 'Xarajat', value: `40${NB}000`, note: 'Mahsulot xaridi va ochiq avanssiz' },
      { label: 'Foyda', value: `52${NB}000`, note: 'Sotuv − Tan narx − Xarajat' },
    ]);
  });
});

describe('drawerFigures', () => {
  it('splits naqd Chiqim into Mahsulot xaridi and the rest, and keeps Karta out of Kassa', () => {
    // 170 000 naqd Chiqim = Mahsulot xaridi 80 000 + boshqa 90 000.
    const f = drawerFigures(day, 80000);
    expect(f.chiqimSub).toBe(`Mahsulot xaridi 80${NB}000 · boshqa 90${NB}000`);
    expect(f.kassa).toBe(`-40${NB}000`);
    expect(f.kartaKirim).toBe(`50${NB}000`);
    expect(f.kartaChiqim).toBe('0');
  });
});

describe('drawerFigures with waiter payouts', () => {
  // 215 000 naqd Chiqim = Mahsulot xaridi 80 000 + Ofitsiantlarga berildi 45 000 + boshqa 90 000.
  it('keeps the three parts of naqd Chiqim adding up', () => {
    const paid: DayMoney = { ...day, chiqim: { naqd: '215000', karta: '0', jami: '215000' }, kassa: '-85000' };
    expect(drawerFigures(paid, 80000, 45000).chiqimSub).toBe(`Mahsulot xaridi 80${NB}000 · boshqa 90${NB}000`);
  });
  it('without payouts nothing changes', () => {
    expect(drawerFigures(day, 80000).chiqimSub).toBe(`Mahsulot xaridi 80${NB}000 · boshqa 90${NB}000`);
  });
});

