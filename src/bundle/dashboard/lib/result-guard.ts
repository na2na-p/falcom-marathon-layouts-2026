import type { Result } from '@/domain/shared/result';

// ack 応答が Result<T, AppError> の構造を満たすかを構造的に判定する型述語。
// dashboard は extension の handler を信頼するが、NodeCG 自体の通信失敗や他 bundle の干渉に備え
// 「success: boolean + (success ? data : error)」を最低限検証する(domain/shared/result.ts の形状と整合)。
//
// 注: 型述語は「実際に構造を検査している」場合のみ用いる(型を偽装しない原則)。
// 本関数は構造を毎フィールド確認した上で narrow するため要件を満たす(isAppError / isOk と同方針)。
export const isResultStructure = <T, E>(
  value: unknown,
): value is Result<T, E> => {
  if (typeof value !== 'object' || value === null) return false;
  if (!('success' in value)) return false;
  if (typeof value.success !== 'boolean') return false;
  if (value.success) return 'data' in value;
  return 'error' in value;
};
