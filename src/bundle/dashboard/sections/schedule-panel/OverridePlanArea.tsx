import type { ReactElement } from 'react';
import { useState } from 'react';

import type { ScheduleMutationResult, ScheduleOverridePlanPayload } from '@/application/schedule-operation-contract';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { Field } from '@/bundle/dashboard/components/Field';
import { Input, Select } from '@/bundle/dashboard/components/Input';
import { SubArea } from '@/bundle/dashboard/components/Section';
import type { AckState } from '@/bundle/dashboard/lib/ack-state';
import { parseJstDateTimeToIso } from '@/bundle/dashboard/lib/datetime-jst';
import { formatGameName } from '@/bundle/dashboard/lib/format-game-name';
import { palette, spacing, typography } from '@/bundle/dashboard/lib/theme';
import { describeScheduleMutationResult } from '@/bundle/dashboard/sections/schedule-panel/schedule-mutation-summary';
import type { GameDTO } from '@/domain/game/game';
import type { LiveScheduleDTO } from '@/domain/progress/live-schedule';

// ── 開始予定 / 準備時間の上書き ────────────────────────────────────────

export const OverridePlanArea = ({
  entries,
  gameById,
  debugMode,
  onSubmit,
  ack,
  submitInFlight,
  disabled = false,
}: {
  readonly entries: LiveScheduleDTO['entries'];
  readonly gameById: ReadonlyMap<string, GameDTO>;
  readonly debugMode: boolean;
  readonly onSubmit: (payload: ScheduleOverridePlanPayload) => void;
  readonly ack: AckState<ScheduleMutationResult>;
  readonly submitInFlight: boolean;
  readonly disabled?: boolean;
}): ReactElement => {
  const [gameId, setGameId] = useState<string>('');
  const [scheduledStartTime, setScheduledStartTime] = useState<string>('');
  const [prepTimeSeconds, setPrepTimeSeconds] = useState<string>('');
  // 入力 (yyyy-mm-dd hh:mm:ss) が不正なときに input 横へ赤字で出す日本語メッセージ。
  // 空文字は「エラーなし」を表す (Result の err を保持する代わりに表示文字列だけ持つ)。
  const [scheduledStartTimeError, setScheduledStartTimeError] = useState<
    string | null
  >(null);
  // 準備時間入力 (秒) が整数でないときに input 横へ赤字で出す日本語メッセージ。null は「エラーなし」。
  const [prepTimeSecondsError, setPrepTimeSecondsError] = useState<
    string | null
  >(null);

  const submit = (): void => {
    if (disabled) return;
    const trimmedGameId = gameId.trim();
    if (trimmedGameId === '') return;
    const rawTime = scheduledStartTime.trim();
    const rawPrep = prepTimeSeconds.trim();
    const hasIso = rawTime !== '';
    const hasPrep = rawPrep !== '';
    if (!hasIso && !hasPrep) return;
    // 入力時は yyyy-mm-dd hh:mm:ss (JST 想定) のため、ISO 8601 (+09:00) に変換してから送る。
    const isoResult = hasIso ? parseJstDateTimeToIso(rawTime) : null;
    if (isoResult !== null && !isoResult.success) {
      setScheduledStartTimeError(isoResult.error.message);
      return;
    }
    setScheduledStartTimeError(null);
    // 準備時間は整数(秒)のみ受理する。負値は前倒しとして有効。"12abc" 等の部分解釈を弾き、
    // Number.parseInt の緩い解釈で不正値がそのまま送られるのを防ぐ。
    if (hasPrep && !/^-?\d+$/.test(rawPrep)) {
      setPrepTimeSecondsError('準備時間は整数(秒)で入力してください');
      return;
    }
    setPrepTimeSecondsError(null);
    const payload: ScheduleOverridePlanPayload = {
      gameId: trimmedGameId,
      ...(isoResult !== null
        ? { scheduledStartTime: isoResult.data }
        : {}),
      ...(hasPrep
        ? { prepTimeSeconds: Number.parseInt(rawPrep, 10) }
        : {}),
    };
    onSubmit(payload);
  };

  // 解除は入力欄の値と独立に、該当 field=null の tri-state payload を送る(null=上書きの解除)。
  const clearScheduledStartTime = (): void => {
    if (disabled) return;
    const trimmedGameId = gameId.trim();
    if (trimmedGameId === '') return;
    onSubmit({ gameId: trimmedGameId, scheduledStartTime: null });
  };

  const clearPrepTime = (): void => {
    if (disabled) return;
    const trimmedGameId = gameId.trim();
    if (trimmedGameId === '') return;
    onSubmit({ gameId: trimmedGameId, prepTimeSeconds: null });
  };

  return (
    <SubArea title="開始時刻・準備時間を変える">
      <div
        style={{
          display: 'flex',
          gap: spacing.sm,
          flexWrap: 'wrap',
          alignItems: 'flex-end',
        }}
      >
        <Field label="対象のゲーム">
          <Select
            testId="override-plan-gameid"
            value={gameId}
            onChange={(e) => { setGameId(e.target.value); }}
            style={{ minWidth: 0, width: '100%', maxWidth: '320px' }}
          >
            <option value="">— 選択 —</option>
            {entries.map((e) => {
              const game = gameById.get(e.gameId);
              const title = game === undefined
                ? '(タイトル未取得)'
                : formatGameName(game.title, game.category);
              return (
                <option key={e.gameId} value={e.gameId}>
                  {debugMode ? `${title} [${e.gameId}]` : title}
                </option>
              );
            })}
          </Select>
        </Field>
        <Field label="新しい開始予定時刻 (yyyy-mm-dd hh:mm:ss・JST)">
          <Input
            type="text"
            testId="override-plan-iso"
            value={scheduledStartTime}
            placeholder="yyyy-mm-dd hh:mm:ss (例: 2026-06-22 13:00:00)"
            onChange={(e) => {
              setScheduledStartTime(e.target.value);
              // 入力中はエラー表示を引きずらないように都度クリアする。
              if (scheduledStartTimeError !== null) {
                setScheduledStartTimeError(null);
              }
            }}
            style={{ minWidth: 0, width: '100%', maxWidth: '420px' }}
          />
          {scheduledStartTimeError !== null && (
            <span
              data-testid="override-plan-iso-error"
              style={{
                ...typography.caption,
                color: palette.accentDestructive,
              }}
            >
              {scheduledStartTimeError}
            </span>
          )}
        </Field>
        <Field label="新しい準備時間 (秒)">
          <Input
            type="text"
            inputMode="numeric"
            testId="override-plan-prep"
            value={prepTimeSeconds}
            onChange={(e) => {
              setPrepTimeSeconds(e.target.value);
              // 入力中はエラー表示を引きずらないように都度クリアする。
              if (prepTimeSecondsError !== null) {
                setPrepTimeSecondsError(null);
              }
            }}
            style={{ minWidth: 0, width: '100%', maxWidth: '180px' }}
          />
          {prepTimeSecondsError !== null && (
            <span
              data-testid="override-plan-prep-error"
              style={{
                ...typography.caption,
                color: palette.accentDestructive,
              }}
            >
              {prepTimeSecondsError}
            </span>
          )}
        </Field>
        <Button
          tone="warning"
          testId="override-plan-submit"
          onClick={submit}
          disabled={
            disabled ||
            gameId.trim() === '' ||
            (scheduledStartTime.trim() === '' && prepTimeSeconds.trim() === '')
          }
          loading={submitInFlight}
        >
          上書きする
        </Button>
      </div>
      <div
        style={{
          display: 'flex',
          gap: spacing.sm,
          flexWrap: 'wrap',
        }}
      >
        <Button
          tone="success"
          testId="override-plan-iso-clear"
          onClick={clearScheduledStartTime}
          disabled={disabled || gameId.trim() === ''}
          loading={submitInFlight}
        >
          開始時刻の上書きを解除する
        </Button>
        <Button
          tone="success"
          testId="override-plan-prep-clear"
          onClick={clearPrepTime}
          disabled={disabled || gameId.trim() === ''}
          loading={submitInFlight}
        >
          準備時間の上書きを解除する
        </Button>
      </div>
      <AckBanner state={ack} renderSuccess={describeScheduleMutationResult} />
    </SubArea>
  );
};
