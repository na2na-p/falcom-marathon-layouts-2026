import { describe, expect, it } from 'vitest';

import { createNodecgSendMessage } from '@/bundle/dashboard/lib/nodecg-send-message';

describe('createNodecgSendMessage', () => {
  it('Result 構造の ack をそのまま resolve する(成功)', async () => {
    const send = createNodecgSendMessage((_name, _payload, cb) => {
      cb(null, { success: true, data: { applied: true } });
    });
    const result = await send<{ applied: boolean }>('infobar:set', { items: [] });
    expect(result).toEqual({ success: true, data: { applied: true } });
  });

  it('Result 構造の ack をそのまま resolve する(失敗)', async () => {
    const send = createNodecgSendMessage((_name, _payload, cb) => {
      cb(null, {
        success: false,
        error: { code: 'VALIDATION', message: 'bad' },
      });
    });
    const result = await send('infobar:set', { items: [] });
    expect(result).toEqual({
      success: false,
      error: { code: 'VALIDATION', message: 'bad' },
    });
  });

  it('伝送 err 第一引数が渡された場合は INTERNAL に倒す', async () => {
    const send = createNodecgSendMessage((_name, _payload, cb) => {
      cb(new Error('transport down'), undefined);
    });
    const result = await send('master:import', { mode: 'diff' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('INTERNAL');
      expect(result.error.message).toContain('master:import');
    }
  });

  it('ack が Result 構造でない場合は INTERNAL に倒す', async () => {
    const send = createNodecgSendMessage((_name, _payload, cb) => {
      cb(null, { not: 'a result' });
    });
    const result = await send('master:import', { mode: 'diff' });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.code).toBe('INTERNAL');
      expect(result.error.message).toContain('Result 型ではありません');
    }
  });

  it('invoker に正しい name と payload が渡る', async () => {
    const initialPayload: unknown = undefined;
    const captured = { name: '', payload: initialPayload };
    const send = createNodecgSendMessage((name, payload, cb) => {
      // eslint-disable-next-line functional/immutable-data -- テストスタブの内部状態
      captured.name = name;
      // eslint-disable-next-line functional/immutable-data -- テストスタブの内部状態
      captured.payload = payload;
      cb(null, { success: true, data: { applied: true } });
    });
    await send('master:startAll', { gameId: 'g-1' });
    expect(captured.name).toBe('master:startAll');
    expect(captured.payload).toEqual({ gameId: 'g-1' });
  });
});
