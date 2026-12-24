// Supabase's publishable and secret keys are not JWTs.
export function usesLegacyBearer(key: string): boolean {
  return !key.startsWith("sb_");
}

export function supabaseHeaders(key: string, authorization = "Authorization"): Record<string, string> {
  const headers: Record<string, string> = { apikey: key };
  if (usesLegacyBearer(key)) headers[authorization] = `Bearer ${key}`;
  return headers;
}
