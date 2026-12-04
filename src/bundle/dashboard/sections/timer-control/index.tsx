import type { ReactElement } from 'react';

import type { MessageTransport } from '@/application/message-operation';
import type { ActiveRunDTO, CurrentGameIdDTO, TimerDisplayDTO } from '@/application/run-observation-contract';
import { Field } from '@/bundle/dashboard/components/Field';
import { Section, SubArea } from '@/bundle/dashboard/components/Section';
import {
  useTimerCommandExecution,
  type TimerOperationAcknowledgement,
} from '@/bundle/dashboard/hooks/use-timer-command-execution';
import { useMasterShortcutFlags } from '@/bundle/dashboard/hooks/use-timer-controls';
import { typography } from '@/bundle/dashboard/lib/theme';
import { GameTitleHeader } from '@/bundle/dashboard/sections/timer-control/GameTitleHeader';
import { MainTimerRow } from '@/bundle/dashboard/sections/timer-control/MainTimerRow';
import { RunnerList } from '@/bundle/dashboard/sections/timer-control/RunnerList';
import { buildRunnerViews } from '@/bundle/dashboard/sections/timer-control/build-runner-views';
import { resolveGameTitle } from '@/bundle/dashboard/sections/timer-control/resolve-game-title';
import type { GameCatalogDTO } from '@/domain/game/game-catalog';

type TimerControlSectionProps = {
  readonly sendMessage: MessageTransport;
  readonly currentGameId: CurrentGameIdDTO | undefined;
  readonly timerDisplay: TimerDisplayDTO | undefined;
  readonly gameCatalog: GameCatalogDTO | undefined;
  readonly activeRun: ActiveRunDTO | undefined;
};

const acknowledgementText = (acknowledgement: TimerOperationAcknowledgement): string => {
  const subject =
    acknowledgement.performerName === undefined
      ? acknowledgement.gameTitle
      : `${acknowledgement.gameTitle}・${acknowledgement.performerName}`;
  const action = `${subject} — ${acknowledgement.operation}`;
  if (acknowledgement.kind === 'pending') return `${action}: 処理中`;
  if (acknowledgement.kind === 'success') return `${action}: 完了`;
  return `${action}: 失敗（${acknowledgement.message}）`;
};

const TimerControlSectionContent = ({
  sendMessage,
  currentGameId,
  timerDisplay,
  gameCatalog,
  activeRun,
}: TimerControlSectionProps): ReactElement => {
  const resolvedGameId = currentGameId?.gameId ?? '';
  const idsMatch =
    resolvedGameId !== '' &&
    activeRun?.run?.gameId === resolvedGameId &&
    timerDisplay?.gameId === resolvedGameId;
  const targetReady = idsMatch;
  const noTarget = !targetReady;
  const loadingTarget = resolvedGameId !== '' && !targetReady;
  const gameTitle = resolveGameTitle(gameCatalog, resolvedGameId);
  const runners = targetReady
    ? buildRunnerViews(gameCatalog, activeRun, resolvedGameId)
    : [];
  const masterFlags = useMasterShortcutFlags(timerDisplay?.status);

  const {
    acknowledgement, formResets, operationInFlight, sendMasterPlay, sendMasterReset,
    dispatchRunnerPlay, dispatchRunnerPause, dispatchRunnerFinish, dispatchRunnerForfeit,
    dispatchRunnerEditAdjust, dispatchRunnerEditRevert,
  } = useTimerCommandExecution({ sendMessage, resolvedGameId, gameTitle, runners, noTarget });
  const showMasterShortcut = runners.length >= 2;

  return (
    <Section
      testId="section-timer-control"
      title="計測・走者操作"
      subtitle="走者ごとの計測と結果を操作します"
    >
      <Field label="対象のゲーム" hint="配信進行で選択したゲームを操作します">
        <p
          data-testid="timer-gameid-input"
          style={{ margin: 0, ...typography.body }}
        >
          {resolvedGameId === ''
            ? '配信進行でゲームを選択してください'
            : gameTitle}
        </p>
      </Field>
      <SubArea>
        <GameTitleHeader
          title={gameTitle}
          status={targetReady ? timerDisplay.status : undefined}
          elapsedSeconds={targetReady ? timerDisplay.elapsedSeconds : undefined}
          noTarget={noTarget}
        />
      </SubArea>
      {showMasterShortcut && (
        <SubArea title="並走時の全員一斉ショートカット">
          <MainTimerRow
            elapsedSeconds={targetReady ? timerDisplay.elapsedSeconds : undefined}
            onResumeAll={sendMasterPlay}
            onResetAll={sendMasterReset}
            startInFlight={operationInFlight}
            resetInFlight={operationInFlight}
            noTarget={noTarget}
            flags={masterFlags}
          />
        </SubArea>
      )}
      {loadingTarget && <p role="status">ゲームの状態を読み込み中です</p>}
      {acknowledgement !== undefined && (
        <p role="status" aria-live="polite">
          {acknowledgementText(acknowledgement)}
        </p>
      )}
      <SubArea title="走者">
        <RunnerList
          runners={runners}
          formResets={formResets}
          onPlay={dispatchRunnerPlay}
          onPause={dispatchRunnerPause}
          onFinish={dispatchRunnerFinish}
          onForfeit={dispatchRunnerForfeit}
          onEditAdjust={dispatchRunnerEditAdjust}
          onEditRevert={dispatchRunnerEditRevert}
          rowInFlight={operationInFlight}
          noTarget={noTarget}
        />
      </SubArea>
    </Section>
  );
};

export const TimerControlSection = (props: TimerControlSectionProps): ReactElement => (
  <TimerControlSectionContent
    key={props.currentGameId?.gameId ?? ''}
    {...props}
  />
);
