export const shouldScrollNotice = (contentWidth: number, containerWidth: number): boolean =>
  contentWidth > containerWidth;

export const noticeScrollDurationSeconds = (contentWidth: number): number =>
  Math.max(8, Math.round(contentWidth / 80));
