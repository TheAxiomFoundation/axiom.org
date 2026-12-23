import { createClient as createSdkClient, type SupabaseClientOptions } from "@supabase/supabase-js";
import { usesLegacyBearer } from "./supabase-headers";

export function createClient(url: string, key: string, options: SupabaseClientOptions<string>) {
  if (usesLegacyBearer(key)) return createSdkClient(url, key, options);

  // supabase-js fills in a missing access token with the project key before
  // calling global.fetch. Remove only that fallback, preserving user tokens.
  const send = options.global?.fetch ?? fetch;
  return createSdkClient(url, key, {
    ...options,
    global: {
      ...options.global,
      fetch(input, init) {
        const headers = new Headers(init?.headers);
        if (headers.get("Authorization") === `Bearer ${key}`) headers.delete("Authorization");
        return send(input, { ...init, headers });
      },
    },
  });
}
