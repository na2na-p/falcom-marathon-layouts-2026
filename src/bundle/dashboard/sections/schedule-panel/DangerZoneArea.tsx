import type { ReactElement } from 'react';

import { ConfirmButton } from '@/bundle/dashboard/components/ConfirmButton';
import { SubArea } from '@/bundle/dashboard/components/Section';
import { spacing } from '@/bundle/dashboard/lib/theme';

// ── 危険操作ゾーン (戻す系・確認 dialog 必須) ──────────────────────────

export const DangerZoneArea = ({
  onGoFirst,
  hasRestartableEntries,
  goFirstInFlight,
  disabled,
}: {
  readonly onGoFirst: () => void;
  readonly hasRestartableEntries: boolean;
  readonly goFirstInFlight: boolean;
  readonly disabled: boolean;
}): ReactElement => (
  <SubArea title="その他の操作 (取り扱い注意)">
    <div style={{ display: 'flex', gap: spacing.sm, flexWrap: 'wrap' }}>
      <ConfirmButton
        testId="quick-go-first"
        tone="danger"
        confirmMessage="最初のゲームに戻します。完了したゲームの記録タイムはすべて破棄され、スキップしたゲームはスキップのままです。続けますか?"
        onConfirm={onGoFirst}
        disabled={!hasRestartableEntries || disabled}
        loading={goFirstInFlight}
      >
        最初のゲームに戻す
      </ConfirmButton>
      {!hasRestartableEntries && <span role="status">再開できるゲームがありません</span>}
    </div>
  </SubArea>
);
