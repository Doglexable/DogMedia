import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppSettingsSection } from "./settings-modal";

describe("AppSettingsSection", () => {

  it("renders preference switches without modal controls", () => {
    const markup = renderToStaticMarkup(
      <AppSettingsSection
        access={{ username: "alice", tier: 100 }}
      />
    );

    expect(markup).not.toContain('role="dialog"');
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
    expect(markup).not.toContain("Clear cache</span>");
  });

  it("renders audio equalizer content for the EQ section", () => {
    const markup = renderToStaticMarkup(
      <AppSettingsSection
        section="eq"
        access={{ username: "alice", tier: 100 }}
      />
    );

    expect(markup).toContain("profile-modal-eq-content");
    expect(markup).toContain("spotify-eq-footer-hint");
    expect(markup).toContain("Simpan ke akun");
  });
});
