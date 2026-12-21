import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import MediaMetadataEditorModal from "./MediaMetadataEditorModal";

function renderEditor(mimeType) {
  return renderToStaticMarkup(
    <MediaMetadataEditorModal
      isOpen
      media={{ id: 8, title: "Sample", mime_type: mimeType, encoding_status: { high: { status: "skipped" } } }}
      onClose={() => {}}
    />
  );
}

function renderReadyVideo() {
  return renderToStaticMarkup(
    <MediaMetadataEditorModal isOpen media={{ id: 276, title: "Sample", mime_type: "video/mp4", encoding_status: { low: { status: "ready" } } }} onClose={() => {}} />
  );
}

describe("Edit Media fields", () => {
  it("offers subtitles and episode metadata for video without lyrics", () => {
    const markup = renderEditor("video/mp4");
    expect(markup).toContain("Upload a subtitle file");
    expect(markup).toContain("Subtitle match details");
    expect(markup).toContain("Find on SubDL");
    expect(markup).toContain("Episode order");
    expect(markup).toContain("Replace video file");
    expect(markup).toContain("Tidak perlu encode");
    expect(markup).not.toContain("Replace lyrics");
    expect(markup).not.toContain("Allow offline download");
    expect(markup).not.toContain(">Artists</label>");
  });

  it("offers missing video qualities without resetting the ready LOW rendition", () => {
    const markup = renderReadyVideo();
    expect(markup).toContain("Encode MED/HIGH");
    expect(markup).not.toContain("Re-encode video");
  });

  it("keeps lyric and music metadata for audio", () => {
    const markup = renderEditor("audio/mpeg");
    expect(markup).toContain("Replace lyrics");
    expect(markup).toContain("Allow offline download");
    expect(markup).toContain("Track order");
    expect(markup).not.toContain("Upload a subtitle file");
  });

  it("shows only relevant metadata and the source file for photos", () => {
    const markup = renderEditor("image/jpeg");
    expect(markup).toContain("Replace photo file");
    expect(markup).not.toContain("Duration <span");
    expect(markup).not.toContain("Track order");
    expect(markup).not.toContain("Replace lyrics");
    expect(markup).not.toContain("Upload a subtitle file");
    expect(markup).not.toContain("Replace artwork");
  });
});
