// Authenticator images must stay self-contained; never load an enrollment URL.
export function safeQrDataUri(value: string): string | undefined {
  if (value.length > 512000) return undefined;
  if (/^data:image\/(png|webp);base64,[a-zA-Z0-9+/=]+$/.test(value)) return value;
  const match = /^data:image\/svg\+xml(?:(;base64)|;(?:utf-?8|charset=utf-8))?,([\s\S]+)$/.exec(
    value,
  );
  if (!match) return undefined;
  try {
    const svg = match[1] ? atob(match[2] || "") : decodeURIComponent(match[2] || "");
    const safe =
      /^\s*<svg\b/.test(svg) &&
      /<\/svg>\s*$/.test(svg) &&
      !/<\s*\/?\s*(?!svg\b|path\b|rect\b|g\b)[a-z!?:]/i.test(svg) &&
      !/\b(?:on[a-z]+|href|src|style)\s*=|url\s*\(|<!|<\?/i.test(svg);
    return safe ? `data:image/svg+xml,${encodeURIComponent(svg)}` : undefined;
  } catch {
    return undefined;
  }
}

// Reads the manual setup key from Better Auth's otpauth URI; anything else is refused.
export function totpSecret(uri: string): string | undefined {
  try {
    const url = new URL(uri);
    if (url.protocol !== "otpauth:" || url.host !== "totp") return undefined;
    const secret = url.searchParams.get("secret")?.toUpperCase();
    return secret && /^[A-Z2-7]{16,128}=*$/.test(secret) ? secret : undefined;
  } catch {
    return undefined;
  }
}
