import type { ErrorEvent } from '@sentry/react';
import { describe, expect, it, vi } from 'vitest';

import { createSentryEventFilter } from '@/infrastructure/error-reporting/sentry-event-filter';

const eventWith = (message: string): ErrorEvent => ({
  type: undefined, message, tags: { source: '制限の検証' }, exception: { values: [{ type: 'Error' }] },
});

describe('送信前フィルターの資源制限', () => {
  it('抑制された同じキーのイベントは内容に触れない', () => {
    const filter = createSentryEventFilter();
    expect(filter(eventWith('初回'))).not.toBeNull();
    const repeat = {
      type: undefined, tags: { source: '制限の検証' }, exception: { values: [{ type: 'Error' }] },
      get message(): string { throw new Error('抑制後にスクラブを始めました'); },
    };
    expect(filter(repeat)).toBeNull();
  });

  it('キーは生の source と例外型をそれぞれ 100 文字に制限して作る', () => {
    const filter = createSentryEventFilter();
    const base = 's'.repeat(100);
    const type = 'e'.repeat(100);
    expect(filter({
      type: undefined, tags: { source: `${base}1` }, exception: { values: [{ type: `${type}1` }] },
    })).not.toBeNull();
    expect(filter({
      type: undefined, tags: { source: `${base}2` }, exception: { values: [{ type: `${type}2` }] },
    })).toBeNull();
    const other = createSentryEventFilter();
    expect(other({ type: undefined, tags: { source: 'code=first' } })).not.toBeNull();
    expect(other({ type: undefined, tags: { source: 'code=second' } })).not.toBeNull();
  });

  it('深さ 8 と各 200 要素とイベント全体 65536 文字を超える値を送らない', () => {
    const nested = Array.from({ length: 9 }).reduce<Readonly<Record<string, unknown>>>(
      (value) => ({ nested: value }), { leaf: '深すぎる値' },
    );
    const circular = { get self(): unknown { return circular; } };
    const filter = createSentryEventFilter();
    const safe = filter({ ...eventWith('上限'), contexts: { diagnostic: {
      nested, circular, ['k'.repeat(101)]: '長すぎるキーの値',
      atDepth: Array.from({ length: 4 }).reduce<Readonly<Record<string, unknown>>>(
        (value) => ({ nested: value }), { leaf: '深さ 8 の公開情報' },
      ),
      object: {
        ...Object.fromEntries(Array.from({ length: 200 }, (_, index) => [`item${index}`, index])),
        get item200(): never { throw new Error('201 番目の値へアクセスしました'); },
      },
      array: Array.from({ length: 201 }, (_, index) => index),
      budget: Array.from({ length: 20 }, () => 'a'.repeat(4096)),
    } } });
    const text = JSON.stringify(safe);
    expect(text).not.toContain('深すぎる値');
    expect(text).toContain('深さ 8 の公開情報');
    expect(text).toContain('"item199":199');
    expect(text).toContain('198,199]');
    expect(text).not.toContain('長すぎるキーの値');
    expect(text).not.toContain('item200');
    expect(text).not.toContain(',200');
    expect(text).toContain('[REDACTED:oversized]');
    expect(text.split('a'.repeat(4096))).toHaveLength(16);
  });

  it('トップレベルの未知の 10000 プロパティは getter を読まない', () => {
    const read = vi.fn((): never => { throw new Error('未知のイベントプロパティを読みました'); });
    const event = Object.defineProperties(eventWith('公開診断'), Object.fromEntries(
      Array.from({ length: 10000 }, (_, index) => [`unknown${index}`, { enumerable: true, get: read }]),
    ));
    expect(createSentryEventFilter()(event)?.message).toBe('公開診断');
    expect(read).not.toHaveBeenCalled();
  });

  it('10000 キーの入れ子でも先頭 200 件だけを列挙して読む', () => {
    const read = vi.fn((index: number) => {
      if (index >= 200) throw new Error('上限を超えた値を読みました');
      return index;
    });
    const descriptor = vi.fn((target: Readonly<object>, key: string | symbol) => {
      if (typeof key === 'string' && Number(key.slice(4)) >= 200) {
        throw new Error('上限を超えて列挙しました');
      }
      return Reflect.getOwnPropertyDescriptor(target, key);
    });
    const nested = new Proxy(Object.defineProperties({}, Object.fromEntries(
      Array.from({ length: 10000 }, (_, index) => [
        `item${index}`, { enumerable: true, get: (): number => read(index) },
      ]),
    )), { getOwnPropertyDescriptor: descriptor });
    const safe = createSentryEventFilter()({ ...eventWith('上限'), contexts: { diagnostic: nested } });
    expect(JSON.stringify(safe)).toContain('"item199":199');
    expect(read).toHaveBeenCalledTimes(200);
    expect(new Set(descriptor.mock.calls.map(([, key]) => key)).size).toBe(200);
  });

  it('10000 要素の配列でも先頭 200 件だけを読む', () => {
    const read = vi.fn((index: number) => {
      if (index >= 200) throw new Error('上限を超えた配列要素を読みました');
      return index;
    });
    const array = Object.defineProperties(Array.from({ length: 10000 }), Object.fromEntries(
      Array.from({ length: 10000 }, (_, index) => [index, { get: (): number => read(index) }]),
    ));
    const safe = createSentryEventFilter()({ ...eventWith('上限'), contexts: { diagnostic: { array } } });
    expect(JSON.stringify(safe)).toContain('198,199]');
    expect(read).toHaveBeenCalledTimes(200);
  });

  it('送信抑制のキー作成でも例外配列の 200 件より後を読まない', () => {
    const read = vi.fn((): never => { throw new Error('上限を超えた例外を読みました'); });
    const values = Object.defineProperty(
      Array.from({ length: 200 }, () => ({ type: 'Error' })), 9999, { get: read },
    );
    expect(createSentryEventFilter()({ type: undefined, exception: { values } })).not.toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('オブジェクトの toString を呼ばず、構造化された秘密値を除去する', () => {
    const secret = { toString: (): never => { throw new Error('文字列化しました'); } };
    const safe = createSentryEventFilter()({ type: undefined, contexts: { diagnostic: { token: secret } } });
    expect(JSON.stringify(safe)).toContain('"token":"[REDACTED]"');
  });

  it.each([
    ['スラッシュ 1 MB', '/'.repeat(1024 * 1024)],
    ['英字 1 MB', 'a'.repeat(1024 * 1024)],
    ['未終端 PEM 1 万回', ['-----BEGIN', 'PRIVATE KEY-----'].join(' ').repeat(10000)],
  ])('ベンチマークではなく停止防止の粗いガード: %s を 200 ms 未満で処理する', (_name, text) => {
    const filter = createSentryEventFilter();
    const start = performance.now();
    expect(filter(eventWith(text))?.message).toBe('[REDACTED:oversized]');
    expect(performance.now() - start).toBeLessThan(200);
  });
});
