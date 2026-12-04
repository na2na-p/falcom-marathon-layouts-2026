import type { ReactElement } from 'react';

import type { InfoBarSetPayload } from '@/application/info-bar-settings-contract';
import { infoBarSetMessage } from '@/application/info-bar-settings-contract';
import type { MessageTransport } from '@/application/message-operation';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { Field } from '@/bundle/dashboard/components/Field';
import { Input, Textarea } from '@/bundle/dashboard/components/Input';
import { Section, SubArea } from '@/bundle/dashboard/components/Section';
import { useReplicantDraft } from '@/bundle/dashboard/hooks/use-replicant-draft';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import {
  palette,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';
import type { InfoBarDisplayMode } from '@/domain/infobar/info-bar-display-mode';
import type { InfoBarSettingsDTO } from '@/domain/infobar/info-bar-settings';

// 情報バー設定パネル (infobar:set)。
// 関心: 「表示モード (並べて / 順番に切替) / 文言 / ローテ間隔」を 1 Message で配信する。
// items は改行区切りで入力し、空行は除外する (UI/送出変換の関心を本セクションへ集約)。
type InfoBarSectionProps = {
  readonly sendMessage: MessageTransport;
  readonly infoBarSettings: InfoBarSettingsDTO | undefined;
};

const modeLabel = (mode: InfoBarDisplayMode): string =>
  mode === 'parallel' ? '並べて表示' : '順番に切替';

export const InfoBarSection = ({
  sendMessage,
  infoBarSettings,
}: InfoBarSectionProps): ReactElement => {
  const { state, send, inFlight } = useMessageOperation(
    sendMessage,
    infoBarSetMessage,
  );

  const [mode, setMode] = useReplicantDraft(
    infoBarSettings,
    (s) => s?.displayMode ?? 'parallel',
  );
  const [itemsText, setItemsText] = useReplicantDraft(
    infoBarSettings,
    (s) => (s?.items ?? []).join('\n'),
  );
  const [rotationIntervalSeconds, setRotationIntervalSeconds] =
    useReplicantDraft(
      infoBarSettings,
      (s) => s?.rotationIntervalSeconds?.toString() ?? '5',
    );

  const submit = (): void => {
    const items = itemsText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s !== '');
    const payload: InfoBarSetPayload =
      mode === 'rotation'
        ? {
            mode,
            items,
            rotationIntervalSeconds: Number.parseInt(rotationIntervalSeconds, 10),
          }
        : { mode, items };
    void send(payload);
  };

  return (
    <Section
      testId="section-info-bar"
      title="情報バーの表示を変える"
      subtitle="表示モード / 文言 / 切替間隔 (順番に切替時のみ)"
    >
      <SubArea title="表示モード">
        <div
          role="radiogroup"
          aria-label="表示モード"
          style={{
            display: 'flex',
            gap: spacing.lg,
            flexWrap: 'wrap',
          }}
        >
          {(['parallel', 'rotation'] as const).map((m) => (
            <label
              key={m}
              style={{
                display: 'inline-flex',
                gap: spacing.sm,
                alignItems: 'center',
                ...typography.body,
                fontFamily: typography.fontFamily,
                color: palette.textPrimary,
                cursor: 'pointer',
              }}
            >
              <input
                type="radio"
                name="info-bar-mode"
                data-testid={`info-bar-mode-${m}`}
                checked={mode === m}
                onChange={() => { setMode(m); }}
                style={{ accentColor: palette.accentPrimary }}
              />
              {modeLabel(m)}
            </label>
          ))}
        </div>
      </SubArea>
      <Field label="表示する文言" hint="(1 行 1 件・空行は除外)">
        <Textarea
          testId="info-bar-items"
          value={itemsText}
          onChange={(e) => { setItemsText(e.target.value); }}
          rows={5}
        />
      </Field>
      {mode === 'rotation' && (
        <Field label="切り替え間隔 (秒・正)" style={{ maxWidth: '220px' }}>
          <Input
            type="text"
            inputMode="numeric"
            testId="info-bar-interval"
            value={rotationIntervalSeconds}
            onChange={(e) => { setRotationIntervalSeconds(e.target.value); }}
          />
        </Field>
      )}
      <div>
        <Button
          testId="info-bar-submit"
          onClick={submit}
          loading={inFlight}
        >
          反映する
        </Button>
      </div>
      <AckBanner
        state={state}
        renderSuccess={(data) => `反映=${data.applied ? 'あり' : 'なし'}`}
      />
    </Section>
  );
};
