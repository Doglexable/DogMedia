export function getMediaGridLayout(width, mediaType) {
  const visual = mediaType === "video" || mediaType === "photo";
  const gap = width <= 640 ? 10 : 16;
  if (!visual) return { columns: 1, gap };

  const minWidth = mediaType === "video" ? 290 : 150;
  const columns = Math.max(1, Math.floor((width + gap) / (minWidth + gap)));
  const cardWidth = Math.max(0, (width - (columns - 1) * gap) / columns);
  const estimatedRowHeight = mediaType === "video"
    ? cardWidth * 9 / 16 + 70
    : cardWidth * 3 / 4 + gap;

  return { columns, gap, estimatedRowHeight };
}
