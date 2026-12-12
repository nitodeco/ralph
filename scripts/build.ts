import { existsSync, readdirSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdir, mkdtemp, rm, unlink } from "node:fs/promises";
import packageJson from "../package.json";
import { type BuildTarget, config } from "./build.config";

async function cleanupTempFiles(): Promise<void> {
  const tempFiles = readdirSync(".").filter((file) => file.endsWith(".bun-build"));

  for (const tempFile of tempFiles) {
    await unlink(tempFile);
  }
}

async function verifyBinary(buildTarget: BuildTarget, outputPath: string): Promise<void> {
  if (process.platform === "darwin" && buildTarget.target.startsWith("bun-darwin-")) {
    const verifyArgs = ["--verify", outputPath];

    if (spawnSync("/usr/bin/codesign", verifyArgs).status !== 0) {
      execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", outputPath], {
        stdio: "inherit",
      });
      execFileSync("/usr/bin/codesign", verifyArgs, { stdio: "inherit" });
    }
  }

  if (buildTarget.target !== `bun-${process.platform}-${process.arch}`) {
    return;
  }

  const temporaryHome = await mkdtemp(join(tmpdir(), "ralph-build-"));
  const launchTimeoutInMs = 10_000;

  try {
    const versionOutput = execFileSync(resolve(outputPath), ["--version"], {
      cwd: temporaryHome,
      env: { ...process.env, HOME: temporaryHome },
      encoding: "utf8",
      timeout: launchTimeoutInMs,
    });

    if (!versionOutput.includes(`ralph v${packageJson.version}`)) {
      throw new Error(`Unexpected version output from ${outputPath}: ${versionOutput}`);
    }
  } finally {
    await rm(temporaryHome, { recursive: true, force: true });
  }
}

async function compileTarget(buildTarget: BuildTarget): Promise<boolean> {
  const outputPath = `${config.outDir}/${buildTarget.outputName}`;

  const bunProcess = Bun.spawn(
    [
      "bun",
      "build",
      config.entryPoint,
      "--compile",
      `--target=${buildTarget.target}`,
      `--outfile=${outputPath}`,
      `--define=RALPH_VERSION="${packageJson.version}"`,
    ],
    {
      stderr: "inherit",
      stdout: "inherit",
    },
  );

  const exitCode = await bunProcess.exited;

  if (exitCode !== 0) {
    console.error(`Failed to build for ${buildTarget.name}`);

    return false;
  }

  await verifyBinary(buildTarget, outputPath);
  console.log(`  -> ${outputPath}\n`);

  return true;
}

async function typecheck(): Promise<boolean> {
  console.log("Running TypeScript type check...\n");

  const typecheckProcess = Bun.spawn(["bun", "run", "tsc", "--noEmit"], {
    stderr: "inherit",
    stdout: "inherit",
  });

  const exitCode = await typecheckProcess.exited;

  if (exitCode !== 0) {
    console.error("\nTypeScript type check failed. Fix errors before building.\n");

    return false;
  }

  console.log("Type check passed!\n");

  return true;
}

async function build(): Promise<void> {
  console.log("Building Ralph CLI...\n");

  const typecheckPassed = await typecheck();

  if (!typecheckPassed) {
    process.exit(1);
  }

  if (existsSync(config.outDir)) {
    await rm(config.outDir, { recursive: true });
  }

  await mkdir(config.outDir);

  for (const buildTarget of config.targets) {
    console.log(`Building for ${buildTarget.name}...`);
    const success = await compileTarget(buildTarget);

    if (!success) {
      process.exit(1);
    }
  }

  await cleanupTempFiles();

  console.log("Build complete!");
  console.log(`\nBinaries are in the '${config.outDir}' directory.`);
}

build();
