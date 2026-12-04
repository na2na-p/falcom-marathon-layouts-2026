import { afterEach, describe, expect, it, vi } from 'vitest';

import { formatNowJst, formatScheduledStartJst } from '@/bundle/graphics/lib/broadcast-wall-clock';

describe('formatNowJst', () => {
  it('日付トグル false のときは JST の HH:mm のみを返す', () => {
    const now = new Date('2026-06-21T05:05:30.000Z');
    expect(formatNowJst(now, false)).toBe('14:05');
  });

  it('日付トグル true のときは JST の yyyy/mm/dd HH:mm を返す', () => {
    const now = new Date('2026-06-21T00:03:07.000Z');
    expect(formatNowJst(now, true)).toBe('2026/06/21 09:03');
  });

  it('時/分は 2 桁ゼロ詰めされる(00 等のレイアウト崩れ防止・JST 年跨ぎも繰上げ)', () => {
    const now = new Date('2025-12-31T15:00:00.000Z');
    expect(formatNowJst(now, true)).toBe('2026/01/01 00:00');
  });

  it('分の境界(59→00)で桁ぶれせず常に 2 桁を維持する', () => {
    const a = new Date('2026-06-21T05:59:00.000Z');
    const b = new Date('2026-06-21T06:00:00.000Z');
    expect(formatNowJst(a, false)).toBe('14:59');
    expect(formatNowJst(b, false)).toBe('15:00');
  });

  it('秒桁は表示に含めず切り捨てる(秒なし要件)', () => {
    const now = new Date('2026-06-21T05:05:30.000Z');
    expect(formatNowJst(now, true)).toBe('2026/06/21 14:05');
  });
});

describe('formatScheduledStartJst', () => {
  it('未設定(undefined)は空文字を返してレイアウトを崩さない', () => {
    expect(formatScheduledStartJst(undefined, false)).toBe('');
    expect(formatScheduledStartJst(undefined, true)).toBe('');
  });

  it('不正な ISO は空文字を返す(防御)', () => {
    expect(formatScheduledStartJst('not-a-date', false)).toBe('');
  });

  it('日付トグル false のときは JST の HH:mm のみを返す', () => {
    expect(formatScheduledStartJst('2026-06-21T06:30:00.000Z', false)).toBe(
      '15:30',
    );
  });

  it('日付トグル true のときは JST の yyyy/mm/dd HH:mm を返す', () => {
    expect(formatScheduledStartJst('2026-06-21T06:30:00.000Z', true)).toBe(
      '2026/06/21 15:30',
    );
  });
});

describe('時刻表示の JST 固定描画(実行環境 TZ 非依存)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('現在時刻を JST 壁時計で表示する(UTC 04:00 → JST 13:00)', () => {
    const instant = new Date('2026-07-02T04:00:00.000Z');
    expect(formatNowJst(instant, false)).toBe('13:00');
    expect(formatNowJst(instant, true)).toBe('2026/07/02 13:00');
  });

  it('現在時刻の表示は配信/閲覧環境の TZ に依存しない(UTC / Asia/Tokyo で同一)', () => {
    const instant = new Date('2026-07-02T04:00:00.000Z');
    vi.stubEnv('TZ', 'UTC');
    const underUtc = formatNowJst(instant, true);
    vi.stubEnv('TZ', 'Asia/Tokyo');
    const underJst = formatNowJst(instant, true);
    expect(underUtc).toBe('2026/07/02 13:00');
    expect(underJst).toBe('2026/07/02 13:00');
    expect(underUtc).toBe(underJst);
  });

  it('開始予定時刻(UTC ISO)を JST 壁時計で表示する(UTC 04:00 → JST 13:00)', () => {
    expect(formatScheduledStartJst('2026-07-02T04:00:00.000Z', false)).toBe(
      '13:00',
    );
    expect(formatScheduledStartJst('2026-07-02T04:00:00.000Z', true)).toBe(
      '2026/07/02 13:00',
    );
  });

  it('開始予定時刻の表示は TZ に依存しない(UTC / Asia/Tokyo で同一)', () => {
    const iso = '2026-07-02T04:00:00.000Z';
    vi.stubEnv('TZ', 'UTC');
    const underUtc = formatScheduledStartJst(iso, false);
    vi.stubEnv('TZ', 'Asia/Tokyo');
    const underJst = formatScheduledStartJst(iso, false);
    expect(underUtc).toBe('13:00');
    expect(underJst).toBe('13:00');
    expect(underUtc).toBe(underJst);
  });

  it('日跨ぎ(UTC 15:30 → 翌日 JST 00:30)を現在時刻・開始予定時刻とも繰り上げる', () => {
    const iso = '2026-07-02T15:30:00.000Z';
    expect(formatNowJst(new Date(iso), true)).toBe('2026/07/03 00:30');
    expect(formatScheduledStartJst(iso, true)).toBe('2026/07/03 00:30');
  });
});

