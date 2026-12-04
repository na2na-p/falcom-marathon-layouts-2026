import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  cleanup();
});

import { MasterImportSection } from '@/bundle/dashboard/sections/master-import';
import { appError } from '@/domain/shared/app-error';
import { err, ok } from '@/domain/shared/result';

describe('MasterImportSection', () => {
  it('差分取込ボタンで master:import mode=diff の Message を発火する', async () => {
    const send = vi.fn().mockResolvedValue(
      ok({
        mode: 'diff',
        removedTitles: [],
        importedCount: 2,
        breakdown: { added: 1, updated: 1, skipped: 0 },
        scheduleCount: 2,
        backupCount: 0,
        warnings: [],
      }),
    );
    render(<MasterImportSection sendMessage={send} />);
    fireEvent.click(screen.getByTestId('master-import-diff'));
    await waitFor(() => {
      expect(send).toHaveBeenCalledWith('master:import', { mode: 'diff' });
    });
    expect(
      (await screen.findByTestId('ack-banner-success')).textContent,
    ).toContain('取込方法: 変更分追加');
  });

  it('成功 ack の breakdown を「N 件追加 / M 件上書き / K 件スキップ」として表示する', async () => {
    // 受入条件: dashboard 上で breakdown が一目で確認できる表現に揃える(diff/replace 共通)。
    const send = vi.fn().mockResolvedValue(
      ok({
        mode: 'diff',
        removedTitles: [],
        importedCount: 6,
        breakdown: { added: 3, updated: 2, skipped: 1 },
        scheduleCount: 4,
        backupCount: 2,
        warnings: [],
      }),
    );
    render(<MasterImportSection sendMessage={send} />);
    fireEvent.click(screen.getByTestId('master-import-diff'));
    const banner = await screen.findByTestId('ack-banner-success');
    expect(banner.textContent).toContain('追加 3 件');
    expect(banner.textContent).toContain('更新 2 件');
    expect(banner.textContent).toContain('見送り 1 件');
  });

  it('シートから消えた予定の件数とタイトルを表示する', async () => {
    const send = vi.fn().mockResolvedValue(ok({
      mode: 'diff',
      importedCount: 1,
      removedTitles: ['月の遺跡', '海の冒険'],
      breakdown: { added: 1, updated: 0, skipped: 0 },
      scheduleCount: 1,
      backupCount: 0,
      warnings: [],
    }));
    render(<MasterImportSection sendMessage={send} />);
    fireEvent.click(screen.getByTestId('master-import-diff'));
    const banner = await screen.findByTestId('ack-banner-success');
    expect(banner.textContent).toContain('予定から除外 2 件');
    expect(banner.textContent).toContain('シートに無いため予定から外しました: 月の遺跡、海の冒険');
  });

  it('全置換は confirm=true のときだけ発火する(危険操作の防御)', () => {
    const send = vi.fn().mockResolvedValue(
      ok({
        mode: 'replace',
        removedTitles: [],
        importedCount: 0,
        breakdown: { added: 0, updated: 0, skipped: 0 },
        scheduleCount: 0,
        backupCount: 0,
        warnings: [],
      }),
    );
    const { rerender } = render(
      <MasterImportSection sendMessage={send} />,
    );
    const confirmTrue = (): boolean => true;
    // 全置換ボタンに confirm=true を渡せないため、jsdom の window.confirm を上書きせず
    // ConfirmButton 自体は default confirm 経由で動く。ここでは window.confirm を spy する。
    const spy = vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    fireEvent.click(screen.getByTestId('master-import-replace'));
    expect(send).not.toHaveBeenCalled();
    spy.mockReturnValueOnce(true);
    rerender(<MasterImportSection sendMessage={send} />);
    fireEvent.click(screen.getByTestId('master-import-replace'));
    expect(send).toHaveBeenCalledWith('master:import', { mode: 'replace' });
    expect(confirmTrue()).toBe(true);
    spy.mockRestore();
  });

  it('警告がある成功 ack では SkippedRow を整形して表示する (行 N / タイトル / 理由)', async () => {
    // ack 境界は構造化 (rowNumber/title/reason) のまま受け、表示層で人間可読に整形する。
    const send = vi.fn().mockResolvedValue(
      ok({
        mode: 'diff',
        removedTitles: [],
        importedCount: 1,
        breakdown: { added: 1, updated: 0, skipped: 0 },
        scheduleCount: 1,
        backupCount: 0,
        warnings: [
          { rowNumber: 14, title: 'Broken Game', reason: 'EST が空' },
        ],
      }),
    );
    render(<MasterImportSection sendMessage={send} />);
    fireEvent.click(screen.getByTestId('master-import-diff'));
    const warnings = await screen.findByTestId('master-import-warnings');
    expect(warnings.textContent).toContain('行 14');
    expect(warnings.textContent).toContain('Broken Game');
    expect(warnings.textContent).toContain('EST が空');
  });

  it('ack が失敗の場合はオペレーター向けの user message を表示し、内部 code/message は画面に出さない', async () => {
    const send = vi
      .fn()
      .mockResolvedValue(err(appError('EXTERNAL', 'マスタtab に接続できません')));
    render(<MasterImportSection sendMessage={send} />);
    fireEvent.click(screen.getByTestId('master-import-diff'));
    const banner = await screen.findByTestId('ack-banner-error');
    // 配信オペレーター向け文言 (「何が起きた + 次に何すれば」) のみが画面に出る。
    expect(banner.textContent).toContain('外部サービス');
    expect(banner.textContent).toContain('管理者に連絡');
    // 内部 code 表記 / 内部 message は画面に出ない (log のみ)。
    expect(banner.textContent).not.toContain('[EXTERNAL]');
    expect(banner.textContent).not.toContain('マスタtab に接続できません');
  });
});
