export const shouldScrollBgmCaption = (contentWidth: number, containerWidth: number): boolean =>
  contentWidth > containerWidth;

export const bgmCaptionScrollDurationSeconds = (contentWidth: number): number =>
  Math.max(10, Math.round(contentWidth / 50));
