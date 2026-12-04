import type { ReactNode } from 'react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { sentryClientConfigRead } from '@/application/sentry-client-config-contract';
import { declareReplicant } from '@/bundle/graphics/lib/declare-replicant';
import { reactErrorHandlers, watchSentryClientConfig } from '@/bundle/graphics/lib/sentry-client';

// graphics 各 entry の React mount を 1 か所に集約する(dashboard mountPanel と同方針)。
// 関心: root element 取得 → createRoot.render の boilerplate 共有のみ。
// container 不在は no-op に倒し、graphics ブラウザソースの再読込中の race を吸収する。
export const mountScreen = (node: ReactNode): void => {
  const container = document.getElementById('root');
  if (container === null) return;
  const subscription = watchSentryClientConfig(sentryClientConfigRead.declare(declareReplicant));
  window.addEventListener('pagehide', () => { subscription[Symbol.dispose](); }, { once: true });
  createRoot(container, reactErrorHandlers).render(<StrictMode>{node}</StrictMode>);
};
