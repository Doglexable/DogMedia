import { memo } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faMusic } from "@fortawesome/free-solid-svg-icons/faMusic";
import { AmbientArtwork } from "./ambient-artwork";

export const AlbumArt = memo(function AlbumArt({ alt, onClick, priority = true, src, transitionName }) {
  const content = (
    <AmbientArtwork
      src={src}
      alt={alt}
      priority={priority}
      className="ambient-artwork--player-bar h-16 w-16 shrink-0"
      style={{ viewTransitionName: transitionName }}
      width={64}
      height={64}
      fallback={<FontAwesomeIcon icon={faMusic} className="ambient-artwork__fallback text-xl text-muted" />}
    />
  );

  if (!onClick) return content;
  return (
    <button type="button" onClick={onClick} aria-label={`Open ${alt}`} className="ambient-artwork-button rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]">
      {content}
    </button>
  );
});
