import { renderToStaticMarkup } from "react-dom/server";
import { createMemoryRouter, RouterProvider } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { AccessContext } from "../access-context";
import Settings from "./Settings";

function renderSettings(section) {
  const router = createMemoryRouter([{ path: "/settings/:section", element: <AccessContext.Provider value={{ username: "tester", tier: 0 }}><Settings /></AccessContext.Provider> }], { initialEntries: [`/settings/${section}`] });
  return renderToStaticMarkup(<RouterProvider router={router} />);
}

describe("web settings page", () => {
  it("shows separate account and app menu links without modal semantics", () => {
    const markup = renderSettings("profile");
    expect(markup).toContain('aria-label="Settings menu"');
    expect(markup).toContain('href="/settings/profile"');
    expect(markup).toContain('href="/settings/security"');
    expect(markup).toContain('href="/settings/bot-tokens"');
    expect(markup).toContain('href="/settings/preferences"');
    expect(markup).toContain('href="/settings/equalizer"');
    expect(markup).toContain('aria-current="page"');
    expect(markup).toContain('id="profile-username"');
    expect(markup).not.toContain('role="dialog"');
  });

  it("opens the security form and EQ on direct routes", () => {
    const security = renderSettings("security");
    expect(security).toContain('id="profile-current-password"');
    expect(security).not.toContain('id="stream-token-name"');
    expect(renderSettings("equalizer")).toContain("Simpan ke akun");
  });

  it("opens Bot Tokens on its own route", () => {
    const markup = renderSettings("bot-tokens");
    expect(markup).toContain('aria-label="Bot stream tokens"');
    expect(markup).toContain('id="stream-token-name"');
    expect(markup).not.toContain('id="profile-current-password"');
  });
});
