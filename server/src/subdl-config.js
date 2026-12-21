function validApiKey(value) {
  return typeof value === "string" && value.length >= 8 && value.length <= 512 && !/\s/.test(value);
}

export function getSubdlApiKey(env = process.env) {
  const configured = env.SUBDL_API_KEY?.trim();
  if (validApiKey(configured)) return configured;

  // Older deployments put the provider key in this misleading variable.
  // Accept only an unmistakable SubDL token, never an encryption key.
  const legacy = env.SUBTITLE_CREDENTIAL_KEY?.trim();
  return legacy?.startsWith("subdl_") && validApiKey(legacy) ? legacy : null;
}
