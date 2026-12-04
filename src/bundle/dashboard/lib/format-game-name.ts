export const formatGameName = (
  title: string,
  category: string | undefined,
): string => {
  const trimmedCategory = category?.trim();
  return trimmedCategory === undefined || trimmedCategory === ''
    ? title
    : `${title} - ${trimmedCategory}`;
};
