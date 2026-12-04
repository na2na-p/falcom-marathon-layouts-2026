import type { ReactElement } from 'react';

import type { PerformerAccountSetPayload } from '@/application/graphics-display-settings-contract';
import { performerAccountSetMessage } from '@/application/graphics-display-settings-contract';
import type { PerformerAccountDisplayDTO } from '@/application/graphics-display-settings-read-contract';
import type { MessageTransport } from '@/application/message-operation';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { Field } from '@/bundle/dashboard/components/Field';
import { Input } from '@/bundle/dashboard/components/Input';
import { Section } from '@/bundle/dashboard/components/Section';
import { useReplicantDraft } from '@/bundle/dashboard/hooks/use-replicant-draft';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';

// 出演者アカウント表示パネル (performerAccount:set)。
// 関心: 「配信先と X のハンドルをクロスフェードで交互表示する周期(秒)」のみ。
// 数値入力は info-bar.tsx と同じ「下書き + 反映ボタン」形式にする(変更即送信にはしない)。
type PerformerAccountSectionProps = {
  readonly sendMessage: MessageTransport;
  readonly performerAccountDisplay: PerformerAccountDisplayDTO | undefined;
};

export const PerformerAccountSection = ({
  sendMessage,
  performerAccountDisplay,
}: PerformerAccountSectionProps): ReactElement => {
  const { state, send, inFlight } = useMessageOperation(
    sendMessage,
    performerAccountSetMessage,
  );

  const [rotationIntervalSeconds, setRotationIntervalSeconds] =
    useReplicantDraft(
      performerAccountDisplay,
      (s) => s?.rotationIntervalSeconds.toString() ?? '15',
    );

  const submit = (): void => {
    void send({
      rotationIntervalSeconds: Number.parseInt(rotationIntervalSeconds, 10),
    } satisfies PerformerAccountSetPayload);
  };

  return (
    <Section
      testId="section-performer-account"
      title="出演者アカウントの切り替え"
      subtitle="配信先と X のハンドルを交互に表示する周期 (秒)"
    >
      <Field label="切り替え間隔 (秒・正)" style={{ maxWidth: '220px' }}>
        <Input
          type="text"
          inputMode="numeric"
          testId="performer-account-interval"
          value={rotationIntervalSeconds}
          onChange={(e) => { setRotationIntervalSeconds(e.target.value); }}
        />
      </Field>
      <div>
        <Button
          testId="performer-account-submit"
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
