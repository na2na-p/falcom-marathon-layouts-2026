import type { ErrorEvent } from '@sentry/react';

import type { MutableRef } from '@/infrastructure/mutable-state-cell';

const WINDOW_MS = 5 * 60 * 1000;
const MAX_KEYS = 100;
const MAX_KEY_CHARS = 100;
const MAX_STRING_CHARS = 4096;
const MAX_DEPTH = 8;
const MAX_ENTRIES = 200;
const MAX_EVENT_CHARS = 65536;
const OVERSIZED = '[REDACTED:oversized]';
const REDACTED = '[REDACTED]';

const CREDENTIAL_KEY = 'code|(?:access|refresh|id|subject)[_-]?token|token|client[_-]?secret|secret|password'
  + '|api[_-]?key|authorization|private[_-]?key|assertion|code[_-]?verifier';
const CREDENTIAL_FIELD = new RegExp(`^(?:${CREDENTIAL_KEY})$`, 'i');
const KEYED_VALUE = new RegExp(
  String.raw`(\b(?:${CREDENTIAL_KEY})["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s"'\\,;<>)}\]]+)`, 'gi',
);
const PERCENT_SEQUENCE = new RegExp(
  '%(?:[0-7][0-9a-f]|[cd][0-9a-f]%[89ab][0-9a-f]'
  + '|e[0-9a-f]%[89ab][0-9a-f]%[89ab][0-9a-f]'
  + '|f[0-4]%[89ab][0-9a-f]%[89ab][0-9a-f]%[89ab][0-9a-f])', 'gi',
);

const canonicalise = (value: string): string => value.replace(PERCENT_SEQUENCE, (sequence) => {
  try {
    return decodeURIComponent(sequence);
  } catch {
    return sequence;
  }
}).replace(/\\(["\\])/g, '$1');

const scrubUrl = (token: string): string => {
  const schemeEnd = token.indexOf('://');
  const scheme = schemeEnd === -1 ? '' : token.slice(0, schemeEnd).split(/[^a-z0-9+.-]/i).at(-1) ?? '';
  const start = /^[a-z]/i.test(scheme) ? schemeEnd - scheme.length : 0;
  const url = token.slice(start);
  if (!/^(?:[a-z][a-z0-9+.-]*:\/\/|\/|[\w-]+\.)/i.test(url)) return token;
  const end = url.search(/[?#]/);
  const path = end === -1 ? url : url.slice(0, end);
  const safe = path.replace(/^((?:[a-z][a-z0-9+.-]*:)?\/\/)[^/@]*@/i, '$1[REDACTED]@');
  return token.slice(0, start) + safe;
};

const scrubString = (value: string, field: string): string => {
  const text = canonicalise(value);
  if (/^(?:event_id|trace_id|span_id|parent_span_id)$/.test(field)
    && /^(?:[a-f0-9]{16}|[a-f0-9]{32})$/i.test(text)) return text;
  const withoutQuery = /url|uri|filename|abs_path|code_file/i.test(field) ? text.replace(/[?#].*$/s, '') : text;
  return withoutQuery
    .replace(/-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY-----|$)/g, REDACTED)
    .replace(/[^\s"'<>()[\]]+/g, scrubUrl)
    .replace(KEYED_VALUE, (match: string, prefix: string) => {
      const quote = match[prefix.length];
      return `${prefix}${quote === '"' || quote === "'" ? `${quote}${REDACTED}${quote}` : REDACTED}`;
    })
    .replace(/\b(Bearer|Basic)\s+[^\s"'<>),;]+/gi, '$1 [REDACTED]')
    .replace(/[A-Za-z0-9_.-]+/g, (token) =>
      /^eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) ? REDACTED : token)
    .replace(/\bya29\.[A-Za-z0-9._~-]+/g, REDACTED)
    .replace(/\b1\/\/[A-Za-z0-9._~+/-]+/g, REDACTED)
    .replace(/[A-Za-z0-9_+-]{32,}/g, (token) => /[A-Za-z]/.test(token) && /[0-9]/.test(token)
      && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(token) ? REDACTED : token);
};

const reserve = (text: string, budget: MutableRef<number>): boolean => {
  if (text.length > MAX_STRING_CHARS) return false;
  if (text.length > budget.current) {
    // eslint-disable-next-line functional/immutable-data -- 予算を超えた後の値にはパターンを適用しない
    budget.current = 0;
    return false;
  }
  // eslint-disable-next-line functional/immutable-data -- 再帰の各枝で共有し、イベント全体の処理文字数を制限する
  budget.current -= text.length;
  return true;
};

const scrubValue = (value: unknown, field: string, depth: number, budget: MutableRef<number>): unknown => {
  if (budget.current <= 0) return OVERSIZED;
  if (typeof value === 'string' && !reserve(value, budget)) return OVERSIZED;
  if (CREDENTIAL_FIELD.test(field)) return REDACTED;
  if (typeof value === 'string') return scrubString(value, field);
  if (typeof value !== 'object' || value === null) return value;
  if (depth >= MAX_DEPTH) return OVERSIZED;
  if (Array.isArray(value)) {
    return Array.from({ length: Math.min(value.length, MAX_ENTRIES) }, (_, index) => {
      const item: unknown = value[index];
      return scrubValue(item, field, depth + 1, budget);
    });
  }
  return scrubRecord(value, depth, budget);
};

function* boundedKeys(value: Readonly<object>): Generator<string> {
  const visited: MutableRef<number> = { current: 0 };
  for (const key in value) {
    if (Object.hasOwn(value, key)) yield key;
    // eslint-disable-next-line functional/immutable-data -- 全キーの配列化は列挙の上限を適用できない
    visited.current += 1;
    if (visited.current >= MAX_ENTRIES) return;
  }
}

const scrubRecord = (
  value: Readonly<object>, depth: number, budget: MutableRef<number>,
): Readonly<Record<string, unknown>> => Object.fromEntries(
  Array.from(boundedKeys(value)).flatMap((key) => {
    if (key.length > MAX_KEY_CHARS) return [];
    if (!reserve(key, budget)) return [[OVERSIZED, OVERSIZED]];
    const field = scrubString(key, '');
    const item: unknown = Reflect.get(value, key);
    return [[field, scrubValue(item, canonicalise(key), depth + 1, budget)]];
  }),
);

const diagnosticEvent = (event: ErrorEvent): Readonly<Record<string, unknown>> => ({
  event_id: event.event_id,
  timestamp: event.timestamp,
  platform: event.platform,
  level: event.level,
  message: event.message,
  logger: event.logger,
  logentry: event.logentry,
  exception: event.exception,
  tags: event.tags,
  release: event.release,
  environment: event.environment,
  sdk: event.sdk,
  contexts: event.contexts,
  type: event.type,
  debug_meta: event.debug_meta,
  fingerprint: event.fingerprint,
  dist: event.dist,
  transaction: event.transaction,
  modules: event.modules,
  server_name: event.server_name,
  threads: event.threads,
});

const suppressionPart = (value: unknown, fallback: string): string =>
  typeof value === 'string' ? value.slice(0, MAX_KEY_CHARS) : fallback;

export const createSentryEventFilter = (): (event: ErrorEvent) => ErrorEvent | null => {
  const seen: MutableRef<readonly { readonly key: string; readonly at: number }[]> = { current: [] };
  return (event) => {
    const values = event.exception?.values;
    const key = JSON.stringify([
      suppressionPart(event.tags?.['source'], 'global'),
      suppressionPart(values?.[Math.min(values.length, MAX_ENTRIES) - 1]?.type, 'Error'),
    ]);
    const at = Date.now();
    const recent = seen.current.filter((entry) => at - entry.at < WINDOW_MS);
    // eslint-disable-next-line functional/immutable-data -- 送信抑制の状態を上限付きで保持する
    seen.current = recent;
    if (recent.some((entry) => entry.key === key) || recent.length >= MAX_KEYS) return null;
    // eslint-disable-next-line functional/immutable-data -- 送信済みのキーは期限まで保持する
    seen.current = [...recent, { key, at }];
    const diagnostic = scrubRecord(diagnosticEvent(event), 0, { current: MAX_EVENT_CHARS });
    return { ...diagnostic, type: undefined };
  };
};
