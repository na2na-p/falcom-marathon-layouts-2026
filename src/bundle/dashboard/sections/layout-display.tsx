import type { ReactElement } from 'react';

import type { LayoutDisplaySetPayload } from '@/application/graphics-display-settings-contract';
import { layoutDisplaySetMessage } from '@/application/graphics-display-settings-contract';
import type { LayoutDisplaySettingsDTO } from '@/application/graphics-display-settings-read-contract';
import type { MessageTransport } from '@/application/message-operation';
import { AckBanner } from '@/bundle/dashboard/components/AckBanner';
import { Section } from '@/bundle/dashboard/components/Section';
import { useMessageOperation } from '@/bundle/dashboard/hooks/use-send-message';
import {
  palette,
  spacing,
  typography,
} from '@/bundle/dashboard/lib/theme';

// 日付トグルパネル (layoutDisplay:set)。
// 関心: 「現在日時に日付を併記するかどうか」のトグルのみ。チェック変更でその場で送信する。
type LayoutDisplaySectionProps = {
  readonly sendMessage: MessageTransport;
  readonly layoutDisplaySettings: LayoutDisplaySettingsDTO | undefined;
};

export const LayoutDisplaySection = ({
  sendMessage,
  layoutDisplaySettings,
}: LayoutDisplaySectionProps): ReactElement => {
  const { state, send, inFlight } = useMessageOperation(
    sendMessage,
    layoutDisplaySetMessage,
  );

  const showDate = layoutDisplaySettings?.showDate ?? true;

  const toggle = (next: boolean): void => {
    // 連打抑止は useMessageOperation 側でも担保するが、checkbox 側でも
    // inFlight 中の操作は無視して UI の値が即時反転しないようにする。
    if (inFlight) return;
    void send({ showDate: next } satisfies LayoutDisplaySetPayload);
  };

  return (
    <Section
      testId="section-layout-display"
      title="レイアウト表示の切り替え"
      subtitle="画面上の現在時刻に日付を併記するかどうかを切り替える"
    >
      <label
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
          type="checkbox"
          data-testid="layout-display-show-date"
          checked={showDate}
          disabled={inFlight}
          onChange={(e) => { toggle(e.target.checked); }}
          style={{ accentColor: palette.accentPrimary, width: '16px', height: '16px' }}
        />
        日付も一緒に表示する
      </label>
      <AckBanner
        state={state}
        renderSuccess={(data) => data.applied ? '表示設定を変更しました' : '表示設定はすでにこの状態です'}
      />
    </Section>
  );
};
