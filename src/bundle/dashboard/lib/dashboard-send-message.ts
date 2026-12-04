import type NodeCG from '@nodecg/types';

import type { MessageTransport } from '@/application/message-operation';
import { createNodecgSendMessage } from '@/bundle/dashboard/lib/nodecg-send-message';

// 全 panel 共有の sendMessage 実体(多 panel 化)。
// 関心: global nodecg.sendMessage を Result<T, AppError> port に正規化することのみ。
// panel 毎に sendMessage を再構築せず、import 経由で同一 MessageTransport を共有する。
declare const nodecg: NodeCG.ClientAPI;

export const sendMessage: MessageTransport = createNodecgSendMessage(
  (name, payload, cb) => {
    nodecg.sendMessage(name, payload, cb);
  },
);
