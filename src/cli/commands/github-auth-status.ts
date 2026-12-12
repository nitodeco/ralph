import type { GitProviderAuthConfig } from "@/lib/services/config/types.ts";

export function getGitHubAuthStatus(maybeCredentials?: GitProviderAuthConfig) {
  const hasOAuth = Boolean(maybeCredentials?.oauth?.accessToken);
  const hasPat = Boolean(maybeCredentials?.token);

  return {
    method: hasOAuth ? "oauth" : hasPat ? "pat" : null,
    hasOAuth,
    hasPat,
  };
}
