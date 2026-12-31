const names = ["NEON_PUBLISHER_URL", "CLOUDFLARE_API_TOKEN"];

export function takeCredentials(env) {
  const credentials = Object.fromEntries(names.map((name) => [name, env[name]]));
  for (const name of names) delete env[name];
  return credentials;
}
