import { useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faCircleUser } from "@fortawesome/free-solid-svg-icons/faCircleUser";
import { faLock } from "@fortawesome/free-solid-svg-icons/faLock";
import { faRightFromBracket } from "@fortawesome/free-solid-svg-icons/faRightFromBracket";
import { faGear } from "@fortawesome/free-solid-svg-icons/faGear";
import { faXmark } from "@fortawesome/free-solid-svg-icons/faXmark";
import { faCheck } from "@fortawesome/free-solid-svg-icons/faCheck";
import { faRotateRight } from "@fortawesome/free-solid-svg-icons/faRotateRight";
import { faStar } from "@fortawesome/free-solid-svg-icons/faStar";
import { api, profilePictureUrl } from "../api";
import { APP_VERSION_LABEL } from "../version";

const PROFILE_TABS = [
  { id: "profile",  label: "Profile",  icon: faCircleUser },
  { id: "security", label: "Security", icon: faLock },
];

export function ProfileModal({ isOpen, onClose, access, onOpenSettings }) {
  const currentUsername = access?.username || "";
  const currentAvatar = access?.profile_picture || access?.user?.profile_picture || "fine";
  const tier = access?.tier ?? 0;
  const [activeTab, setActiveTab] = useState("profile");
  const [username, setUsername] = useState(currentUsername);
  const [avatar, setAvatar] = useState(currentAvatar);
  const [availableAvatars, setAvailableAvatars] = useState([]);
  const [creditsText, setCreditsText] = useState("");
  const [showCreditsRaw, setShowCreditsRaw] = useState(false);
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (isOpen) {
      setUsername(currentUsername);
      setAvatar(currentAvatar);
      setPassword("");
      setCurrentPassword("");
      setError("");
      setSuccess("");
      setActiveTab("profile");
      setShowCreditsRaw(false);
      setClearingCache(false);
    }
  }, [isOpen, currentUsername, currentAvatar]);

  const handleClearCache = async () => {
    if (clearingCache) return;
    setClearingCache(true);
    try {
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        for (const reg of registrations) await reg.unregister();
      }
      if (typeof window !== "undefined" && "caches" in window) {
        const keys = await caches.keys();
        for (const key of keys) await caches.delete(key);
      }
    } finally {
      if (typeof window !== "undefined") {
        window.location.reload();
      }
    }
  };

  useEffect(() => {
    if (!isOpen) return;
    api("/api/profile-pictures")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (Array.isArray(data?.pictures)) {
          setAvailableAvatars(data.pictures);
        }
      })
      .catch(() => {});

    api("/api/profile-pictures/credits")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.credits) {
          setCreditsText(data.credits);
        }
      })
      .catch(() => {});
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, submitting, onClose]);

  if (!isOpen) return null;

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");

    const hasNewUsername = username.trim() !== currentUsername;
    const hasNewPassword = password.length > 0;
    const hasNewAvatar = avatar !== currentAvatar;

    if (!hasNewUsername && !hasNewPassword && !hasNewAvatar) {
      setError("No changes requested.");
      return;
    }

    if (hasNewPassword && password.length < 12) {
      setError("New password must be at least 12 characters.");
      return;
    }

    if (hasNewPassword && !currentPassword) {
      setError("Enter your current password to verify this change.");
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        username: username.trim(),
      };
      if (hasNewAvatar) {
        payload.profile_picture = avatar;
      }
      if (hasNewPassword) {
        payload.password = password;
        payload.currentPassword = currentPassword;
      } else if (currentPassword) {
        payload.currentPassword = currentPassword;
      }

      const response = await api("/api/auth/profile", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(data?.error || "Failed to update profile.");
      }

      if (data?.user) {
        access?.updateUser?.(data.user);
      }

      setSuccess("Profile updated successfully!");
      setPassword("");
      setCurrentPassword("");
    } catch (err) {
      setError(err.message || "Failed to update profile.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    onClose();
    access?.logout?.();
  };

  const activeAvatarName = availableAvatars.find((p) => p.id === avatar)?.name || avatar;

  return (
    <div
      className="profile-modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="profile-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div className="profile-modal">
        <div className="profile-modal-header">
          <h2 id="profile-modal-title" className="profile-modal-title">
            Profile
          </h2>
          <button
            type="button"
            className="profile-modal-close"
            aria-label="Close profile"
            disabled={submitting}
            onClick={onClose}
          >
            <FontAwesomeIcon icon={faXmark} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="profile-modal-form-wrapper">
          <div className="profile-modal-body">
            <div className={`profile-modal-user-card ${tier >= 100 ? "profile-modal-user-card--admin" : ""}`}>
            <span className={`profile-modal-user-avatar ${tier >= 100 ? "profile-modal-user-avatar--admin" : ""}`}>
              <img
                src={profilePictureUrl(avatar, "l")}
                alt={currentUsername}
                className="profile-modal-avatar-preview-img"
                onError={(e) => {
                  e.currentTarget.style.display = "none";
                  if (e.currentTarget.nextSibling) e.currentTarget.nextSibling.style.display = "flex";
                }}
              />
              <FontAwesomeIcon icon={faCircleUser} style={{ display: "none" }} />
              {tier >= 100 && (
                <span className="profile-modal-avatar-admin-badge" title="Administrator" aria-hidden="true">
                  <FontAwesomeIcon icon={faStar} />
                </span>
              )}
            </span>
            <div className="profile-modal-user-details">
              <div className="profile-modal-name-row">
                <strong className="profile-modal-username">{currentUsername || "User"}</strong>
                {tier >= 100 && (
                  <span className="profile-modal-username-sparkle" title="Administrator" aria-hidden="true">
                    ✦
                  </span>
                )}
              </div>
              <span className={`profile-modal-role-pill ${tier >= 100 ? "profile-modal-role-pill--admin" : "profile-modal-role-pill--user"}`}>
                {tier >= 100 ? (
                  <>
                    <FontAwesomeIcon icon={faStar} className="profile-modal-role-icon" /> Administrator
                  </>
                ) : (
                  "Standard User"
                )}
              </span>
            </div>
          </div>

          <div className="settings-tabs profile-modal-tabs" role="tablist">
            {PROFILE_TABS.map((t) => {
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

          <div style={{ display: "flex", justifyContent: "flex-end", margin: "-6px 0 14px" }}>
            <button
              type="button"
              className="profile-modal-settings-shortcut-btn"
              title="Open Settings & Audio Equalizer"
              onClick={() => {
                onClose();
                onOpenSettings?.();
              }}
            >
              <FontAwesomeIcon icon={faGear} />
              <span>Pengaturan &amp; EQ Audio</span>
            </button>
          </div>

          <div className="profile-modal-form">
            {activeTab === "profile" && (
              <div className="profile-modal-tab-content">
                <div className="profile-modal-field">
                  <label htmlFor="profile-username" className="profile-modal-label">
                    Username
                  </label>
                  <input
                    id="profile-username"
                    type="text"
                    className="profile-modal-input"
                    autoComplete="username"
                    required
                    minLength={3}
                    maxLength={40}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    disabled={submitting}
                  />
                  <small className="profile-modal-help">
                    3–40 characters (letters, numbers, dots, underscores, hyphens).
                  </small>
                </div>

                {/* Profile Picture & Credits */}
                <div className="profile-modal-section-group">
                  <div className="profile-modal-section-title">
                    <strong>Profile Picture &amp; Credits</strong>
                    <small className="profile-modal-collapsible-subtitle">
                      Active: {activeAvatarName}
                    </small>
                  </div>

                  <div
                    className="profile-modal-avatar-picker"
                    role="radiogroup"
                    aria-label="Choose profile picture"
                  >
                    {availableAvatars.map((pic) => {
                      const isSelected = pic.id === avatar;
                      return (
                        <button
                          key={pic.id}
                          type="button"
                          role="radio"
                          aria-checked={isSelected}
                          title={pic.name}
                          className={`profile-modal-avatar-choice${isSelected ? " profile-modal-avatar-choice--selected" : ""}`}
                          onClick={() => setAvatar(pic.id)}
                          disabled={submitting}
                        >
                          <img
                            src={profilePictureUrl(pic.id, "s")}
                            alt={pic.name}
                            loading="lazy"
                          />
                        </button>
                      );
                    })}
                  </div>

                  {/* Credits Section */}
                  <div className="profile-modal-credits">
                    <div className="profile-modal-credits-header">
                      <strong>Expedition 33 Emotes Credits</strong>
                      {creditsText && (
                        <button
                          type="button"
                          className="profile-modal-credits-toggle"
                          onClick={() => setShowCreditsRaw((v) => !v)}
                        >
                          {showCreditsRaw ? "Hide CREDITS.txt" : "View CREDITS.txt"}
                        </button>
                      )}
                    </div>
                    <p className="profile-modal-credits-desc">
                      Official community emotes by talented artists:
                    </p>
                    <ul className="profile-modal-credits-list">
                      <li>
                        <a
                          href="https://x.com/comickergirl"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          comickergirl (Sarah Leuver)
                        </a>
                      </li>
                      <li>
                        <a
                          href="https://x.com/bugyakis"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          Bugyakis
                        </a>
                      </li>
                      <li>
                        <a
                          href="https://x.com/IrunoArt"
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          IrunoArt
                        </a>
                      </li>
                    </ul>
                    {showCreditsRaw && creditsText && (
                      <pre className="profile-modal-credits-raw">{creditsText}</pre>
                    )}
                  </div>
                </div>
              </div>
            )}

            {activeTab === "security" && (
              <div className="profile-modal-tab-content">
                <div className="profile-modal-section-title">
                  <strong>Change Password</strong>
                  <small className="profile-modal-collapsible-subtitle">
                    {password ? "New password entered" : "Leave blank to keep current password"}
                  </small>
                </div>

                <div className="profile-modal-field">
                  <label htmlFor="profile-password" className="profile-modal-label">
                    New Password
                  </label>
                  <input
                    id="profile-password"
                    type="password"
                    className="profile-modal-input"
                    autoComplete="new-password"
                    placeholder="Enter new password"
                    minLength={12}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting}
                  />
                  <small className="profile-modal-help">
                    Minimum 12 characters if updating password.
                  </small>
                </div>

                <div className="profile-modal-field">
                  <label htmlFor="profile-current-password" className="profile-modal-label">
                    Current Password
                  </label>
                  <input
                    id="profile-current-password"
                    type="password"
                    className="profile-modal-input"
                    autoComplete="current-password"
                    placeholder="Required to confirm password change"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={submitting}
                  />
                  <small className="profile-modal-help">
                    Required when changing password.
                  </small>
                </div>
              </div>
            )}


            {error && (
              <div role="alert" className="profile-modal-alert profile-modal-alert-error">
                {error}
              </div>
            )}

            {success && (
              <div role="status" className="profile-modal-alert profile-modal-alert-success">
                <FontAwesomeIcon icon={faCheck} /> {success}
              </div>
            )}
          </div>
        </div>

        <div className="profile-modal-footer">
          <div className="profile-modal-actions">
            <button
              type="submit"
              disabled={submitting}
              className="profile-modal-btn profile-modal-btn-primary"
            >
              {submitting ? "Updating…" : "Update user"}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="profile-modal-btn profile-modal-btn-secondary"
            >
              Batal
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
              disabled={submitting || clearingCache}
            >
              <FontAwesomeIcon icon={faRotateRight} spin={clearingCache} />
              <span>{clearingCache ? "Clearing…" : "Clear cache"}</span>
            </button>
          </div>

          <div className="profile-modal-divider" />

          <div className="profile-modal-logout-section">
            <button
              type="button"
              className="profile-modal-logout-btn"
              onClick={handleLogout}
              disabled={submitting || clearingCache}
            >
              <FontAwesomeIcon icon={faRightFromBracket} />
              <span>Log out</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  </div>
);
}

export default ProfileModal;
