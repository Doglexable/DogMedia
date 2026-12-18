import { useEffect, useState } from "react";
import { api } from "../../api";
import { useModalScrollLock } from "../../utils/modal-scroll-lock";

const modalStyles = {
  overlay: {
    position: "fixed",
    inset: 0,
    zIndex: 600,
    background: "var(--modal-overlay)",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    padding: 18,
  },
  modal: {
    width: "100%",
    maxWidth: 720,
    background: "var(--modal-bg)",
    color: "var(--modal-text)",
    borderRadius: 18,
    border: "1px solid var(--card-border)",
    boxShadow: "var(--modal-shadow)",
    overflow: "hidden",
    maxHeight: "calc(100dvh - 36px)",
    display: "flex",
    flexDirection: "column",
  },
  header: {
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 12,
    padding: "18px 20px",
    borderBottom: "1px solid var(--card-border)",
  },
  title: { margin: 0, fontSize: 18, fontWeight: 800 },
  subtitle: { margin: "4px 0 0", fontSize: 12, color: "var(--muted)" },
  close: {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    padding: "8px 12px",
    borderRadius: 10,
    border: "1px solid var(--card-border)",
    background: "var(--bg)",
    color: "var(--text)",
    cursor: "pointer",
    fontWeight: 700,
    fontSize: 13,
    fontFamily: "inherit",
  },
  body: { padding: 18, overflowY: "auto", overscrollBehavior: "contain", flex: "1 1 auto", minHeight: 0 },
  footer: {
    padding: "14px 20px",
    borderTop: "1px solid var(--card-border)",
    background: "color-mix(in srgb, var(--modal-bg) 95%, var(--card-bg))",
    display: "flex",
    gap: 10,
    justifyContent: "flex-end",
    alignItems: "center",
    flexShrink: 0,
  },
  fieldGroup: { marginBottom: 14 },
  label: {
    display: "block",
    fontSize: 12,
    fontWeight: 700,
    textTransform: "uppercase",
    letterSpacing: "0.07em",
    color: "var(--muted)",
    marginBottom: 6,
  },
  input: {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    boxSizing: "border-box",
    outline: "none",
    fontFamily: "inherit",
  },
  textarea: {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    boxSizing: "border-box",
    outline: "none",
    resize: "vertical",
    minHeight: 84,
    fontFamily: "inherit",
  },
  select: {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    boxSizing: "border-box",
    outline: "none",
    cursor: "pointer",
    fontFamily: "inherit",
  },
  fileInput: {
    width: "100%",
    padding: "10px 12px",
    border: "1px solid var(--card-border)",
    borderRadius: 10,
    background: "var(--bg)",
    color: "var(--text)",
    fontSize: 14,
    boxSizing: "border-box",
    cursor: "pointer",
    fontFamily: "inherit",
  },
  helpText: { marginTop: 6, fontSize: 11, color: "var(--muted)", lineHeight: 1.4 },
  actions: { display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 18 },
  button: (variant = "primary", disabled = false) => ({
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 40,
    boxSizing: "border-box",
    padding: "8px 14px",
    borderRadius: 10,
    background: variant === "primary" ? (disabled ? "var(--card-border)" : "var(--primary)") : (disabled ? "var(--bg)" : "var(--card-bg)"),
    color: variant === "primary" ? (disabled ? "var(--muted)" : "#fff") : (disabled ? "var(--muted)" : "var(--text)"),
    border: variant === "primary" ? "1px solid transparent" : "1px solid var(--card-border)",
    fontWeight: 700,
    fontSize: "var(--fs-sm)",
    cursor: disabled ? "not-allowed" : "pointer",
    opacity: disabled ? 0.7 : 1,
    fontFamily: "inherit",
  }),
  error: {
    padding: "10px 14px",
    borderRadius: 10,
    border: "1px solid var(--warning-border)",
    background: "var(--warning-bg)",
    color: "var(--warning-text)",
    fontSize: 13,
    marginBottom: 14,
  },
  spinner: {
    width: 14,
    height: 14,
    border: "2px solid rgba(255,255,255,0.4)",
    borderTopColor: "#fff",
    borderRadius: "50%",
    animation: "spin 0.7s linear infinite",
    display: "inline-block",
  },
};

export default function CategoryEditModal({ isOpen, category = null, categories = [], onClose, onSave }) {
  useModalScrollLock(isOpen);
  const isEditing = Boolean(category && category.id && !category.isChild && !category.isNew);

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [parentId, setParentId] = useState("");
  const [minAccessTier, setMinAccessTier] = useState("0");
  const [applyToChildren, setApplyToChildren] = useState(false);
  const [coverFile, setCoverFile] = useState(null);
  const [translateLang, setTranslateLang] = useState("id");
  const [translating, setTranslating] = useState(false);
  const [translateNotice, setTranslateNotice] = useState(null);

  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [lyricsForce, setLyricsForce] = useState(false);
  const [lyricsNotice, setLyricsNotice] = useState(null);

  const handleCategoryLyricsFetch = async () => {
    if (!category?.id || fetchingLyrics) return;
    setFetchingLyrics(true);
    setLyricsNotice(null);
    try {
      const res = await api(`/api/categories/${category.id}/lyrics/fetch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force: lyricsForce }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal mengambil lirik dari LRCLIB");
      }
      setLyricsNotice({
        type: "success",
        text: `Berhasil mengambil lirik untuk ${data.count || 0} dari ${data.total || 0} lagu${data.skipped ? ` (${data.skipped} sudah ada/dilewati)` : ""}!`,
      });
    } catch (err) {
      setLyricsNotice({ type: "error", text: err.message || "Gagal mengambil lirik" });
    } finally {
      setFetchingLyrics(false);
    }
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!isOpen) return;

    if (isEditing) {
      setName(category.name || "");
      setDescription(category.description || "");
      setParentId((category.stored_parent_id ?? category.parent_id) == null ? "" : String(category.stored_parent_id ?? category.parent_id));
      setMinAccessTier(category.min_access_tier != null ? String(category.min_access_tier) : "0");
    } else {
      const initialParentId = category?.parentId != null
        ? String(category.parentId)
        : category?.parent_id != null
          ? String(category.parent_id)
          : category?.id != null && category.isChild
            ? String(category.id)
            : "";
      const parent = initialParentId
        ? categories.find((c) => String(c.id) === String(initialParentId))
        : null;

      setName("");
      setDescription("");
      setParentId(initialParentId);
      setMinAccessTier(parent?.min_access_tier != null ? String(parent.min_access_tier) : "0");
    }

    setCoverFile(null);
    setApplyToChildren(false);
    setTranslateLang("id");
    setTranslating(false);
    setTranslateNotice(null);
    setError(null);
    setSaving(false);
  }, [category, categories, isEditing, isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (e) => {
      if (e.key === "Escape" && !saving) onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose, saving]);

  const handleCategoryTranslate = async () => {
    if (!category?.id || translating) return;
    setTranslating(true);
    setTranslateNotice(null);
    try {
      const res = await api(`/api/categories/${category.id}/translate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetLang: translateLang }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Gagal menerjemahkan");
      }
      const langName = translateLang === "id" ? "Bahasa Indonesia" : translateLang.toUpperCase();
      setTranslateNotice({
        type: "success",
        text: `Berhasil menerjemahkan ${data.count || 0} dari ${data.total || 0} item ke ${langName}!`,
      });
    } catch (err) {
      setTranslateNotice({ type: "error", text: err.message || "Gagal menerjemahkan" });
    } finally {
      setTranslating(false);
    }
  };

  if (!isOpen) return null;

  const parentCategory = parentId
    ? categories.find((c) => String(c.id) === String(parentId))
    : null;

  const handleParentChange = (nextParentId) => {
    setParentId(nextParentId);
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Category name is required.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await onSave({
        id: isEditing ? category.id : null,
        name: name.trim(),
        description: description.trim(),
        parentId: parentId ? Number.parseInt(parentId, 10) : null,
        minAccessTier: Number.parseInt(minAccessTier, 10) || 0,
        applyToChildren: isEditing && applyToChildren,
        coverFile,
      });
      onClose();
    } catch (err) {
      setError(err.message || "Failed to save category");
    } finally {
      setSaving(false);
    }
  };

  const title = isEditing
    ? "Edit Category"
    : parentId
      ? "Add Child Category"
      : "Add Category";

  const subtitle = isEditing
    ? `Update settings for ${category?.name || "the category"}.`
    : parentCategory
      ? `Create a nested category beneath ${parentCategory.path || parentCategory.name}.`
      : "Create a new root category for the tree.";

  return (
    <div className="admin-modal-overlay premium-modal-overlay" style={modalStyles.overlay} onClick={saving ? undefined : onClose}>
      <div
        className="admin-modal premium-modal"
        style={modalStyles.modal}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="admin-modal-header" style={modalStyles.header}>
          <div>
            <h2 style={modalStyles.title}>{title}</h2>
            <p style={modalStyles.subtitle}>{subtitle}</p>
          </div>
          <button type="button" style={modalStyles.close} disabled={saving} onClick={onClose}>
            Close
          </button>
        </div>

        <form
          onSubmit={handleSubmit}
          style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", minHeight: 0, overflow: "hidden" }}
        >
          <div className="admin-modal-body" style={modalStyles.body}>
            {error && <div style={modalStyles.error}>{error}</div>}

            <div style={modalStyles.fieldGroup}>
              <label style={modalStyles.label}>Name</label>
              <input
                style={modalStyles.input}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Music"
                disabled={saving}
              />
            </div>

            <div style={modalStyles.fieldGroup}>
              <label style={modalStyles.label}>
                Description <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0 }}>(optional)</span>
              </label>
              <textarea
                style={modalStyles.textarea}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="A short description for this branch..."
                disabled={saving}
              />
            </div>

            <div style={modalStyles.fieldGroup}>
              <label style={modalStyles.label}>Parent Category</label>
              <select
                style={modalStyles.select}
                value={parentId}
                onChange={(e) => handleParentChange(e.target.value)}
                disabled={saving}
              >
                <option value="">No parent (root)</option>
                {parentId && !categories.some((c) => String(c.id) === String(parentId)) && (
                  <option value={parentId}>Current restricted parent</option>
                )}
                {categories
                  .filter((c) => !isEditing || String(c.id) !== String(category?.id))
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.path || c.name}
                    </option>
                  ))}
              </select>
            </div>

            <div style={modalStyles.fieldGroup}>
              <label style={modalStyles.label}>Minimum Access Tier</label>
              <input
                type="number"
                min="0"
                style={modalStyles.input}
                value={minAccessTier}
                onChange={(e) => setMinAccessTier(e.target.value)}
                disabled={saving}
              />
              <p style={modalStyles.helpText}>
                Each folder controls access to its own contents. A child folder may be public even when its parent is restricted.
              </p>
              {isEditing && (
                <label style={{ display: "flex", alignItems: "center", gap: 9, marginTop: 12, cursor: saving ? "not-allowed" : "pointer", fontSize: 13, fontWeight: 600 }}>
                  <input
                    type="checkbox"
                    checked={applyToChildren}
                    onChange={(e) => setApplyToChildren(e.target.checked)}
                    disabled={saving}
                  />
                  Apply this tier to all child folders
                </label>
              )}
              {isEditing && (
                <p style={modalStyles.helpText}>When checked, this replaces the current tier of every nested child folder.</p>
              )}
            </div>

            <div style={modalStyles.fieldGroup}>
              <label style={modalStyles.label}>
                Folder Artwork <span style={{ fontWeight: 400, textTransform: "none", letterSpacing: 0 }}>(optional)</span>
              </label>
              <input
                type="file"
                accept="image/*"
                onChange={(e) => setCoverFile(e.target.files[0] || null)}
                style={modalStyles.fileInput}
                disabled={saving}
              />
              <p style={modalStyles.helpText}>Optionally attach artwork for this folder.</p>
            </div>

            {isEditing && (
              <>
                <div style={modalStyles.fieldGroup}>
                  <label style={modalStyles.label}>
                    Ambil Lirik LRCLIB di Folder Ini
                  </label>
                  <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                    <button
                      type="button"
                      onClick={handleCategoryLyricsFetch}
                      disabled={fetchingLyrics || saving}
                      style={{
                        ...modalStyles.button("secondary", fetchingLyrics || saving),
                        padding: "10px 16px",
                        fontWeight: 700,
                        cursor: fetchingLyrics || saving ? "not-allowed" : "pointer",
                      }}
                    >
                      {fetchingLyrics ? "Mengambil Lirik..." : "Ambil Lirik Semua Lagu"}
                    </button>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 13, color: "var(--muted)", cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={lyricsForce}
                        onChange={(e) => setLyricsForce(e.target.checked)}
                        disabled={fetchingLyrics || saving}
                      />
                      <span>Timpa lirik yang sudah ada</span>
                    </label>
                  </div>
                  {lyricsNotice && (
                    <p
                      style={{
                        ...modalStyles.helpText,
                        color: lyricsNotice.type === "error" ? "var(--danger)" : "var(--signal)",
                        fontWeight: 700,
                        marginTop: 8,
                      }}
                    >
                      {lyricsNotice.text}
                    </p>
                  )}
                  <p style={modalStyles.helpText}>
                    Mengambil dan menyimpan otomatis lirik berwaktu dari LRCLIB.net untuk seluruh lagu di folder &quot;{category?.name}&quot;.
                  </p>
                </div>

                <div style={modalStyles.fieldGroup}>
                  <label style={modalStyles.label}>
                    Terjemahkan Lirik &amp; Subtitle di Folder Ini
                  </label>
                <div style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap", marginTop: 4 }}>
                  <select
                    value={translateLang}
                    onChange={(e) => setTranslateLang(e.target.value)}
                    style={{ ...modalStyles.select, width: "auto", minWidth: 200, flex: "1 1 200px" }}
                    disabled={translating || saving}
                  >
                    <option value="id">Bahasa Indonesia (Default)</option>
                    <option value="en">English</option>
                    <option value="ja">Japanese</option>
                    <option value="ko">Korean</option>
                    <option value="es">Spanish</option>
                    <option value="fr">French</option>
                  </select>
                  <button
                    type="button"
                    onClick={handleCategoryTranslate}
                    disabled={translating || saving}
                    style={{
                      ...modalStyles.button("secondary", translating || saving),
                      padding: "10px 16px",
                      fontWeight: 700,
                      cursor: translating || saving ? "not-allowed" : "pointer",
                    }}
                  >
                    {translating ? "Menerjemahkan..." : "Terjemahkan Semua"}
                  </button>
                </div>
                {translateNotice && (
                  <p
                    style={{
                      ...modalStyles.helpText,
                      color: translateNotice.type === "error" ? "var(--danger)" : "var(--signal)",
                      fontWeight: 700,
                      marginTop: 8,
                    }}
                  >
                    {translateNotice.text}
                  </p>
                )}
                <p style={modalStyles.helpText}>
                  Menerjemahkan otomatis semua lirik lagu atau subtitle di folder &quot;{category?.name}&quot; ke bahasa terpilih (default: Bahasa Indonesia).
                </p>
              </div>
            </>
          )}

          </div>

          <div className="admin-modal-footer" style={modalStyles.footer}>
            <button
              type="button"
              style={modalStyles.button("secondary", saving)}
              disabled={saving}
              onClick={onClose}
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              style={modalStyles.button("primary", saving)}
            >
              {saving && <span style={modalStyles.spinner} />}
              {saving ? "Saving..." : isEditing ? "Save Changes" : "Create Category"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
