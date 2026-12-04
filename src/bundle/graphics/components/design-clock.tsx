import type { ReactElement } from 'react';

import { DesignCard } from '@/bundle/graphics/components/design-card';
import { DesignText } from '@/bundle/graphics/components/rect-fitted-text';
import { formatNowJst } from '@/bundle/graphics/lib/broadcast-wall-clock';
import type { DesignRect } from '@/bundle/graphics/lib/design-coordinate-placement';

export const DesignClock = ({
  rect,
  now,
  showDate,
  testId = 'design-clock',
}: {
  readonly rect: DesignRect;
  readonly now: number;
  readonly showDate: boolean;
  readonly testId?: string;
}): ReactElement => (
  <DesignCard rect={rect} radius={15} strokeWidth={3} testId={`${testId}-card`}>
    <DesignText
      rect={{ x: 0, y: 0, width: rect.width, height: rect.height }}
      text={formatNowJst(new Date(now), showDate)}
      fontSize={21.3334}
      lineHeight={29}
      minFontSize={14}
      verticallyCentered
      testId={testId}
    />
  </DesignCard>
);
