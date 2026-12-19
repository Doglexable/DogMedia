import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buildAccountUpdatePayload, ProfileSettingsSection } from "./profile-modal";

describe("ProfileSettingsSection", () => {

  it("renders profile fields and actions without modal controls", () => {
    const markup = renderToStaticMarkup(
      <ProfileSettingsSection
        access={{ username: "alice", tier: 100, profile_picture: "fine" }}
      />
    );

    expect(markup).not.toContain('role="dialog"');
    expect(markup).not.toContain('class="profile-modal-settings-shortcut-btn"');
    expect(markup).not.toContain('class="settings-tab-label">EQ</span>');
    expect(markup).toContain('id="profile-username"');
    expect(markup).toContain('value="alice"');
    expect(markup).toContain("Profile picture</strong>");
    expect(markup).toContain("Avatar credits</summary>");
    expect(markup).toContain(">Save profile</button>");
    expect(markup).not.toContain(">Batal</button>");
    expect(markup).not.toContain("Clear cache</span>");
    expect(markup).toContain("profile-modal-logout-section");
    expect(markup).toContain(">Log out</span></button>");
  });

  it("shows the current username in the profile form", () => {
    const markup = renderToStaticMarkup(
      <ProfileSettingsSection
        access={{ username: "bob", tier: 0, profile_picture: "scared" }}
      />
    );

    expect(markup).toContain('value="bob"');
  });

  it("renders password controls on Security without bot tokens", () => {
    const markup = renderToStaticMarkup(
      <ProfileSettingsSection section="security" access={{ username: "bob", tier: 0 }} />
    );
    expect(markup).toContain(">Change password</button>");
    expect(markup).toContain('id="profile-current-password"');
    expect(markup).not.toContain("Bot stream tokens");
    expect(markup).not.toContain('id="profile-username"');
    expect(markup).not.toContain("Log out");
  });

  it("keeps profile and password drafts out of each other's requests", () => {
    const fields = {
      currentUsername: "alice", username: "alice-new", currentAvatar: "fine", avatar: "scared",
      password: "new-password-123", currentPassword: "old-password",
    };
    expect(buildAccountUpdatePayload({ ...fields, section: "profile" })).toEqual({
      username: "alice-new", profile_picture: "scared",
    });
    expect(buildAccountUpdatePayload({ ...fields, section: "security" })).toEqual({
      username: "alice", password: "new-password-123", currentPassword: "old-password",
    });
  });
});
