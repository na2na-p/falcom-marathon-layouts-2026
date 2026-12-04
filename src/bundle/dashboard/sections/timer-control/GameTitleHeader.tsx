import type { ReactElement } from 'react';

import type { TimerDisplayDTO } from '@/application/run-observation-contract';
import { Badge } from '@/bundle/dashboard/components/Badge';
import { formatElapsed } from '@/bundle/dashboard/lib/operator-time-display';
import { runnerTimingStatusLabel, runnerTimingStatusTone } from '@/bundle/dashboard/lib/runner-status-presentation';
import {
  palette,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// ── ゲームタイトル + master timer 数字 + タイマー状態 Badge を 1 行にまとめる見出し ─────────
// master timer 数字は走者個別タイマーから derived された max 値(TimerDisplayDTO.elapsedSeconds・
// extension projector で per-runner timer の最大値として算出済み)をそのまま読むだけで、本 component は
// derive ロジックを持たない(関心の分離)。並走時の master shortcut 行(MainTimerRow)は単走時に出さない
// 設計のため、ダッシュボードでタイマー数字を確認できる場所として本見出しに常時表示する(走者数に
// 依らず常に visible・計測中は秒単位で更新)。形式は走者個別タイマー(formatElapsed)と揃え、視認性を担保する。
//
// noTarget=true (対象ゲーム未設定 = currentGameId 不在かつ override 空文字) のときは数字を出さない。
// timerDisplay Replicant は別 lifecycle (1s tick / current 切替) で更新されるため、current 切替
// 直後に「(対象ゲーム未設定)」併記のまま旧 elapsedSeconds が一瞬残る整合性違反を防ぐ。
// 既存契約 (elapsedSeconds=undefined → '--:--' placeholder) は維持し、noTarget は明示的に同
// placeholder を強制する経路として併存させる(数字を残さない = 数字を未配信扱いにする)。

export const GameTitleHeader = ({
  title,
  status,
  elapsedSeconds,
  noTarget,
}: {
  readonly title: string;
  readonly status: TimerDisplayDTO['status'] | undefined;
  readonly elapsedSeconds: number | undefined;
  readonly noTarget?: boolean;
}): ReactElement => {
  const effectiveElapsed = noTarget === true ? undefined : elapsedSeconds;
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: spacing.sm,
        flexWrap: 'wrap',
      }}
    >
      <h3
        data-testid="timer-game-title"
        style={{
          margin: 0,
          ...typography.sectionTitle,
          fontFamily: typography.fontFamily,
          color: palette.textPrimary,
        }}
      >
        {title}
      </h3>
      <span
        data-testid="timer-master-elapsed"
        style={{
          fontFamily: typography.fontFamilyMono,
          fontSize: '20px',
          fontWeight: 600,
          color: palette.textPrimary,
          letterSpacing: '0.02em',
          lineHeight: 1,
        }}
      >
        {formatElapsed(effectiveElapsed)}
      </span>
      <Badge tone={runnerTimingStatusTone(status)}>{runnerTimingStatusLabel(status)}</Badge>
    </div>
  );
};
