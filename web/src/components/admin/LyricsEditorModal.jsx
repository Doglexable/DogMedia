import { useCallback, useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons/faRotateRight";
import { faPlus } from "@fortawesome/free-solid-svg-icons/faPlus";
import { faTrash } from "@fortawesome/free-solid-svg-icons/faTrash";
import { faLanguage } from "@fortawesome/free-solid-svg-icons/faLanguage";
import { faCloudArrowDown } from "@fortawesome/free-solid-svg-icons/faCloudArrowDown";
import { faMusic } from "@fortawesome/free-solid-svg-icons/faMusic";
import { api } from "../../api";
import { useModalScrollLock } from "../../utils/modal-scroll-lock";

export function formatSecondsToTimestamp(sec) {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.00";
  const mins = Math.floor(sec / 60);
  const remainingSecs = sec % 60;
  const wholeSecs = Math.floor(remainingSecs);
  const hundredths = Math.round((remainingSecs - wholeSecs) * 100);
  return `${String(mins).padStart(2, "0")}:${String(wholeSecs).padStart(2, "0")}.${String(hundredths).padStart(2, "0")}`;
}

export function parseTimestampToSeconds(str) {
  if (typeof str !== "string") return 0;
  const match = str.trim().match(/^(\d+):(\d{2})(?:\.(\d+))?$/);
  if (!match) {
    const rawNum = Number.parseFloat(str);
    return Number.isFinite(rawNum) && rawNum >= 0 ? rawNum : 0;
  }
  const mins = Number.parseInt(match[1], 10);
  const secs = Number.parseInt(match[2], 10);
  const frac = match[3] ? Number.parseFloat(`0.${match[3]}`) : 0;
  return Number((mins * 60 + secs + frac).toFixed(3));
}

export function segmentsToLrcText(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return "";
  return segments
    .map((seg) => {
      const ts = formatSecondsToTimestamp(seg.start);
      return `[${ts}] ${seg.text || ""}`;
    })
    .join("\n");
}

export function parseLrcTextToSegments(lrcString, fallbackDuration = 0) {
  if (typeof lrcString !== "string") return [];
  const lines = lrcString.split("\n");
  const timeRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  const rawCues = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    timeRegex.lastIndex = 0;
    const matches = [];
    let match;
    while ((match = timeRegex.exec(trimmed)) !== null) {
      matches.push(match);
    }
    if (matches.length === 0) continue;

    const lastMatch = matches[matches.length - 1];
    const text = trimmed.slice(lastMatch.index + lastMatch[0].length).trim();

    for (const m of matches) {
      const mins = Number.parseInt(m[1], 10);
      const secs = Number.parseInt(m[2], 10);
      const frac = m[3] ? Number.parseFloat(`0.${m[3]}`) : 0;
      const start = Number((mins * 60 + secs + frac).toFixed(3));
      rawCues.push({ start, text });
    }
  }

  if (rawCues.length === 0) return [];
  rawCues.sort((a, b) => a.start - b.start);

  const segments = [];
  for (let i = 0; i < rawCues.length; i++) {
    const { start, text } = rawCues[i];
    let end;
    const nextCue = rawCues.slice(i + 1).find((cue) => cue.start > start);
    if (nextCue) {
      end = Math.min(nextCue.start, Number((start + 12).toFixed(3)));
    } else {
      end = Number((start + 5).toFixed(3));
      if (Number.isFinite(fallbackDuration) && fallbackDuration > start) {
        end = Math.min(Number(fallbackDuration.toFixed(3)), Number((start + 8).toFixed(3)));
      }
    }
    segments.push({ start, end, text });
  }
  return segments;
}

const styles = {
  overlay: {
    position: "fixed",
    inset: 0,
    zIndex: 950,
    background: "var(--modal-overlay)",
    backdropFilter: "blur(8px)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 16,
  },
  modal: {
    width: "100%",
    maxWidth: 820,
    maxHeight: "calc(100dvh - 32px)",
    background: "var(--modal-bg)",
    color: "var(--modal-text)",
    borderRadius: 18,
    border: "1px solid var(--card-border)",
    boxShadow: "var(--modal-shadow)",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
  },
  header: {
    padding: "16px 20px",
    borderBottom: "1px solid var(--card-border)",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexShrink: 0,
  },
  titleRow: {
    display: "flex",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },
  title: {
    margin: 0,
    fontSize: "1.1rem",
    fontWeight: 800,
    color: "var(--modal-text)",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  badge: (source) => ({
    fontSize: "0.72rem",
    fontWeight: 700,
    padding: "3px 8px",
    borderRadius: 9999,
    background:
      source === "translated"
        ? "color-mix(in srgb, var(--signal, #22c55e) 15%, transparent)"
        : source === "uploaded"
          ? "color-mix(in srgb, #3b82f6 15%, transparent)"
          : "color-mix(in srgb, var(--primary) 15%, transparent)",
    color:
      source === "translated"
        ? "var(--signal, #22c55e)"
        : source === "uploaded"
          ? "#60a5fa"
          : "var(--primary)",
    border: "1px solid currentColor",
  }),
  body: {
    padding: 20,
    display: "flex",
    flexDirection: "column",
    gap: 16,
    flex: "1 1 auto",
    overflowY: "auto",
    minHeight: 0,
  },
  toolbar: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 12,
    flexWrap: "wrap",
  },
  tabGroup: {
    display: "inline-flex",
    background: "var(--card-bg)",
    border: "1px solid var(--card-border)",
    borderRadius: 9,
    padding: 3,
    gap: 4,
  },
  tabBtn: (active) => ({
    padding: "6px 12px",
    borderRadius: 6,
    fontSize: "0.82rem",
    fontWeight: active ? 700 : 500,
    background: active ? "var(--primary)" : "transparent",
    color: active ? "#fff" : "var(--muted)",
    border: "none",
    cursor: "pointer",
    transition: "all 140ms ease",
  }),
  actionBtns: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    flexWrap: "wrap",
  },
  btn: (variant = "secondary", disabled = false) => ({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    minHeight: 40,
    boxSizing: "border-box",
    padding: "0 14px",
    borderRadius: 8,
    fontSize: "0.82rem",
    fontWeight: 600,
    background:
      variant === "primary"
        ? disabled ? "var(--card-border)" : "var(--primary)"
        : disabled ? "transparent" : "color-mix(in srgb, var(--card-bg) 80%, var(--bg))",
    color: variant === "primary" ? "#fff" : disabled ? "var(--muted)" : "var(--text)",
    border: variant === "primary" ? "1px solid transparent" : "1px solid var(--card-border)",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.6 : 1,
    transition: "all 140ms ease",
  }),
  tableContainer: {
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    overflow: "hidden",
    background: "var(--bg)",
  },
  table: {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "0.84rem",
  },
  th: {
    padding: "10px 12px",
    background: "color-mix(in srgb, var(--card-bg) 90%, var(--bg))",
    color: "var(--muted)",
    fontWeight: 700,
    textAlign: "left",
    borderBottom: "1px solid var(--card-border)",
    fontSize: "0.78rem",
    textTransform: "uppercase",
    letterSpacing: "0.04em",
  },
  td: {
    padding: "8px 10px",
    borderBottom: "1px solid var(--card-border)",
    verticalAlign: "middle",
  },
  input: {
    width: "100%",
    boxSizing: "border-box",
    padding: "6px 8px",
    borderRadius: 6,
    border: "1px solid var(--card-border)",
    background: "var(--card-bg)",
    color: "var(--text)",
    fontSize: "0.84rem",
    fontFamily: "inherit",
  },
  timeInput: {
    width: 82,
    boxSizing: "border-box",
    padding: "6px 8px",
    borderRadius: 6,
    border: "1px solid var(--card-border)",
    background: "var(--card-bg)",
    color: "var(--text)",
    fontSize: "0.82rem",
    fontFamily: "monospace",
    textAlign: "center",
  },
  deleteBtn: {
    background: "transparent",
    border: "none",
    color: "var(--danger, #ef4444)",
    cursor: "pointer",
    padding: 6,
    borderRadius: 6,
  },
  textarea: {
    width: "100%",
    boxSizing: "border-box",
    height: 380,
    padding: 14,
    borderRadius: 10,
    border: "1px solid var(--card-border)",
    background: "var(--bg)",
    color: "var(--text)",
    fontFamily: "monospace",
    fontSize: "0.88rem",
    lineHeight: 1.6,
    resize: "vertical",
  },
  footer: {
    padding: "14px 20px",
    borderTop: "1px solid var(--card-border)",
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    flexShrink: 0,
    background: "color-mix(in srgb, var(--modal-bg) 95%, var(--card-bg))",
  },
  notice: (type) => ({
    padding: "8px 12px",
    borderRadius: 8,
    fontSize: "0.82rem",
    fontWeight: 600,
    background:
      type === "error"
        ? "rgba(239, 68, 68, 0.12)"
        : type === "success"
          ? "rgba(34, 197, 94, 0.12)"
          : "rgba(59, 130, 246, 0.12)",
    color:
      type === "error"
        ? "#f87171"
        : type === "success"
          ? "#4ade80"
          : "#60a5fa",
    border: `1px solid ${
      type === "error"
        ? "rgba(239, 68, 68, 0.28)"
        : type === "success"
          ? "rgba(34, 197, 94, 0.28)"
          : "rgba(59, 130, 246, 0.28)"
    }`,
  }),
};

export default function LyricsEditorModal({ isOpen, media, onClose, onSaved }) {
  useModalScrollLock(isOpen);
  const [activeTab, setActiveTab] = useState("segments");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fetchingLrclib, setFetchingLrclib] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [targetLang, setTargetLang] = useState("id");

  const [segments, setSegments] = useState([]);
  const [lrcText, setLrcText] = useState("");
  const [lyricsSource, setLyricsSource] = useState(null);
  const [notice, setNotice] = useState(null);

  const loadLyrics = useCallback(async () => {
    if (!media?.id) return;
    setLoading(true);
    setNotice(null);
    try {
      const res = await api(`/api/media/${media.id}/lyrics`);
      if (res.status === 404) {
        setSegments([]);
        setLrcText("");
        setLyricsSource(null);
        setNotice({ type: "info", text: "Lagu ini belum memiliki lirik. Anda dapat mengambil dari LRCLIB atau menambahkan lirik manual." });
        return;
      }
      if (!res.ok) throw new Error("Gagal memuat lirik");
      const data = await res.json();
      const segs = Array.isArray(data.segments) ? data.segments : [];
      setSegments(segs);
      setLrcText(segmentsToLrcText(segs));
      setLyricsSource(data.source || (segs.some((s) => s.translation) ? "translated" : "lrclib"));
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Gagal memuat lirik" });
    } finally {
      setLoading(false);
    }
  }, [media?.id]);

  useEffect(() => {
    if (isOpen) {
      loadLyrics();
      setActiveTab("segments");
    } else {
      setSegments([]);
      setLrcText("");
      setNotice(null);
    }
  }, [isOpen, loadLyrics]);

  const handleTabChange = (tab) => {
    if (tab === activeTab) return;
    if (tab === "lrc") {
      setLrcText(segmentsToLrcText(segments));
    } else if (tab === "segments") {
      const parsed = parseLrcTextToSegments(lrcText, media?.duration);
      if (parsed.length > 0) {
        // Keep existing translations if matching text
        const transMap = new Map();
        segments.forEach((s) => {
          if (s.text && s.translation) transMap.set(s.text.toLowerCase().trim(), s.translation);
        });
        const merged = parsed.map((s) => {
          const trans = transMap.get(s.text.toLowerCase().trim());
          return trans ? { ...s, translation: trans } : s;
        });
        setSegments(merged);
      }
    }
    setActiveTab(tab);
  };

  const handleFetchLrclib = async () => {
    if (!media?.id || fetchingLrclib) return;
    setFetchingLrclib(true);
    setNotice(null);
    try {
      const res = await api(`/api/media/${media.id}/lyrics/fetch`, {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal mengambil lirik dari LRCLIB");
      }
      const newSegs = Array.isArray(data.segments) ? data.segments : [];
      setSegments(newSegs);
      setLrcText(segmentsToLrcText(newSegs));
      setLyricsSource("lrclib");
      setNotice({ type: "success", text: `Berhasil mengambil ${newSegs.length} baris lirik dari LRCLIB!` });
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Gagal mengambil lirik dari LRCLIB" });
    } finally {
      setFetchingLrclib(false);
    }
  };

  const handleTranslate = async () => {
    if (!media?.id || translating) return;
    setTranslating(true);
    setNotice(null);
    try {
      const res = await api(`/api/media/${media.id}/lyrics/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLang }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal menerjemahkan lirik");
      }
      const newSegs = Array.isArray(data.segments) ? data.segments : [];
      setSegments(newSegs);
      setLrcText(segmentsToLrcText(newSegs));
      setLyricsSource("translated");
      setNotice({ type: "success", text: `Berhasil menerjemahkan lirik ke ${targetLang.toUpperCase()}!` });
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Gagal menerjemahkan lirik" });
    } finally {
      setTranslating(false);
    }
  };

  const handleSegmentChange = (index, field, value) => {
    setSegments((prev) => {
      const next = [...prev];
      if (!next[index]) return prev;
      if (field === "start" || field === "end") {
        next[index] = { ...next[index], [field]: parseTimestampToSeconds(value) };
      } else {
        next[index] = { ...next[index], [field]: value };
      }
      return next;
    });
  };

  const handleAddSegment = (afterIndex = null) => {
    setSegments((prev) => {
      const next = [...prev];
      const insertAt = afterIndex !== null ? afterIndex + 1 : next.length;
      const prevSeg = afterIndex !== null ? next[afterIndex] : next[next.length - 1];
      const startTime = prevSeg ? prevSeg.end : 0;
      const endTime = Number((startTime + 4).toFixed(3));
      next.splice(insertAt, 0, { start: startTime, end: endTime, text: "", translation: "" });
      return next;
    });
  };

  const handleDeleteSegment = (index) => {
    setSegments((prev) => prev.filter((_, i) => i !== index));
  };

  const handleSave = async () => {
    if (!media?.id || saving) return;
    setSaving(true);
    setNotice(null);

    let segsToSave = segments;
    if (activeTab === "lrc") {
      const parsed = parseLrcTextToSegments(lrcText, media?.duration);
      if (parsed.length === 0) {
        setNotice({ type: "error", text: "Teks LRC tidak valid atau kosong" });
        setSaving(false);
        return;
      }
      segsToSave = parsed;
    }

    if (segsToSave.length === 0) {
      setNotice({ type: "error", text: "Lirik tidak boleh kosong" });
      setSaving(false);
      return;
    }

    try {
      const hasTranslations = segsToSave.some((s) => s.translation);
      const res = await api(`/api/media/${media.id}/lyrics`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          segments: segsToSave,
          source: hasTranslations ? "translated" : "uploaded",
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal menyimpan lirik");
      }
      setSegments(data.segments || segsToSave);
      setLrcText(segmentsToLrcText(data.segments || segsToSave));
      setLyricsSource(data.source || (hasTranslations ? "translated" : "uploaded"));
      setNotice({ type: "success", text: "Lirik berhasil disimpan!" });
      onSaved?.(data);
    } catch (err) {
      setNotice({ type: "error", text: err.message || "Gagal menyimpan lirik" });
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen || !media) return null;

  return (
    <div className="profile-modal-overlay" style={styles.overlay} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="profile-modal" style={styles.modal} role="dialog" aria-modal="true" aria-labelledby="lyrics-modal-title">
        <div style={styles.header}>
          <div style={styles.titleRow}>
            <FontAwesomeIcon icon={faMusic} style={{ color: "var(--primary)", fontSize: "1.1rem" }} />
            <div>
              <h2 id="lyrics-modal-title" style={styles.title}>
                Edit Lirik — {media.title || "Untitled Audio"}
              </h2>
              <div style={{ fontSize: "0.78rem", color: "var(--muted)", marginTop: 2, display: "flex", gap: 8, alignItems: "center" }}>
                <span>{media.artists || "Artis tidak diketahui"}</span>
                {lyricsSource && (
                  <span style={styles.badge(lyricsSource)}>
                    {lyricsSource === "translated" ? "Diterjemahkan" : lyricsSource === "uploaded" ? "Manual / Upload" : "LRCLIB"}
                  </span>
                )}
                <span>({segments.length} baris)</span>
              </div>
            </div>
          </div>
          <button type="button" className="profile-modal-close" onClick={onClose} aria-label="Tutup">
            ✕
          </button>
        </div>

        <div style={styles.body}>
          {notice && <div style={styles.notice(notice.type)}>{notice.text}</div>}

          <div style={styles.toolbar}>
            <div style={styles.tabGroup}>
              <button type="button" style={styles.tabBtn(activeTab === "segments")} onClick={() => handleTabChange("segments")}>
                Tabel Segmen
              </button>
              <button type="button" style={styles.tabBtn(activeTab === "lrc")} onClick={() => handleTabChange("lrc")}>
                Teks Mentah (LRC)
              </button>
            </div>

            <div style={styles.actionBtns}>
              <button
                type="button"
                style={styles.btn("secondary", fetchingLrclib || loading || saving)}
                onClick={handleFetchLrclib}
                disabled={fetchingLrclib || loading || saving}
                title="Ambil ulang lirik sinkron dari lrclib.net"
              >
                <FontAwesomeIcon icon={faCloudArrowDown} spin={fetchingLrclib} />
                <span>{fetchingLrclib ? "Mengambil..." : "Ambil dari LRCLIB"}</span>
              </button>

              <select
                value={targetLang}
                onChange={(e) => setTargetLang(e.target.value)}
                style={{ ...styles.input, width: "auto", fontSize: "0.8rem", padding: "6px 8px" }}
                disabled={translating || loading || saving}
              >
                <option value="id">Bahasa Indonesia</option>
                <option value="en">English</option>
                <option value="ja">Japanese</option>
                <option value="ko">Korean</option>
                <option value="es">Spanish</option>
              </select>

              <button
                type="button"
                style={styles.btn("secondary", translating || loading || saving || segments.length === 0)}
                onClick={handleTranslate}
                disabled={translating || loading || saving || segments.length === 0}
                title="Terjemahkan lirik menggunakan translator"
              >
                <FontAwesomeIcon icon={faLanguage} spin={translating} />
                <span>{translating ? "Menerjemahkan..." : "Terjemahkan"}</span>
              </button>
            </div>
          </div>

          {loading ? (
            <div style={{ textAlign: "center", padding: 40, color: "var(--muted)" }}>
              <FontAwesomeIcon icon={faRotateRight} spin style={{ fontSize: "1.4rem", marginBottom: 8 }} />
              <div>Memuat lirik...</div>
            </div>
          ) : activeTab === "segments" ? (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={styles.tableContainer}>
                <table style={styles.table}>
                  <thead>
                    <tr>
                      <th style={{ ...styles.th, width: 90 }}>Mulai</th>
                      <th style={{ ...styles.th, width: 90 }}>Selesai</th>
                      <th style={styles.th}>Teks Lirik Asli</th>
                      <th style={styles.th}>Terjemahan (Opsional)</th>
                      <th style={{ ...styles.th, width: 44, textAlign: "center" }}>Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {segments.length === 0 ? (
                      <tr>
                        <td colSpan={5} style={{ ...styles.td, textAlign: "center", padding: 30, color: "var(--muted)" }}>
                          Belum ada baris lirik. Klik &quot;Ambil dari LRCLIB&quot; atau &quot;+ Tambah Baris&quot;.
                        </td>
                      </tr>
                    ) : (
                      segments.map((seg, idx) => (
                        <tr key={idx}>
                          <td style={styles.td}>
                            <input
                              type="text"
                              style={styles.timeInput}
                              defaultValue={formatSecondsToTimestamp(seg.start)}
                              onBlur={(e) => handleSegmentChange(idx, "start", e.target.value)}
                            />
                          </td>
                          <td style={styles.td}>
                            <input
                              type="text"
                              style={styles.timeInput}
                              defaultValue={formatSecondsToTimestamp(seg.end)}
                              onBlur={(e) => handleSegmentChange(idx, "end", e.target.value)}
                            />
                          </td>
                          <td style={styles.td}>
                            <input
                              type="text"
                              style={styles.input}
                              value={seg.text || ""}
                              onChange={(e) => handleSegmentChange(idx, "text", e.target.value)}
                              placeholder="Teks lirik..."
                            />
                          </td>
                          <td style={styles.td}>
                            <input
                              type="text"
                              style={styles.input}
                              value={seg.translation || ""}
                              onChange={(e) => handleSegmentChange(idx, "translation", e.target.value)}
                              placeholder="Terjemahan..."
                            />
                          </td>
                          <td style={{ ...styles.td, textAlign: "center" }}>
                            <button
                              type="button"
                              style={styles.deleteBtn}
                              title="Hapus baris"
                              onClick={() => handleDeleteSegment(idx)}
                            >
                              <FontAwesomeIcon icon={faTrash} />
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div>
                <button
                  type="button"
                  style={styles.btn("secondary")}
                  onClick={() => handleAddSegment()}
                >
                  <FontAwesomeIcon icon={faPlus} />
                  <span>Tambah Baris Lirik</span>
                </button>
              </div>
            </div>
          ) : (
            <div>
              <textarea
                style={styles.textarea}
                value={lrcText}
                onChange={(e) => setLrcText(e.target.value)}
                placeholder="[00:12.50] Baris lirik pertama&#10;[00:16.80] Baris lirik kedua..."
              />
              <div style={{ fontSize: "0.76rem", color: "var(--muted)", marginTop: 6 }}>
                Format standar LRC: <code>[mm:ss.xx] Teks lirik</code> per baris.
              </div>
            </div>
          )}
        </div>

        <div style={styles.footer}>
          <button type="button" style={styles.btn("secondary", saving)} onClick={onClose} disabled={saving}>
            Batal
          </button>
          <button
            type="button"
            style={styles.btn("primary", saving)}
            onClick={handleSave}
            disabled={saving}
          >
            {saving ? "Menyimpan..." : "Simpan Lirik"}
          </button>
        </div>
      </div>
    </div>
  );
}
