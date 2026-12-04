import type { ReactElement } from 'react';

import { Button } from '@/bundle/dashboard/components/Button';
import { ConfirmButton } from '@/bundle/dashboard/components/ConfirmButton';
import type { MasterShortcutFlags } from '@/bundle/dashboard/hooks/use-timer-controls';
import { formatElapsed } from '@/bundle/dashboard/lib/operator-time-display';
import {
  palette,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// ── メインタイマー行 (経過 derived 表示 + 全員 ▶/↺ master shortcut 2 ボタン) ────────────
// GameTitleHeader の Badge と重複するため、この行では status を表示しない。
// 並走 (走者 2 人以上) のときの利便のため master shortcut として「全員 start/resume」「全員リセット」
// の 2 button だけを残す。単走時 (走者 1 人) は本 row 自体を呼び出し側で非表示にする
// (TimerControlSection 側で SubArea ごと出さない・本 row は visibility の責務を持たない)。
//
// disabled binding は inFlight を最上位に置く: 「処理中はとにかく disabled・連打抑止」
// を一目で読めるよう Button の loading 副作用に隠さず prop で明示する
// (ack 受信後・derived 値の 1s tick 反映待ちの瞬間に button が enabled に戻る経路を絶つ)。
// label 差替えは Button 内部で loading=true→「処理中…」 に変わる契約に乗る。

export const MainTimerRow = ({
  elapsedSeconds,
  onResumeAll,
  onResetAll,
  startInFlight,
  resetInFlight,
  noTarget,
  flags,
}: {
  readonly elapsedSeconds: number | undefined;
  readonly onResumeAll: () => void;
  readonly onResetAll: () => void;
  readonly startInFlight: boolean;
  readonly resetInFlight: boolean;
  readonly noTarget: boolean;
  readonly flags: MasterShortcutFlags;
}): ReactElement => (
  <div
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: spacing.md,
      flexWrap: 'wrap',
      padding: `${spacing.sm} 0`,
    }}
  >
    <span
      data-testid="timer-main-elapsed"
      style={{
        fontFamily: typography.fontFamilyMono,
        fontSize: '40px',
        fontWeight: 600,
        color: palette.textPrimary,
        letterSpacing: '0.02em',
        lineHeight: 1,
        minWidth: '160px',
      }}
    >
      {formatElapsed(elapsedSeconds)}
    </span>
    <div style={{ display: 'flex', gap: spacing.xs, flexWrap: 'wrap' }}>
      <Button
        tone="secondary"
        size="lg"
        testId="timer-resume-all"
        onClick={onResumeAll}
        disabled={startInFlight || noTarget || !flags.canStartAll}
        loading={startInFlight}
        aria-label="全員の計測開始／再開"
        title="全員の計測開始／再開"
      >
        全員の計測開始／再開
      </Button>
      <ConfirmButton
        tone="danger"
        size="lg"
        testId="timer-reset-all"
        confirmMessage="全走者を未開始に戻し、メインタイマーも 0 秒に戻します。本当にリセットしますか?"
        onConfirm={onResetAll}
        disabled={resetInFlight || noTarget || !flags.canResetAll}
        loading={resetInFlight}
        ariaLabel="全員リセット"
        title="全員リセット"
      >
        全員リセット
      </ConfirmButton>
    </div>
  </div>
);
