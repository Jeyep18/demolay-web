import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Plugin } from "vite";

type WorkerMetafile = {
  outputs: Record<string, { inputs: Record<string, { bytesInOutput: number }> }>;
};

const browserPackagesFile = ".wrangler/browser-packages.json";

export function packageOf(moduleId: string) {
  return moduleId.replaceAll("\\", "/").match(/.*\/?node_modules\/((?:@[^/]+\/)?[^/?]+)/)?.[1];
}

const packagesIn = (moduleIds: string[]) =>
  [...new Set(moduleIds.map(packageOf).filter((name) => name !== undefined))].sort();

export function recordBrowserPackages(): Plugin {
  return {
    name: "chapter-browser-packages",
    apply: "build",
    async writeBundle(_options, bundle) {
      if (this.environment.name !== "client") return;
      const moduleIds = Object.values(bundle).flatMap((output) =>
        output.type === "chunk"
          ? Object.entries(output.modules)
              .filter(([, module]) => module.renderedLength > 0)
              .map(([id]) => id)
          : [],
      );
      await mkdir(".wrangler", { recursive: true });
      await writeFile(browserPackagesFile, JSON.stringify(packagesIn(moduleIds)));
    },
  };
}

async function workerPackages(config: string) {
  const directory = await mkdtemp(join(tmpdir(), "chapter-worker-"));
  const metafile = join(directory, "meta.json");
  try {
    await promisify(execFile)(process.execPath, [
      "node_modules/wrangler/bin/wrangler.js",
      "deploy",
      "--dry-run",
      "--config",
      config,
      "--outdir",
      directory,
      "--metafile",
      metafile,
    ]);
    const { outputs }: WorkerMetafile = JSON.parse(await readFile(metafile, "utf8"));
    return packagesIn(
      Object.values(outputs).flatMap(({ inputs }) =>
        Object.entries(inputs)
          .filter(([, input]) => input.bytesInOutput > 0)
          .map(([id]) => id),
      ),
    );
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function shippedPackages() {
  const browserPackages: string[] = JSON.parse(await readFile(browserPackagesFile, "utf8"));
  const workers = await Promise.all(
    ["wrangler.jsonc", "wrangler.visitor.jsonc"].map(workerPackages),
  );
  return [...new Set([...browserPackages, ...workers.flat()])].sort();
}
