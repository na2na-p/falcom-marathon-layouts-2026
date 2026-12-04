type PerformerRegion = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

type PerformerPlacement = PerformerRegion & {
  readonly scale: number;
};

export const placePerformerWithinRegion = ({
  region,
  itemWidth,
  itemHeight,
  gap,
  count,
  columns,
  index,
}: {
  readonly region: PerformerRegion;
  readonly itemWidth: number;
  readonly itemHeight: number;
  readonly gap: number;
  readonly count: number;
  readonly columns: number;
  readonly index: number;
}): PerformerPlacement => {
  const rows = Math.ceil(count / columns);
  const unscaledGridWidth = columns * itemWidth + (columns - 1) * gap;
  const unscaledGridHeight = rows * itemHeight + (rows - 1) * gap;
  const scale = Math.min(
    1,
    region.width / unscaledGridWidth,
    region.height / unscaledGridHeight,
  );
  const gridWidth = unscaledGridWidth * scale;
  const gridHeight = unscaledGridHeight * scale;
  const column = index % columns;
  const row = Math.floor(index / columns);

  return {
    x: region.x + (region.width - gridWidth) / 2 + column * (itemWidth + gap) * scale,
    y:
      region.y +
      (region.height - gridHeight) / 2 +
      row * (itemHeight + gap) * scale,
    width: itemWidth * scale,
    height: itemHeight * scale,
    scale,
  };
};
