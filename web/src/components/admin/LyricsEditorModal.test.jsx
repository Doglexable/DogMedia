import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import LyricsEditorModal, {
  formatSecondsToTimestamp,
  parseTimestampToSeconds,
  segmentsToLrcText,
  parseLrcTextToSegments,
} from "./LyricsEditorModal";

describe("LyricsEditorModal helpers", () => {
  it("formats seconds to standard mm:ss.xx timestamp", () => {
    expect(formatSecondsToTimestamp(0)).toBe("00:00.00");
    expect(formatSecondsToTimestamp(65.4)).toBe("01:05.40");
    expect(formatSecondsToTimestamp(125.05)).toBe("02:05.05");
  });

  it("parses timestamp string into seconds", () => {
    expect(parseTimestampToSeconds("00:00.00")).toBe(0);
    expect(parseTimestampToSeconds("01:05.40")).toBe(65.4);
    expect(parseTimestampToSeconds("02:05.05")).toBe(125.05);
  });

  it("converts segments to LRC text and back", () => {
    const segments = [
      { start: 1.5, end: 4.2, text: "First line" },
      { start: 4.5, end: 8.0, text: "Second line" },
    ];
    const lrc = segmentsToLrcText(segments);
    expect(lrc).toContain("[00:01.50] First line");
    expect(lrc).toContain("[00:04.50] Second line");

    const parsed = parseLrcTextToSegments(lrc, 10);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].text).toBe("First line");
    expect(parsed[0].start).toBe(1.5);
    expect(parsed[1].text).toBe("Second line");
  });

  it("renders closed modal as null", () => {
    const html = renderToString(<LyricsEditorModal isOpen={false} media={{ id: 1 }} />);
    expect(html).toBe("");
  });

  it("renders open modal with media title", () => {
    const html = renderToString(
      <LyricsEditorModal isOpen={true} media={{ id: 99, title: "Test Song", artists: "Test Artist" }} />
    );
    expect(html).toContain("Edit Lirik");
    expect(html).toContain("Test Song");
    expect(html).toContain("Test Artist");
    expect(html).toContain("Tabel Segmen");
    expect(html).toContain("Teks Mentah (LRC)");
  });
});
