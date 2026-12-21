export function containedVideoRect(containerWidth, containerHeight, videoWidth, videoHeight) {
  if (!(containerWidth > 0 && containerHeight > 0)) return null;
  if (!(videoWidth > 0 && videoHeight > 0)) return { left: 0, top: 0, width: containerWidth, height: containerHeight };
  const scale = Math.min(containerWidth / videoWidth, containerHeight / videoHeight);
  const width = videoWidth * scale;
  const height = videoHeight * scale;
  return { left: (containerWidth - width) / 2, top: (containerHeight - height) / 2, width, height };
}

export function subtitleBottomInset(height, hudVisible, higher = false) {
  const edge = Math.max(24, height * (higher ? 0.16 : 0.09));
  return Math.min(height * 0.45, Math.max(edge, hudVisible ? 112 : 0));
}
