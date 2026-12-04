import type { ReactElement } from 'react';

import type { ImportResult, MasterImportPayload } from '@/application/master-catalog-import-contract';
import { masterImportMessage } from '@/application/master-catalog-import-contract';
import type { MessageTransport } from '@/application/message-operation';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { ConfirmButton } from '@/bundle/dashboard/components/ConfirmButton';
import { Section } from '@/bundle/dashboard/components/Section';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import {
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';
import { importModeLabel } from '@/bundle/dashboard/sections/master-import-mode-label';

// 取込パネル (master:import)。
// 関心: 「変更分だけ追加 (diff) / 全部入れ替え (replace) → ack の ImportResult 表示」に限定する。
// replace は全部入れ替えのため必ず確認ダイアログを挟む(誤操作防止)。
type MasterImportSectionProps = {
  readonly sendMessage: MessageTransport;
};

export const MasterImportSection = ({
  sendMessage,
}: MasterImportSectionProps): ReactElement => {
  const { state, send, inFlight } = useMessageOperation(
    sendMessage,
    masterImportMessage,
  );

  const trigger = (mode: MasterImportPayload['mode']): void => {
    void send({ mode } satisfies MasterImportPayload);
  };

  return (
    <Section
      testId="section-master-import"
      title="マスタ取込"
      subtitle="Google Sheets のマスタタブから配信用カタログを読み込む"
    >
      <div style={{ display: 'flex', gap: spacing.sm, flexWrap: 'wrap' }}>
        <Button
          tone="default"
          testId="master-import-diff"
          onClick={() => { trigger('diff'); }}
          loading={inFlight}
        >
          変更分だけ追加する
        </Button>
        <ConfirmButton
          testId="master-import-replace"
          tone="danger"
          confirmMessage="マスタを全部入れ替えます。本番中は非常時のみ実行してください。続けますか?"
          onConfirm={() => { trigger('replace'); }}
          loading={inFlight}
        >
          全部入れ替える
        </ConfirmButton>
      </div>
      <AckBanner
        state={state}
        renderSuccess={(data) => describeImportResult(data)}
      />
      <ImportWarnings state={state} />
    </Section>
  );
};

// schedule / バックアップ件数を併記し、master tab「種別」列の振り分けが期待通りか
// 取込直後に確認できるようにする(importedCount = scheduleCount + backupCount)。
// breakdown は「追加/上書き/スキップ」の内訳を一行で示し、diff/replace 双方で同じ表現に揃える
// (オペレーターが取込種別を意識せず確認できるようにする)。
const describeImportResult = (data: ImportResult): string =>
  `取込方法: ${importModeLabel(data.mode)} / 取込: ${data.importedCount} 件（配信予定 ${data.scheduleCount} 件、予備ゲーム ${data.backupCount} 件）/ 追加 ${data.breakdown.added} 件 / 更新 ${data.breakdown.updated} 件 / 見送り ${data.breakdown.skipped} 件 / 予定から除外 ${data.removedTitles.length} 件 / 注意 ${data.warnings.length} 件${data.removedTitles.length > 0 ? ` / シートに無いため予定から外しました: ${data.removedTitles.join('、')}` : ''}`;

// 警告の表示文を構造化オブジェクトから合成する。原因行を即特定できるよう rowNumber を先頭に出す。
// ack 境界では構造化(SkippedRow)で受け渡し、整形は表示側に閉じる。
const formatWarning = (w: ImportResult['warnings'][number]): string =>
  `行 ${w.rowNumber}: ${w.title} (理由: ${w.reason})`;

// 警告の本文を別ブロックで列挙する (AckBanner は 1 行で要約・警告は折り返してフル表示)。
const ImportWarnings = ({
  state,
}: {
  readonly state: ReturnType<typeof useMessageOperation<MasterImportPayload, ImportResult>>['state'];
}): ReactElement | null => {
  if (state.kind !== 'settled' || !state.result.success) return null;
  const warnings = state.result.data.warnings;
  if (warnings.length === 0) return null;
  return (
    <ul
      data-testid="master-import-warnings"
      style={{
        margin: 0,
        padding: `${spacing.sm} ${spacing.md}`,
        paddingLeft: spacing.xl,
        background: palette.bg3,
        borderRadius: radius.inner,
        border: `1px solid ${palette.border}`,
        ...typography.caption,
        color: palette.badge.warningFg,
        fontFamily: typography.fontFamily,
      }}
    >
      {warnings.map((w) => (
        <li key={w.rowNumber}>{formatWarning(w)}</li>
      ))}
    </ul>
  );
};
