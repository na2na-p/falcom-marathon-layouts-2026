import type { ReactElement } from 'react';

import type { TimerFormReset } from '@/bundle/dashboard/hooks/use-timer-command-execution';
import { palette, spacing, typography } from '@/bundle/dashboard/lib/theme';
import { RunnerRow } from '@/bundle/dashboard/sections/timer-control/RunnerRow';
import type { RunnerRowView } from '@/bundle/dashboard/sections/timer-control/build-runner-views';

export const RunnerList = ({
  runners,
  formResets,
  onPlay,
  onPause,
  onFinish,
  onForfeit,
  onEditAdjust,
  onEditRevert,
  rowInFlight,
  noTarget,
}: {
  readonly runners: readonly RunnerRowView[];
  readonly formResets: Readonly<Record<string, TimerFormReset>>;
  readonly onPlay: (
    performerId: string,
    status: RunnerRowView['status'],
  ) => void;
  readonly onPause: (performerId: string) => void;
  readonly onFinish: (performerId: string) => void;
  readonly onForfeit: (performerId: string, reason: string) => void;
  readonly onEditAdjust: (
    performerId: string,
    finishTimeSeconds: number,
    adjustInput: string,
  ) => void;
  readonly onEditRevert: (performerId: string) => void;
  readonly rowInFlight: boolean;
  readonly noTarget: boolean;
}): ReactElement => {
  if (runners.length === 0) {
    return (
      <p
        data-testid="timer-runners-empty"
        style={{
          margin: 0,
          ...typography.caption,
          color: palette.textMuted,
        }}
      >
        走者の候補がカタログに見つかりません (対象のゲームを確認 / マスタを取り込みなおす)
      </p>
    );
  }
  return (
    <ul
      data-testid="timer-runners"
      style={{
        listStyle: 'none',
        margin: 0,
        padding: 0,
        display: 'flex',
        flexDirection: 'column',
        gap: spacing.xs,
      }}
    >
      {runners.map((runner) => (
        <RunnerRow
          key={runner.id}
          runner={runner}
          formReset={formResets[runner.id]}
          onPlay={onPlay}
          onPause={onPause}
          onFinish={onFinish}
          onForfeit={onForfeit}
          onEditAdjust={onEditAdjust}
          onEditRevert={onEditRevert}
          rowInFlight={rowInFlight}
          noTarget={noTarget}
        />
      ))}
    </ul>
  );
};
