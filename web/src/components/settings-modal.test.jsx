import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SettingsModal } from "./settings-modal";

describe("SettingsModal", () => {
  it("renders nothing when isOpen is false", () => {
    const markup = renderToStaticMarkup(
      <SettingsModal isOpen={false} onClose={() => {}} access={{ username: "tester", tier: 0 }} />
    );
    expect(markup).toBe("");
  });

  it("renders settings modal with tabs, optional switches, and actions when isOpen is true", () => {
    const markup = renderToStaticMarkup(
      <SettingsModal
        isOpen={true}
        onClose={() => {}}
        access={{ username: "alice", tier: 100 }}
      />
    );

    expect(markup).toContain('role="dialog"');
    expect(markup).toContain('aria-modal="true"');
    expect(markup).toContain('id="settings-modal-title"');
    expect(markup).toContain("Settings</h2>");
    expect(markup).toContain('class="settings-tab-label">Preferences</span>');
    expect(markup).toContain('class="settings-tab-label">Audio Equalizer (EQ)</span>');
    expect(markup).toContain("Pengaturan Aplikasi &amp; Pemutaran</strong>");
    expect(markup).toContain("Autoplay media berikutnya</span>");
    expect(markup).toContain("Tampilkan terjemahan lirik</span>");
    expect(markup).toContain("Auto-scroll lirik sinkron</span>");
    expect(markup).toContain("Animasi bar audio visualizer</span>");
    expect(markup).toContain("Lanjutkan posisi pemutaran</span>");
    expect(markup).toContain("Pintasan keyboard</span>");
    expect(markup).toContain("Prioritaskan kualitas stream tinggi</span>");
    expect(markup).toContain("Sidebar navigasi ringkas</span>");
    expect(markup).toContain('class="settings-toggle-switch"');
    expect(markup).toContain('aria-label="Close settings"');
    expect(markup).toContain("Clear cache</span>");
    expect(markup).toContain("Dogmedia Web");
  });

  it("renders audio equalizer content when initialTab is eq", () => {
    const markup = renderToStaticMarkup(
      <SettingsModal
        isOpen={true}
        initialTab="eq"
        onClose={() => {}}
        access={{ username: "alice", tier: 100 }}
      />
    );

    expect(markup).toContain("profile-modal-eq-content");
    expect(markup).toContain("spotify-eq-footer-hint");
    expect(markup).toContain("Simpan ke akun");
  });
});
