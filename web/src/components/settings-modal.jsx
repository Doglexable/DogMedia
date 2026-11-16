import { useEffect, useState, useCallback } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faGear } from "@fortawesome/free-solid-svg-icons/faGear";
import { faSliders } from "@fortawesome/free-solid-svg-icons/faSliders";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons/faRotateRight";
import { api } from "../api";
import { APP_VERSION_LABEL } from "../version";
import { SpotifyEqualizer } from "./global-player/spotify-equalizer";
import {
  EQ_BANDS,
  GAIN_MIN,
  GAIN_MAX,
  EQ_PRESETS,
  readStoredGains,
  readStoredEnabled,
  readStoredTargetDb,
  detectPreset,
  dispatchEqUpdate,
  calculateTargetShift,
} from "./global-player/use-equalizer";
import { SETTINGS_KEYS, getAppSetting, setAppSetting } from "../utils/settings";

const SETTINGS_TABS = [
  { id: "options", label: "Preferences", icon: faGear },
  { id: "eq", label: "Audio Equalizer (EQ)", icon: faSliders },
];

const OPTIONAL_SETTINGS_CONFIG = [
  {
    key: SETTINGS_KEYS.AUTOPLAY_NEXT,
    title: "Autoplay media berikutnya",
    desc: "Otomatis putar media berikutnya saat trek atau episode saat ini selesai.",
  },
  {
    key: SETTINGS_KEYS.SHOW_LYRICS_TRANSLATION,
    title: "Tampilkan terjemahan lirik",
    desc: "Tampilkan teks terjemahan bilingual di bawah lirik utama pada audio yang diterjemahkan.",
  },
  {
    key: SETTINGS_KEYS.AUTOSCROLL_LYRICS,
    title: "Auto-scroll lirik sinkron",
    desc: "Gulir otomatis baris lirik aktif ke tengah layar selama pemutaran audio.",
  },
  {
    key: SETTINGS_KEYS.ANIMATED_BARS,
    title: "Animasi bar audio visualizer",
    desc: "Tampilkan grafik visualizer equalizer bergerak di indikator Now Playing.",
  },
  {
    key: SETTINGS_KEYS.AUTO_RESUME,
    title: "Lanjutkan posisi pemutaran",
    desc: "Simpan dan lanjutkan pemutaran dari posisi menit terakhir saat membuka media.",
  },
  {
    key: SETTINGS_KEYS.KEYBOARD_SHORTCUTS,
    title: "Pintasan keyboard",
    desc: "Gunakan spasi untuk putar/jeda dan panah kiri/kanan untuk navigasi durasi.",
  },
  {
    key: SETTINGS_KEYS.HIGH_QUALITY,
    title: "Prioritaskan kualitas stream tinggi",
    desc: "Gunakan bitrate dan resolusi maksimal yang tersedia untuk audio dan video.",
  },
  {
    key: SETTINGS_KEYS.COMPACT_SIDEBAR,
    title: "Sidebar navigasi ringkas",
    desc: "Gunakan tata letak menu samping yang lebih ringkas pada layar lebar.",
  },
];

export function SettingsModal({ isOpen, onClose, access, initialTab = "options" }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const userEqSettings = access?.user?.eq_settings || access?.eq_settings;

  const [toggles, setToggles] = useState(() => {
    const initial = {};
    for (const opt of OPTIONAL_SETTINGS_CONFIG) {
      initial[opt.key] = getAppSetting(opt.key);
    }
    return initial;
  });

  const [eqEnabled, setEqEnabled] = useState(() => {
    if (typeof userEqSettings?.enabled === "boolean") return userEqSettings.enabled;
    return readStoredEnabled();
  });
  const [eqGains, setEqGains] = useState(() => {
    if (Array.isArray(userEqSettings?.gains) && userEqSettings.gains.length === 10) return userEqSettings.gains.slice();
    return readStoredGains() ?? EQ_PRESETS.flat.gains.slice();
  });
  const [eqTargetDb, setEqTargetDb] = useState(() => {
    if (typeof userEqSettings?.targetDb === "number") return userEqSettings.targetDb;
    return readStoredTargetDb();
  });
  const [eqDirty, setEqDirty] = useState(false);
  const [savingEq, setSavingEq] = useState(false);
  const [eqSaveNotice, setEqSaveNotice] = useState(null);
  const [clearingCache, setClearingCache] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setEqDirty(false);
      setEqSaveNotice(null);
      setClearingCache(false);
      const current = {};
      for (const opt of OPTIONAL_SETTINGS_CONFIG) {
        current[opt.key] = getAppSetting(opt.key);
      }
      setToggles(current);
      if (userEqSettings) {
        if (typeof userEqSettings.enabled === "boolean") setEqEnabled(userEqSettings.enabled);
        if (Array.isArray(userEqSettings.gains) && userEqSettings.gains.length === 10) setEqGains(userEqSettings.gains.slice());
        if (typeof userEqSettings.targetDb === "number") setEqTargetDb(userEqSettings.targetDb);
      }
    }
  }, [isOpen, initialTab, userEqSettings]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const handleToggleSetting = (key) => {
    const nextVal = !toggles[key];
    setToggles((prev) => ({ ...prev, [key]: nextVal }));
    setAppSetting(key, nextVal);
    if (key === SETTINGS_KEYS.HIGH_QUALITY) {
      try {
        window.localStorage.setItem("pfs:media-quality", nextVal ? "high" : "med");
      } catch {}
    }
  };

  const handleSetEqGain = useCallback((idx, val) => {
    const clamped = Math.min(GAIN_MAX, Math.max(GAIN_MIN, Number(val)));
    setEqGains((prev) => {
      const next = prev.slice();
      next[idx] = clamped;
      try { window.localStorage.setItem("pfs:eq-gains", JSON.stringify(next)); } catch {}
      dispatchEqUpdate({ gains: next });
      return next;
    });
    setEqDirty(true);
  }, []);

  const handleSetEqGains = useCallback((nextGains) => {
    if (!Array.isArray(nextGains)) return;
    const clamped = nextGains.map((g) => Math.min(GAIN_MAX, Math.max(GAIN_MIN, Number(g) || 0)));
    setEqGains(clamped);
    try { window.localStorage.setItem("pfs:eq-gains", JSON.stringify(clamped)); } catch {}
    dispatchEqUpdate({ gains: clamped });
    setEqDirty(true);
  }, []);

  const handleSetEqPreset = useCallback((key) => {
    const preset = EQ_PRESETS[key];
    if (!preset) return;
    const next = preset.gains.slice();
    setEqGains(next);
    try { window.localStorage.setItem("pfs:eq-gains", JSON.stringify(next)); } catch {}
    dispatchEqUpdate({ gains: next, preset: key });
    setEqDirty(true);
  }, []);

  const handleSetEqEnabled = useCallback((enabled) => {
    setEqEnabled(enabled);
    try { window.localStorage.setItem("pfs:eq-enabled", String(enabled)); } catch {}
    dispatchEqUpdate({ enabled });
    setEqDirty(true);
  }, []);

  const handleToggleEqEnabled = useCallback(() => {
    handleSetEqEnabled(!eqEnabled);
  }, [eqEnabled, handleSetEqEnabled]);

  const handleSetEqTargetDb = useCallback((db) => {
    const clamped = Math.min(GAIN_MAX, Math.max(GAIN_MIN, Math.round(Number(db) * 2) / 2));
    setEqTargetDb(clamped);
    try { window.localStorage.setItem("pfs:eq-target-db", String(clamped)); } catch {}
    dispatchEqUpdate({ targetDb: clamped });
    setEqDirty(true);
  }, []);

  const handleAdjustEqToTarget = useCallback((target) => {
    const db = target !== undefined ? Number(target) : eqTargetDb;
    const clamped = Math.min(GAIN_MAX, Math.max(GAIN_MIN, Math.round(db * 2) / 2));
    const next = calculateTargetShift(eqGains, clamped, GAIN_MIN, GAIN_MAX);
    setEqGains(next);
    try { window.localStorage.setItem("pfs:eq-gains", JSON.stringify(next)); } catch {}
    if (!eqEnabled) {
      setEqEnabled(true);
      try { window.localStorage.setItem("pfs:eq-enabled", "true"); } catch {}
      dispatchEqUpdate({ gains: next, enabled: true });
    } else {
      dispatchEqUpdate({ gains: next });
    }
    setEqDirty(true);
    return next;
  }, [eqGains, eqTargetDb, eqEnabled]);

  const handleSaveEqToProfile = async () => {
    if (!access?.username) return;
    setSavingEq(true);
    setEqSaveNotice(null);
    try {
      const payload = {
        eq_settings: {
          enabled: eqEnabled,
          preset: detectPreset(eqGains),
          gains: eqGains,
          targetDb: eqTargetDb,
        },
      };
      const response = await api("/api/auth/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) {
        throw new Error("Gagal menyimpan preset EQ ke akun.");
      }
      setEqDirty(false);
      setEqSaveNotice({ type: "success", text: "Preset EQ berhasil disimpan ke akun!" });
    } catch (err) {
      setEqSaveNotice({ type: "error", text: err.message || "Gagal menyimpan EQ." });
    } finally {
      setSavingEq(false);
    }
  };

  const handleClearCache = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    try {
      if ("caches" in window) {
        const keys = await window.caches.keys();
        await Promise.all(keys.map((k) => window.caches.delete(k)));
      }
      const keepKeys = new Set(["pfs:session-token", "theme"]);
      const toRemove = [];
      for (let i = 0; i < window.localStorage.length; i++) {
        const k = window.localStorage.key(i);
        if (k && !keepKeys.has(k)) toRemove.push(k);
      }
      toRemove.forEach((k) => window.localStorage.removeItem(k));
      window.sessionStorage?.clear();
    } catch {}
    window.location.reload();
  };

  if (!isOpen) return null;

  return (
    <div
      className="profile-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="profile-modal settings-modal">
        <div className="profile-modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <FontAwesomeIcon icon={faGear} style={{ color: "var(--primary)", fontSize: "1.2rem" }} />
            <h2 id="settings-modal-title" className="profile-modal-title" style={{ margin: 0 }}>
              Settings
            </h2>
          </div>
          <button
            type="button"
            className="profile-modal-close"
            aria-label="Close settings"
            onClick={onClose}
          >
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </div>

        <div className="profile-modal-body">
          <div className="settings-tabs profile-modal-tabs" role="tablist">
            {SETTINGS_TABS.map((t) => {
              const isSelected = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`settings-tab-btn ${isSelected ? "settings-tab-btn--active" : ""}`}
                  onClick={() => setActiveTab(t.id)}
                >
                  <FontAwesomeIcon icon={t.icon} />
                  <span className="settings-tab-label">{t.label}</span>
                </button>
              );
            })}
          </div>

          {activeTab === "options" && (
            <div className="profile-modal-tab-content">
              <div className="profile-modal-section-group" style={{ gap: 10 }}>
                <div className="profile-modal-section-title">
                  <strong>Pengaturan Aplikasi &amp; Pemutaran</strong>
                  <small className="profile-modal-collapsible-subtitle">
                    Konfigurasikan preferensi opsional untuk menyesuaikan pengalaman Anda.
                  </small>
                </div>

                <div className="settings-options-list">
                  {OPTIONAL_SETTINGS_CONFIG.map((opt) => {
                    const isChecked = Boolean(toggles[opt.key]);
                    return (
                      <div key={opt.key} className="settings-option-item">
                        <div className="settings-option-info">
                          <span className="settings-option-label">{opt.title}</span>
                          <span className="settings-option-desc">{opt.desc}</span>
                        </div>
                        <label className="settings-toggle-switch">
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => handleToggleSetting(opt.key)}
                            aria-label={opt.title}
                          />
                          <span className="settings-toggle-slider" />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeTab === "eq" && (
            <div className="profile-modal-tab-content profile-modal-eq-tab">
              <div
                className="profile-modal-section-title"
                style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}
              >
                <div>
                  <strong>Audio Equalizer (EQ)</strong>
                  <small className="profile-modal-collapsible-subtitle" style={{ display: "block" }}>
                    {eqEnabled
                      ? `Active • ${EQ_PRESETS[detectPreset(eqGains)]?.label || "Custom"}`
                      : "Disabled"}
                  </small>
                </div>
                <button
                  type="button"
                  className={`profile-modal-eq-toggle-btn${eqEnabled ? " profile-modal-eq-toggle-btn--active" : ""}`}
                  onClick={handleToggleEqEnabled}
                >
                  {eqEnabled ? "Enabled" : "Disabled"}
                </button>
              </div>

              <div className="profile-modal-eq-content">
                <SpotifyEqualizer
                  gains={eqGains}
                  eqBands={EQ_BANDS}
                  preset={detectPreset(eqGains)}
                  eqEnabled={eqEnabled}
                  gainMin={GAIN_MIN}
                  gainMax={GAIN_MAX}
                  targetDb={eqTargetDb}
                  onSetGain={handleSetEqGain}
                  onSetGains={handleSetEqGains}
                  onSetPreset={handleSetEqPreset}
                  onSetEnabled={handleSetEqEnabled}
                  onSetTargetDb={handleSetEqTargetDb}
                  onAdjustToTarget={handleAdjustEqToTarget}
                />
              </div>

              {access?.username && (
                <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 12, marginTop: 8 }}>
                  {eqSaveNotice && (
                    <span
                      style={{
                        fontSize: "0.8rem",
                        color: eqSaveNotice.type === "error" ? "var(--danger)" : "var(--signal)",
                        fontWeight: 600,
                      }}
                    >
                      {eqSaveNotice.text}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={handleSaveEqToProfile}
                    disabled={savingEq || !eqDirty}
                    className="profile-modal-btn profile-modal-btn-primary"
                    style={{ padding: "6px 14px", fontSize: "0.8rem" }}
                  >
                    {savingEq ? "Menyimpan…" : "Simpan EQ ke Akun"}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="profile-modal-footer">
          <div className="profile-modal-actions">
            <button
              type="button"
              onClick={onClose}
              className="profile-modal-btn profile-modal-btn-secondary"
            >
              Tutup
            </button>
          </div>

          <div className="profile-modal-divider" />

          <div className="profile-modal-utility-section">
            <span className="profile-modal-app-version">Dogmedia Web {APP_VERSION_LABEL}</span>
            <button
              type="button"
              className="profile-modal-clear-cache-btn"
              title="Clear cached app data and reload"
              onClick={handleClearCache}
              disabled={clearingCache}
            >
              <FontAwesomeIcon icon={faRotateRight} spin={clearingCache} />
              <span>{clearingCache ? "Clearing…" : "Clear cache"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default SettingsModal;
