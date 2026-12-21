export function fitVideo(stageWidth, stageHeight, videoWidth, videoHeight) {
  if (!(stageWidth > 0 && stageHeight > 0 && videoWidth > 0 && videoHeight > 0)) return null;
  const scale = Math.min(stageWidth / videoWidth, stageHeight / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return { left: (stageWidth - width) / 2, top: (stageHeight - height) / 2, width, height };
}

export function mobileCueBottom(height, position = "normal") {
  return Math.min(height * 0.45, Math.max(24, height * (position === "higher" ? 0.16 : 0.09), 90));
}
