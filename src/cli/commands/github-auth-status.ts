import type { GitProviderAuthConfig } from "@/lib/services/config/types.ts";

export function getGitHubAuthMethod(
  maybeCredentials?: GitProviderAuthConfig,
): "oauth" | "pat" | null {
  if (maybeCredentials?.oauth?.accessToken) {
    return "oauth";
  }

  return maybeCredentials?.token ? "pat" : null;
}
