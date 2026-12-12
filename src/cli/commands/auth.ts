import { getGitHubAuthStatus } from "./github-auth-status.ts";
import { CLI_SEPARATOR_WIDTH } from "@/lib/constants/ui.ts";
import { createGitHubOAuthService } from "@/lib/services/github-oauth/index.ts";
import { getConfigService } from "@/lib/services/index.ts";

const SLEEP_BUFFER_MS = 500;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function printAuthStatus(version: string, jsonOutput: boolean): void {
  const { gitProvider } = getConfigService().get();
  const { method, hasOAuth, hasPat } = getGitHubAuthStatus(gitProvider?.github);

  if (jsonOutput) {
    const output = {
      authenticated: method !== null,
      method,
      oauth: hasOAuth ? { configured: true } : null,
      pat: hasPat ? { configured: true } : null,
    };

    console.log(JSON.stringify(output, null, 2));

    return;
  }

  console.log(`◆ ralph v${version} - GitHub Authentication Status\n`);

  if (hasOAuth) {
    const maybeTokens = gitProvider?.github?.oauth;
    const expiresAt = maybeTokens?.expiresAt ? new Date(maybeTokens.expiresAt) : null;
    const isExpired = expiresAt ? expiresAt.getTime() < Date.now() : false;
    const hasRefreshToken = Boolean(maybeTokens?.refreshToken);

    console.log("\x1b[32m✓\x1b[0m Authenticated via OAuth");

    if (expiresAt && Number.isFinite(expiresAt.getTime())) {
      const expiryStatus = isExpired
        ? hasRefreshToken
          ? "expired, will refresh on next use"
          : "expired, re-authenticate"
        : "valid";

      console.log(`  Token status: ${expiryStatus}`);
    }

    if (!hasRefreshToken && expiresAt && !isExpired) {
      console.log("\x1b[33m  ⚠ No refresh token - re-authenticate when token expires\x1b[0m");
    }
  } else if (hasPat) {
    console.log("\x1b[33m!\x1b[0m Authenticated via Personal Access Token (legacy)");
    console.log("\n  Consider migrating to OAuth with: ralph auth login");
  } else {
    console.log("\x1b[31m✗\x1b[0m Not authenticated");
    console.log("\nAuthenticate with GitHub using: ralph auth login");
  }

  console.log(`\n${"─".repeat(CLI_SEPARATOR_WIDTH)}`);
  console.log("\nCommands:");
  console.log("  ralph auth login   Authenticate via OAuth device flow");
  console.log("  ralph auth logout  Remove authentication");
  console.log("  ralph auth status  Show authentication status");
}

export async function handleAuthLogin(jsonOutput: boolean): Promise<void> {
  const oauthService = createGitHubOAuthService();

  if (!jsonOutput) {
    console.log("Initiating GitHub OAuth device flow...\n");
  }

  try {
    const deviceCode = await oauthService.requestDeviceCode();

    if (jsonOutput) {
      console.log(
        JSON.stringify({
          expiresInSeconds: deviceCode.expiresInSeconds,
          status: "awaiting_authorization",
          userCode: deviceCode.userCode,
          verificationUri: deviceCode.verificationUri,
        }),
      );
    } else {
      console.log("To authenticate, visit:");
      console.log(`\n  \x1b[36m${deviceCode.verificationUri}\x1b[0m\n`);
      console.log("And enter code:");
      console.log(`\n  \x1b[1m${deviceCode.userCode}\x1b[0m\n`);
      console.log("Waiting for authorization...");
    }

    const expiresAt = Date.now() + deviceCode.expiresInSeconds * 1000;
    const pollIntervalMs = deviceCode.pollingIntervalSeconds * 1000 + SLEEP_BUFFER_MS;

    while (Date.now() < expiresAt) {
      await sleep(pollIntervalMs);

      const result = await oauthService.pollForAccessToken(
        deviceCode.deviceCode,
        deviceCode.pollingIntervalSeconds,
      );

      if (result.status === "success") {
        const configService = getConfigService();
        const globalConfig = configService.loadGlobal();
        const updatedConfig = {
          ...globalConfig,
          gitProvider: {
            ...globalConfig.gitProvider,
            github: {
              ...globalConfig.gitProvider?.github,
              oauth: {
                accessToken: result.token.accessToken,
                createdAt: new Date().toISOString(),
                expiresAt: result.token.expiresAt,
                refreshToken: result.token.refreshToken,
                refreshTokenExpiresAt: result.token.refreshTokenExpiresAt,
                scope: result.token.scope,
                tokenType: result.token.tokenType,
              },
              token: undefined,
            },
          },
        };

        configService.saveGlobal(updatedConfig);
        configService.invalidateAll();

        if (jsonOutput) {
          console.log(
            JSON.stringify({
              message: "Successfully authenticated with GitHub",
              success: true,
            }),
          );
        } else {
          console.log("\n\x1b[32m✓\x1b[0m Successfully authenticated with GitHub!");
        }

        return;
      }

      if (result.status === "error") {
        if (jsonOutput) {
          console.log(JSON.stringify({ error: result.error, success: false }));
        } else {
          console.error(`\n\x1b[31m✗\x1b[0m Authentication failed: ${result.error}`);
        }

        process.exit(1);
      }
    }

    if (jsonOutput) {
      console.log(JSON.stringify({ error: "Authorization timed out", success: false }));
    } else {
      console.error("\n\x1b[31m✗\x1b[0m Authorization timed out. Please try again.");
    }

    process.exit(1);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";

    if (jsonOutput) {
      console.log(JSON.stringify({ error: errorMessage, success: false }));
    } else {
      console.error(`\n\x1b[31m✗\x1b[0m Error: ${errorMessage}`);
    }

    process.exit(1);
  }
}

export async function handleAuthLogout(jsonOutput: boolean): Promise<void> {
  const configService = getConfigService();
  const { effective } = configService.getEffective();
  const { gitProvider } = effective;
  const hasOAuth = gitProvider?.github?.oauth?.accessToken !== undefined;
  const hasPat = gitProvider?.github?.token !== undefined && gitProvider.github.token.length > 0;

  if (!hasOAuth && !hasPat) {
    if (jsonOutput) {
      console.log(JSON.stringify({ error: "Not authenticated", success: false }));
    } else {
      console.log("Not currently authenticated with GitHub.");
    }

    return;
  }

  if (hasOAuth) {
    const oauthService = createGitHubOAuthService();

    await oauthService.revokeToken(gitProvider?.github?.oauth?.accessToken ?? "");
  }

  const globalConfig = configService.loadGlobal();
  const updatedConfig = {
    ...globalConfig,
    gitProvider: {
      ...globalConfig.gitProvider,
      github: {
        ...globalConfig.gitProvider?.github,
        oauth: undefined,
        token: undefined,
      },
    },
  };

  configService.saveGlobal(updatedConfig);
  configService.invalidateAll();

  if (jsonOutput) {
    console.log(JSON.stringify({ message: "Logged out successfully", success: true }));
  } else {
    console.log("\x1b[32m✓\x1b[0m Logged out from GitHub");
  }
}
