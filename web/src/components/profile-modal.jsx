import { useEffect, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faRightFromBracket } from "@fortawesome/free-solid-svg-icons/faRightFromBracket";
import { faCheck } from "@fortawesome/free-solid-svg-icons/faCheck";
import { api, profilePictureUrl } from "../api";

export function buildAccountUpdatePayload({ section, currentUsername, username, currentAvatar, avatar, password, currentPassword }) {
  if (section === "security") {
    return { username: currentUsername, password, currentPassword };
  }
  return {
    username: username.trim(),
    ...(avatar !== currentAvatar ? { profile_picture: avatar } : {}),
  };
}

export function ProfileSettingsSection({ access, section = "profile", onDirtyChange }) {
  const currentUsername = access?.username || "";
  const currentAvatar = access?.profile_picture || access?.user?.profile_picture || "fine";
  const [username, setUsername] = useState(currentUsername);
  const [avatar, setAvatar] = useState(currentAvatar);
  const [availableAvatars, setAvailableAvatars] = useState([]);
  const [creditsText, setCreditsText] = useState("");
  const [password, setPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    setUsername(currentUsername);
    setAvatar(currentAvatar);
    setError("");
    setSuccess("");
  }, [currentUsername, currentAvatar]);

  useEffect(() => {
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
  }, []);

  const profileHasChanges = username.trim() !== currentUsername || avatar !== currentAvatar;
  const securityHasChanges = password.length > 0;
  useEffect(() => { onDirtyChange?.(profileHasChanges || securityHasChanges); }, [profileHasChanges, securityHasChanges, onDirtyChange]);

  useEffect(() => {
    setError("");
    setSuccess("");
  }, [section]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    setSuccess("");

    const savingSecurity = section === "security";
    if (!(savingSecurity ? securityHasChanges : profileHasChanges)) {
      setError("No changes requested.");
      return;
    }

    if (savingSecurity && password.length < 12) {
      setError("New password must be at least 12 characters.");
      return;
    }

    if (savingSecurity && !currentPassword) {
      setError("Enter your current password to verify this change.");
      return;
    }

    setSubmitting(true);
    try {
      const payload = buildAccountUpdatePayload({
        section, currentUsername, username, currentAvatar, avatar, password, currentPassword,
      });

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

      setSuccess(savingSecurity ? "Password changed successfully." : "Profile updated successfully.");
      if (savingSecurity) {
        setPassword("");
        setCurrentPassword("");
      }
    } catch (err) {
      setError(err.message || "Failed to update profile.");
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = () => {
    access?.logout?.();
  };

  return (
    <div className="settings-page-inline">
      <div className="settings-page-pane">

        <form onSubmit={handleSubmit} className="profile-modal-form-wrapper">
          <div className="profile-modal-body">
          <div className="profile-modal-form">
            {section === "profile" && (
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
                    3–40 characters: letters, numbers, dots, underscores, or hyphens.
                  </small>
                </div>

                <div className="profile-modal-section-group">
                  <div className="profile-modal-section-title">
                    <strong>Profile picture</strong>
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

                  <details className="profile-modal-credits">
                    <summary>Avatar credits</summary>
                    <pre className="profile-modal-credits-raw">{creditsText || "Community avatar artwork credits."}</pre>
                  </details>
                </div>
              </div>
            )}

            {section === "security" && (
              <div className="profile-modal-tab-content">
                <div className="profile-modal-field">
                  <label htmlFor="profile-current-password" className="profile-modal-label">
                    Current password
                  </label>
                  <input
                    id="profile-current-password"
                    type="password"
                    className="profile-modal-input"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    disabled={submitting}
                  />
                </div>

                <div className="profile-modal-field">
                  <label htmlFor="profile-password" className="profile-modal-label">
                    New password
                  </label>
                  <input
                    id="profile-password"
                    type="password"
                    className="profile-modal-input"
                    autoComplete="new-password"
                    minLength={12}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={submitting}
                  />
                  <small className="profile-modal-help">
                    Use at least 12 characters.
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
              disabled={submitting || !(section === "security" ? securityHasChanges : profileHasChanges)}
              className="profile-modal-btn profile-modal-btn-primary"
            >
              {submitting ? "Saving…" : section === "security" ? "Change password" : "Save profile"}
            </button>
          </div>

          {section === "profile" && (
            <>
              <div className="profile-modal-divider" />
              <div className="profile-modal-logout-section">
                <button
                  type="button"
                  className="profile-modal-logout-btn"
                  onClick={handleLogout}
                  disabled={submitting}
                >
                  <FontAwesomeIcon icon={faRightFromBracket} />
                  <span>Log out</span>
                </button>
              </div>
            </>
          )}
        </div>
      </form>
    </div>
  </div>
);
}

export default ProfileSettingsSection;
