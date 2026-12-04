import type { ReactElement } from 'react';
import { useState } from 'react';

import { Badge } from '@/bundle/dashboard/components/Badge';
import { Button } from '@/bundle/dashboard/components/Button';
import { ConfirmButton } from '@/bundle/dashboard/components/ConfirmButton';
import { Input } from '@/bundle/dashboard/components/Input';
import type { TimerFormReset } from '@/bundle/dashboard/hooks/use-timer-command-execution';
import {
  formatElapsedInput,
  parseElapsedInput,
} from '@/bundle/dashboard/lib/elapsed-input';
import { formatElapsed } from '@/bundle/dashboard/lib/operator-time-display';
import { runnerConfirmationTone } from '@/bundle/dashboard/lib/runner-result-confirmation-presentation';
import { runnerTimingStatusLabel } from '@/bundle/dashboard/lib/runner-status-presentation';
import {
  palette,
  radius,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';
import type { RunnerRowView } from '@/bundle/dashboard/sections/timer-control/build-runner-views';
import { runnerRowControls } from '@/bundle/dashboard/sections/timer-control/runner-row-controls';

type RunnerFormScope = 'finished' | 'active' | 'other';

type RunnerFormState = {
  readonly resetKey: string;
  readonly editing: boolean;
  readonly adjustInput: string;
  readonly forfeitOpen: boolean;
  readonly reason: string;
  readonly adjustError: string;
};

const formScope = (status: RunnerRowView['status']): RunnerFormScope => {
  if (status === 'finished') return 'finished';
  if (status === 'running' || status === 'paused') return 'active';
  return 'other';
};

const initialFormState = (
  resetKey: string,
  finishTimeSeconds: number | undefined,
): RunnerFormState => ({
  resetKey,
  editing: false,
  adjustInput:
    finishTimeSeconds === undefined
      ? ''
      : formatElapsedInput(finishTimeSeconds),
  forfeitOpen: false,
  reason: '',
  adjustError: '',
});

export const RunnerRow = ({
  runner,
  onPlay,
  onPause,
  onFinish,
  onForfeit,
  onEditAdjust,
  onEditRevert,
  rowInFlight,
  noTarget,
  formReset,
}: {
  readonly runner: RunnerRowView;
  readonly formReset: TimerFormReset | undefined;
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
  const flags = runnerRowControls(runner);
  const scopeKey = formScope(runner.status);
  const resetKey = `${scopeKey}:${formReset?.epoch ?? 0}`;
  const [formState, setFormState] = useState<RunnerFormState>(() =>
    initialFormState(resetKey, runner.finishTimeSeconds),
  );
  if (formState.resetKey !== resetKey) {
    const keepNewerInput = formState.resetKey.startsWith(`${scopeKey}:`)
      && formReset?.adjustInput !== undefined
      && formState.adjustInput !== formReset.adjustInput;
    setFormState(keepNewerInput
      ? { ...formState, resetKey }
      : initialFormState(resetKey, runner.finishTimeSeconds));
  }
  const statusLabel = runner.present
    ? runnerTimingStatusLabel(runner.status)
    : '未エントリー';
  const playLabel = runner.status === 'paused' ? '計測再開' : '計測開始';

  const closeEdit = (): void => {
    setFormState((current) => ({
      ...current,
      editing: false,
      adjustError: '',
    }));
  };

  const openEdit = (): void => {
    setFormState((current) => ({
      ...current,
      editing: true,
      adjustInput:
        runner.finishTimeSeconds === undefined
          ? ''
          : formatElapsedInput(runner.finishTimeSeconds),
      adjustError: '',
    }));
  };

  const handleForfeit = (): void => {
    onForfeit(runner.id, formState.reason.trim());
  };

  const handleApplyAdjust = (): void => {
    const seconds = parseElapsedInput(formState.adjustInput);
    if (seconds === undefined) {
      setFormState((current) => ({
        ...current,
        adjustError: '時刻は h:mm:ss 形式で入力してください（分と秒は00〜59）',
      }));
      return;
    }
    setFormState((current) => ({ ...current, adjustError: '' }));
    onEditAdjust(runner.id, seconds, formState.adjustInput);
  };

  const handleRevert = (): void => {
    onEditRevert(runner.id);
  };

  return (
    <li
      data-testid={`timer-runner-${runner.id}`}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: spacing.xs,
        background: palette.bg2,
        border: `1px solid ${palette.border}`,
        borderRadius: radius.inner,
        padding: `${spacing.sm} ${spacing.md}`,
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: spacing.md,
          flexWrap: 'wrap',
        }}
      >
        <span
          style={{
            flex: 1,
            ...typography.body,
            fontFamily: typography.fontFamily,
            color: palette.textPrimary,
          }}
        >
          {runner.displayName}
        </span>
        <span
          data-testid={`timer-runner-elapsed-${runner.id}`}
          style={{
            fontFamily: typography.fontFamilyMono,
            ...typography.caption,
            color: palette.textSecondary,
            minWidth: '64px',
            textAlign: 'right',
          }}
        >
          {runner.confirmed ? formatElapsed(runner.finishTimeSeconds) : ''}
        </span>
        <Badge
          tone={runnerConfirmationTone({
            confirmed: runner.confirmed,
            present: runner.present,
          })}
        >
          {statusLabel}
        </Badge>
        <div
          style={{
            display: 'flex',
            gap: spacing.xs,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <Button
            tone="secondary"
            size="lg"
            testId={`timer-runner-play-${runner.id}`}
            onClick={() => {
              onPlay(runner.id, runner.status);
            }}
            disabled={noTarget || !flags.canPlay}
            loading={rowInFlight}
            aria-label={`${runner.displayName} の${playLabel}`}
            title={`${runner.displayName} の${playLabel}`}
          >
            {playLabel}
          </Button>
          <Button
            tone="secondary"
            size="lg"
            testId={`timer-runner-pause-${runner.id}`}
            onClick={() => {
              onPause(runner.id);
            }}
            disabled={noTarget || !flags.canPause}
            loading={rowInFlight}
            aria-label={`${runner.displayName} の一時停止`}
            title={`${runner.displayName} の一時停止`}
          >
            一時停止
          </Button>
          <Button
            tone="success"
            size="lg"
            testId={`timer-runner-finish-${runner.id}`}
            onClick={() => {
              onFinish(runner.id);
            }}
            disabled={noTarget || !flags.canFinish}
            loading={rowInFlight}
            aria-label={`${runner.displayName} の完走を確定`}
            title={`${runner.displayName} の完走を確定`}
          >
            完走を確定
          </Button>
          <Button
            tone="danger"
            size="lg"
            testId={`timer-runner-forfeit-${runner.id}`}
            onClick={() => {
              setFormState((current) => ({
                ...current,
                forfeitOpen: true,
              }));
            }}
            disabled={noTarget || !flags.canForfeit}
            loading={rowInFlight}
            aria-label={`${runner.displayName} のリタイア`}
            title={`${runner.displayName} のリタイア`}
          >
            リタイア
          </Button>
          <Button
            tone="ghost"
            size="lg"
            testId={`timer-runner-edit-${runner.id}`}
            onClick={() => {
              if (formState.editing) {
                closeEdit();
                return;
              }
              openEdit();
            }}
            disabled={noTarget || !flags.canAdjustFinishTime}
            aria-label={`${runner.displayName} のタイムを修正`}
            title={`${runner.displayName} のタイムを修正`}
            aria-expanded={formState.editing}
          >
            タイムを修正
          </Button>
        </div>
      </div>
      {flags.canRevertConfirmation && (
        <ConfirmButton
          tone="danger"
          size="sm"
          testId={`timer-runner-revert-${runner.id}`}
          confirmMessage={`${runner.displayName} の確定を取り消して計測を再開します。続けますか?`}
          onConfirm={() => {
            handleRevert();
          }}
          disabled={noTarget || rowInFlight}
          loading={rowInFlight}
          ariaLabel={`${runner.displayName} の確定を取り消して計測を再開`}
          title={`${runner.displayName} の確定を取り消して計測を再開`}
        >
          確定を取り消して計測を再開
        </ConfirmButton>
      )}
      {formState.forfeitOpen && flags.canForfeit && (
        <form
          data-testid={`timer-runner-forfeit-form-${runner.id}`}
          onSubmit={(event) => {
            event.preventDefault();
            handleForfeit();
          }}
          style={{
            display: 'flex',
            gap: spacing.sm,
            flexWrap: 'wrap',
            alignItems: 'center',
          }}
        >
          <label htmlFor={`timer-runner-reason-${runner.id}`}>
            リタイア理由（任意）
          </label>
          <Input
            id={`timer-runner-reason-${runner.id}`}
            testId={`timer-runner-reason-${runner.id}`}
            value={formState.reason}
            onChange={(event) => {
              setFormState((current) => ({
                ...current,
                reason: event.target.value,
              }));
            }}
            placeholder="空欄でも確定できます"
          />
          <Button tone="danger" size="sm" type="submit" loading={rowInFlight}>
            リタイアを確定
          </Button>
          <Button
            tone="ghost"
            size="sm"
            type="button"
            onClick={() => {
              setFormState((current) => ({
                ...current,
                forfeitOpen: false,
              }));
            }}
          >
            キャンセル
          </Button>
        </form>
      )}
      {formState.editing && flags.canAdjustFinishTime && (
        <div
          data-testid={`timer-runner-edit-panel-${runner.id}`}
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: spacing.xs,
            background: palette.bg1,
            border: `1px solid ${palette.border}`,
            borderRadius: radius.inner,
            padding: spacing.sm,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: spacing.sm,
              flexWrap: 'wrap',
              minWidth: 0,
              width: '100%',
            }}
          >
            <label htmlFor={`timer-runner-edit-input-${runner.id}`}>
              完走タイム (h:mm:ss)
            </label>
            <Input
              id={`timer-runner-edit-input-${runner.id}`}
              type="text"
              inputMode="numeric"
              testId={`timer-runner-edit-input-${runner.id}`}
              value={formState.adjustInput}
              onChange={(event) => {
                setFormState((current) => ({
                  ...current,
                  adjustInput: event.target.value,
                  adjustError: '',
                }));
              }}
              placeholder="0:00:00"
              style={{
                boxSizing: 'border-box',
                flex: '1 1 12rem',
                minWidth: 0,
                width: '100%',
                maxWidth: '100%',
              }}
            />
            <Button
              tone="primary"
              size="sm"
              type="button"
              testId={`timer-runner-edit-apply-${runner.id}`}
              onClick={() => {
                handleApplyAdjust();
              }}
              disabled={noTarget || formState.adjustInput.trim() === ''}
              loading={rowInFlight}
            >
              タイムを保存
            </Button>
            {formState.adjustError !== '' && (
              <span role="alert" style={{ color: palette.accentDestructive }}>
                {formState.adjustError}
              </span>
            )}
          </div>
          <Button
            tone="ghost"
            size="sm"
            type="button"
            testId={`timer-runner-edit-close-${runner.id}`}
            onClick={closeEdit}
          >
            閉じる
          </Button>
        </div>
      )}
    </li>
  );
};
