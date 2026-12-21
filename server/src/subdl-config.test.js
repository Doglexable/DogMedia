import { describe, expect, it } from "vitest";
import { getSubdlApiKey } from "./subdl-config.js";

describe("SubDL server key", () => {
  it("uses one provider key from SUBDL_API_KEY", () => {
    expect(getSubdlApiKey({ SUBDL_API_KEY: "subdl_test_provider_key" })).toBe("subdl_test_provider_key");
  });

  it("accepts a legacy SubDL token but never treats an encryption key as a provider key", () => {
    expect(getSubdlApiKey({ SUBTITLE_CREDENTIAL_KEY: "subdl_old_provider_key" })).toBe("subdl_old_provider_key");
    expect(getSubdlApiKey({ SUBTITLE_CREDENTIAL_KEY: Buffer.alloc(32).toString("base64") })).toBeNull();
  });

  it("ignores missing and malformed keys", () => {
    expect(getSubdlApiKey({})).toBeNull();
    expect(getSubdlApiKey({ SUBDL_API_KEY: "bad key" })).toBeNull();
  });
});
