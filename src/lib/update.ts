import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { match } from "ts-pattern";
import {
  LOCAL_BIN_DIR,
  SYSTEM_BIN_DIR,
  getDefaultInstallDir,
  isDirectoryWritable,
  needsMigration,
  prependToShellConfig,
} from "./paths.ts";
import { getConfigService } from "./services/index.ts";

const REPO = "nitodeco/ralph";
const GITHUB_API_URL = `https://api.github.com/repos/${REPO}/releases/latest`;
const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

interface GitHubRelease {
  tag_name: string;
}

export interface MigrationResult {
  migrated: boolean;
  oldPath: string | null;
  newPath: string;
  shellConfigPath: string | null;
}

export function getArchitecture(): string {
  const { arch } = process;

  return match(arch)
    .with("x64", () => "x64")
    .with("arm64", () => "arm64")
    .otherwise(() => {
      throw new Error(`Unsupported architecture: ${arch}`);
    });
}

export function getOperatingSystem(): string {
  const { platform } = process;

  return match(platform)
    .with("darwin", () => "darwin")
    .with("linux", () => "linux")
    .otherwise(() => {
      throw new Error(`Unsupported OS: ${platform}. Ralph currently supports macOS and Linux.`);
    });
}

export async function fetchLatestVersion(): Promise<string> {
  const response = await fetch(GITHUB_API_URL);

  if (!response.ok) {
    throw new Error(`Failed to fetch latest version: ${response.statusText}`);
  }

  const releaseInfo = (await response.json()) as GitHubRelease;

  return releaseInfo.tag_name;
}

export function compareVersions(current: string, latest: string): number {
  const normalizedCurrent = current.replace(/^v/, "");
  const normalizedLatest = latest.replace(/^v/, "");

  const currentParts = normalizedCurrent.split(".").map(Number);
  const latestParts = normalizedLatest.split(".").map(Number);

  for (
    let versionPartIndex = 0;
    versionPartIndex < Math.max(currentParts.length, latestParts.length);
    versionPartIndex++
  ) {
    const currentPart = currentParts.at(versionPartIndex) ?? 0;
    const latestPart = latestParts.at(versionPartIndex) ?? 0;

    if (latestPart > currentPart) {
      return 1;
    }

    if (latestPart < currentPart) {
      return -1;
    }
  }

  return 0;
}

export function getBinaryPath(): string {
  const binaryPath = process.execPath;

  if (binaryPath.includes("bun")) {
    const installDir = getDefaultInstallDir();

    return `${installDir}/ralph`;
  }

  return binaryPath;
}

export function getTargetInstallPath(): {
  targetPath: string;
  requiresMigration: boolean;
  currentPath: string;
} {
  const currentPath = getBinaryPath();
  const requiresMigration = needsMigration(currentPath);

  if (requiresMigration) {
    return {
      currentPath,
      requiresMigration: true,
      targetPath: join(LOCAL_BIN_DIR, "ralph"),
    };
  }

  return {
    currentPath,
    requiresMigration: false,
    targetPath: currentPath,
  };
}

export async function downloadBinary(
  version: string,
  operatingSystem: string,
  architecture: string,
  onProgress?: (downloaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  const downloadUrl = `https://github.com/${REPO}/releases/download/${version}/ralph-${operatingSystem}-${architecture}`;

  const response = await fetch(downloadUrl);

  if (!response.ok) {
    throw new Error(`Failed to download binary: ${response.statusText}`);
  }

  const contentLength = response.headers.get("Content-Length");
  const totalBytes = contentLength ? Number.parseInt(contentLength, 10) : 0;

  if (!response.body || !totalBytes || !onProgress) {
    return response.arrayBuffer();
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let downloadedBytes = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    chunks.push(value);
    downloadedBytes += value.length;
    onProgress(downloadedBytes, totalBytes);
  }

  const binaryBuffer = new Uint8Array(downloadedBytes);
  let offset = 0;

  for (const chunk of chunks) {
    binaryBuffer.set(chunk, offset);
    offset += chunk.length;
  }

  return binaryBuffer.buffer;
}

export async function installBinary(binaryData: ArrayBuffer, targetPath: string): Promise<void> {
  if (!binaryData.byteLength) {
    throw new Error("Downloaded Ralph binary is empty");
  }

  const targetDirectory = dirname(targetPath);
  await mkdir(targetDirectory, { recursive: true });

  if (!isDirectoryWritable(targetDirectory)) {
    throw new Error(
      `Cannot write to ${targetDirectory}. Please set RALPH_INSTALL_DIR to a writable directory or ensure ~/.local/bin exists.`,
    );
  }

  const stagingDirectory = await mkdtemp(join(targetDirectory, ".ralph-update-"));
  const stagedBinary = join(stagingDirectory, "ralph");

  try {
    await writeFile(stagedBinary, new Uint8Array(binaryData), { mode: 0o755 });
    await rename(stagedBinary, targetPath);
  } finally {
    await rm(stagingDirectory, { force: true, recursive: true });
  }
}

export async function installWithMigration(binaryData: ArrayBuffer): Promise<MigrationResult> {
  const { targetPath, requiresMigration, currentPath } = getTargetInstallPath();

  await installBinary(binaryData, targetPath);

  let shellConfigPath: string | null = null;

  if (requiresMigration) {
    shellConfigPath = prependToShellConfig();
  }

  return {
    migrated: requiresMigration,
    newPath: targetPath,
    oldPath: requiresMigration ? currentPath : null,
    shellConfigPath,
  };
}

export function getRemoveOldBinaryCommand(oldPath: string): string {
  if (oldPath.startsWith(SYSTEM_BIN_DIR)) {
    return `sudo rm ${oldPath}`;
  }

  return `rm ${oldPath}`;
}

export function shouldCheckForUpdates(): boolean {
  const config = getConfigService().get();
  const lastCheck = config.lastUpdateCheck ?? 0;
  const now = Date.now();

  return now - lastCheck >= UPDATE_CHECK_INTERVAL_MS;
}

export function isVersionSkipped(version: string): boolean {
  const config = getConfigService().get();

  return config.skipVersion === version;
}

export interface UpdateCheckResult {
  updateAvailable: boolean;
  latestVersion: string | null;
  error: string | null;
}

export async function checkForUpdateOnStartup(currentVersion: string): Promise<UpdateCheckResult> {
  if (!shouldCheckForUpdates()) {
    return { error: null, latestVersion: null, updateAvailable: false };
  }

  try {
    const latestVersion = await fetchLatestVersion();

    const configService = getConfigService();
    const config = configService.get();

    config.lastUpdateCheck = Date.now();
    configService.saveProject(config);

    if (isVersionSkipped(latestVersion)) {
      return { error: null, latestVersion: null, updateAvailable: false };
    }

    const comparison = compareVersions(currentVersion, latestVersion);
    const updateAvailable = comparison > 0;

    return {
      error: null,
      latestVersion: updateAvailable ? latestVersion : null,
      updateAvailable,
    };
  } catch {
    return {
      error: null,
      latestVersion: null,
      updateAvailable: false,
    };
  }
}

export class UpdateRestart {
  constructor(readonly binaryPath: string) {}
}

export function getRestartArguments(args: string[]): string[] {
  const commandIndex = args.findIndex((argument) => !argument.startsWith("-"));

  if (
    commandIndex < 0 ||
    args.at(commandIndex) !== "update" ||
    (commandIndex > 0 && ["--task", "-t"].includes(args.at(commandIndex - 1) ?? ""))
  ) {
    return args;
  }

  return args.toSpliced(commandIndex, 1);
}

export function restartApplication(binaryPath: string): never {
  const args = getRestartArguments(process.argv.slice(2));

  if (process.execve) {
    process.execve(binaryPath, [binaryPath, ...args], process.env);
  }

  const result = spawnSync(binaryPath, args, { stdio: "inherit" });

  if (result.error) {
    console.error(`Could not restart Ralph: ${result.error.message}`);
  }

  process.exit(result.status ?? 1);
}
