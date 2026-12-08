import { execFileSync, spawnSync } from "node:child_process";
import { defineConfig } from "lint-staged/config";

export default defineConfig({
  // Secret scan of the whole staged diff, once per commit (CI runs gitleaks instead;
  // see docs/security_plan.md → Repository and licensing). Blocks the commit if
  // betterleaks is missing or finds a secret.
  "**/*": {
    title: "betterleaks: scan staged changes for secrets",
    task: () => {
      const version = spawnSync("betterleaks", ["version"], {
        encoding: "utf8",
      });
      if (version.error) {
        throw new Error(
          [
            "WARNING: betterleaks is not installed, so staged changes were not scanned for secrets (CI still runs gitleaks).",
            "Commit not successful!",
            "Install it with: brew install betterleaks",
          ].join("\n"),
        );
      }

      const scan = version.stdout.trim().startsWith("1.")
        ? spawnSync(
            "betterleaks",
            [
              "git",
              "--pre-commit",
              "--staged",
              "--redact",
              "--no-banner",
              "--verbose",
            ],
            { encoding: "utf8" },
          )
        : // v2 dropped --pre-commit/--staged; staged changes are piped in as a patch instead.
          spawnSync("betterleaks", ["stdin", "--git-diff", "--redact"], {
            encoding: "utf8",
            input: execFileSync(
              "git",
              [
                "diff",
                "--cached",
                "--no-ext-diff",
                "--no-textconv",
                "--no-color",
                "--src-prefix=a/",
                "--dst-prefix=b/",
              ],
              { encoding: "utf8" },
            ),
          });

      if (scan.status !== 0) {
        throw new Error(`${scan.stdout}${scan.stderr}`);
      }
    },
  },
  "frontend/**/*.{ts,tsx,js,jsx}": [
    "npm --prefix frontend exec eslint -- --fix",
    "npm --prefix frontend exec prettier -- --write",
    "npm --prefix frontend audit --audit-level=high",
    () => "npm --prefix frontend run typecheck",
  ],
  "frontend/**/*.{json,css,md}": [
    "npm --prefix frontend exec prettier -- --write",
  ],
  "backend/**/*.{ts,js}": [
    "npm --prefix backend exec eslint -- --fix",
    "npm --prefix backend exec prettier -- --write",
    "npm --prefix ./backend audit --audit-level=high",
    () => "npm --prefix backend run typecheck",
  ],
  "backend/**/*.{json,md}": [
    "npm --prefix backend exec prettier -- --write",
  ],
  ".github/**/*.{yml,yaml}": (files) =>
  `sh -c 'command -v zizmor >/dev/null || { echo "zizmor not installed, skipping (CI will run it)"; exit 0; }; zizmor --offline "$@"' _ ${files.join(" ")}`,
});
