import type { CSSProperties } from 'react';

export type DesignRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export const designRectStyle = (rect: DesignRect): CSSProperties => ({
  position: 'absolute',
  left: rect.x,
  top: rect.y,
  width: rect.width,
  height: rect.height,
  boxSizing: 'border-box',
});
