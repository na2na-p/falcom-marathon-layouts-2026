import { describe, expect, it } from 'vitest';

import { isResultStructure } from '@/bundle/dashboard/lib/result-guard';

describe('isResultStructure', () => {
  it('success: true + data を含むオブジェクトは Result とみなす', () => {
    expect(isResultStructure({ success: true, data: { foo: 1 } })).toBe(true);
  });

  it('success: false + error を含むオブジェクトは Result とみなす', () => {
    expect(
      isResultStructure({
        success: false,
        error: { code: 'VALIDATION', message: 'x' },
      }),
    ).toBe(true);
  });

  it('success: true でも data 不在は Result とみなさない', () => {
    expect(isResultStructure({ success: true })).toBe(false);
  });

  it('success: false でも error 不在は Result とみなさない', () => {
    expect(isResultStructure({ success: false })).toBe(false);
  });

  it('success が boolean でない値(undefined/string)は Result とみなさない', () => {
    expect(isResultStructure({ success: 'yes', data: 1 })).toBe(false);
  });

  it('object でない値(null/string/number)は Result とみなさない', () => {
    expect(isResultStructure(null)).toBe(false);
    expect(isResultStructure('ok')).toBe(false);
    expect(isResultStructure(123)).toBe(false);
    expect(isResultStructure(undefined)).toBe(false);
  });
});
