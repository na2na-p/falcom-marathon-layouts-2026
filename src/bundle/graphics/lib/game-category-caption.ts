export const formatCategoryPlatform = (
  game: { readonly category?: string; readonly platform?: string } | undefined,
): string => {
  if (game === undefined) return '';
  const category = game.category ?? '';
  const platform = game.platform ?? '';
  if (category !== '' && platform !== '') return `${category} - ${platform}`;
  if (category !== '') return category;
  return platform;
};
