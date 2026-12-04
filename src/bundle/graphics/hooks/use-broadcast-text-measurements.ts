import { useEffect, useState } from 'react';

type BroadcastTextMeasurements = {
  readonly contentWidth: number;
  readonly containerWidth: number;
};

export const useBroadcastTextMeasurements = ({
  contentElement,
  containerElement,
  measurementKey,
  observeFonts,
}: {
  readonly contentElement: Readonly<Pick<HTMLElement, 'offsetWidth'>> | null;
  readonly containerElement: Readonly<Pick<HTMLElement, 'clientWidth'>> | null;
  readonly measurementKey: string | readonly string[] | null | undefined;
  readonly observeFonts: boolean;
}): BroadcastTextMeasurements => {
  const [measurements, setMeasurements] = useState<BroadcastTextMeasurements>({
    contentWidth: 0,
    containerWidth: 0,
  });
  useEffect(() => {
    if (contentElement === null && containerElement === null) return;
    const lifetime = new AbortController();
    const remeasure = (): void => {
      if (lifetime.signal.aborted) return;
      const next = {
        contentWidth: contentElement?.offsetWidth ?? 0,
        containerWidth: containerElement?.clientWidth ?? 0,
      };
      setMeasurements((current) =>
        current.contentWidth === next.contentWidth && current.containerWidth === next.containerWidth
          ? current
          : next,
      );
    };
    const frame = requestAnimationFrame(remeasure);
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(remeasure);
    if (containerElement instanceof Element) observer?.observe(containerElement);
    if (contentElement instanceof Element) observer?.observe(contentElement);
    if (observeFonts) void document.fonts.ready.then(remeasure);
    return (): void => {
      lifetime.abort();
      cancelAnimationFrame(frame);
      observer?.disconnect();
    };
  }, [contentElement, containerElement, measurementKey, observeFonts]);
  return measurements;
};
