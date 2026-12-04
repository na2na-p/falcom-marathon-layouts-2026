import type { ReactElement } from 'react';

import type { QrCodesSetPayload } from '@/application/graphics-display-settings-contract';
import { qrCodesSetMessage } from '@/application/graphics-display-settings-contract';
import type { QrCodesDTO } from '@/application/graphics-display-settings-read-contract';
import type { MessageTransport } from '@/application/message-operation';
import { qrCodeRotationPeriodMs } from '@/application/qr-code-rotation';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Button } from '@/bundle/dashboard/components/Button';
import { Field } from '@/bundle/dashboard/components/Field';
import { Input } from '@/bundle/dashboard/components/Input';
import { Section } from '@/bundle/dashboard/components/Section';
import { useReplicantDraft } from '@/bundle/dashboard/hooks/use-replicant-draft';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import { spacing } from '@/bundle/dashboard/lib/theme';

// 空文字は graphics 側で「未設定」として扱い、当該 QR をラベルごと非表示にする(両方空欄なら領域ごと非表示・本 panel から空文字送信で QR を消せる)。
// 保存キー left/right は既存データ互換のため維持し、用途名をラベルとして表示する。
type QrCodesSectionProps = {
  readonly sendMessage: MessageTransport;
  readonly qrCodes: QrCodesDTO | undefined;
};

export const QrCodesSection = ({
  sendMessage,
  qrCodes,
}: QrCodesSectionProps): ReactElement => {
  const { state, send, inFlight } = useMessageOperation(
    sendMessage,
    qrCodesSetMessage,
  );

  const [left, setLeft] = useReplicantDraft(qrCodes, (s) => s?.left ?? '');
  const [right, setRight] = useReplicantDraft(qrCodes, (s) => s?.right ?? '');

  const submit = (): void => {
    void send({ left, right } satisfies QrCodesSetPayload);
  };

  return (
    <Section
      testId="section-qr-codes"
      title="QR コードの URL を変える"
      subtitle={`waiting レイアウト右側に${qrCodeRotationPeriodMs / 1000}秒交互で表示するQR。空欄は表示しない`}
    >
      <Field
        label="告知X の URL"
        hint="空欄で QR を非表示にする"
      >
        <Input
          type="url"
          testId="qr-codes-left"
          value={left}
          placeholder="https://x.com/..."
          disabled={inFlight}
          onChange={(e) => { setLeft(e.target.value); }}
        />
      </Field>
      <Field
        label="スケジュールの URL"
        hint="空欄で QR を非表示にする"
      >
        <Input
          type="url"
          testId="qr-codes-right"
          value={right}
          placeholder="https://horaro.org/..."
          disabled={inFlight}
          onChange={(e) => { setRight(e.target.value); }}
        />
      </Field>
      <div style={{ display: 'flex', gap: spacing.md, alignItems: 'center' }}>
        <Button
          tone="primary"
          testId="qr-codes-submit"
          loading={inFlight}
          onClick={submit}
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
