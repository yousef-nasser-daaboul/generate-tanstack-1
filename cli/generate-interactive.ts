#!/usr/bin/env node
// Interactive wizard version of cli/generate.ts: asks which system, which
// module, whether to include the vue-query hooks, and where to write the
// result — the same three choices the browser UI's "Select" flow asks via
// dropdowns — then downloads the real generated client from that system's
// backend (downloadModule() below needs no auth, it's a plain unauthenticated
// GET against each system's dev environment) and writes the files straight
// to disk. cli/generate.ts stays as the plumbing the Nitro route shells out
// to (piped raw content in, JSON out); this is the "just run it" entry point
// for a human or an agent, wired up as the root `pnpm generate-api` script.
//
// Every answer can also come from a flag (--system, --module, --hooks, --out),
// and the wizard only asks for what's missing, so an agent can run it in one
// non-interactive call:
//   pnpm generate-api --system Sahab --module Remittance --hooks --out <dir>
// --out resolves against INIT_CWD (the directory `pnpm` was run from) when
// pnpm sets it, so root-relative paths work from the monorepo root instead of
// landing inside this repo. Existing files are never overwritten without
// --force (or a "y" at the prompt), because the committed clients carry hand
// patches a fresh generation drops.
//
// Prompts are driven off a single readline async iterator (ask() below)
// rather than repeated `rl.question()`/`rl.once('line', ...)` calls: verified
// empirically that only the first of several sequential question()/once()
// calls resolves against non-interactive (piped/redirected) stdin in this
// Node version, silently hanging on the second — the async-iterator form
// doesn't have that problem and works the same way for a real human typing
// at a TTY.
//
// --source openapi (the default) skips the backend's NSwag endpoint: it
// downloads /openapi/{module}.json and turns it into the same client text with
// our own port of NSwag (utils/openapi-client/nswag-axios.ts). The golden tests
// in tests/ hold it byte-identical to what each backend's endpoint returned.
// --source nswag still downloads from that endpoint, for as long as backends
// keep it.
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface, type Interface } from "node:readline";
import {
  CLIENTS_BY_PROJECT,
  downloadModule,
  downloadOpenApi,
  NSWAG_BUILD_BY_PROJECT,
  Projects,
} from "../composables/download-module.ts";
import { downgradeToV3 } from "../utils/openapi-client/downgrade-to-v3.ts";
import { generate as generateFromOpenApi } from "../utils/openapi-client/nswag-axios.ts";
import { generate } from "../composables/generate.ts";

type Flags = {
  system?: string;
  module?: string;
  hooks?: boolean;
  out?: string;
  source: "nswag" | "openapi";
  force: boolean;
};

function parseFlags(argv: string[]): Flags {
  const flags: Flags = { force: false, source: "openapi" };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--system") flags.system = argv[++i];
    else if (arg === "--module") flags.module = argv[++i];
    else if (arg === "--out") flags.out = argv[++i];
    else if (arg === "--hooks") flags.hooks = true;
    else if (arg === "--no-hooks") flags.hooks = false;
    else if (arg === "--force") flags.force = true;
    else if (arg === "--source") {
      const source = argv[++i];
      if (source !== "nswag" && source !== "openapi") throw new Error(`--source must be nswag or openapi, got "${source}".`);
      flags.source = source;
    }
    else if (arg !== "--") throw new Error(`Unknown argument "${arg}".`);
  }
  return flags;
}

// Matches a flag value against a list case-insensitively, ignoring spaces and
// dashes, so "--system amanpay-business" finds "Aman-Pay Business".
function pick(label: string, value: string, options: string[]) {
  const normalize = (s: string) => s.toLowerCase().replace(/[\s-]/g, "");
  const match = options.find((option) => normalize(option) === normalize(value));
  if (!match) throw new Error(`Unknown ${label} "${value}". Options: ${options.join(", ")}`);
  return match;
}

async function generateFromSpec(moduleName: string, project: Projects) {
  const build = NSWAG_BUILD_BY_PROJECT[project];
  const spec = await downloadOpenApi(moduleName, project);
  return generateFromOpenApi(build.downgradeToV3 ? downgradeToV3(spec) : spec, build);
}

let rl: Interface | undefined;
let lines: AsyncIterator<string> | undefined;

async function ask(question: string) {
  if (!rl) {
    rl = createInterface({ input: process.stdin, output: process.stdout });
    lines = rl[Symbol.asyncIterator]();
  }
  process.stdout.write(question);
  const { value, done } = await lines!.next();
  if (done) throw new Error("stdin closed before an answer was given.");
  return value.trim();
}

async function choose(question: string, options: string[]) {
  console.log(question);
  options.forEach((option, i) => console.log(`  ${i + 1}) ${option}`));
  while (true) {
    const answer = await ask("> ");
    const index = Number(answer) - 1;
    if (Number.isInteger(index) && options[index] !== undefined) return options[index];
    console.log(`Enter a number between 1 and ${options.length}.`);
  }
}

async function confirm(question: string, defaultValue = false) {
  const hint = defaultValue ? "Y/n" : "y/N";
  const answer = (await ask(`${question} (${hint}) `)).toLowerCase();
  if (!answer) return defaultValue;
  return answer.startsWith("y");
}

async function main() {
  const flags = parseFlags(process.argv.slice(2));
  const projects = Object.values(Projects);

  const project = (
    flags.system ? pick("system", flags.system, projects) : await choose("Which system?", projects)
  ) as Projects;
  const modules = CLIENTS_BY_PROJECT[project];
  const moduleName = flags.module
    ? pick("module", flags.module, modules)
    : await choose(`\nWhich module (${project})?`, modules);
  const withTanstack = flags.hooks ?? (await confirm("\nInclude the vue-query hooks too?"));
  const outputDir = flags.out ?? (await ask("\nWhere should the generated files go? (path) "));

  if (!outputDir) throw new Error("An output path is required.");

  console.log(`\nDownloading ${moduleName} from ${project} (${flags.source})...`);
  const fileContent =
    flags.source === "openapi"
      ? await generateFromSpec(moduleName, project)
      : await downloadModule(moduleName, project);

  console.log("Generating...");
  const files = await generate(fileContent, moduleName, withTanstack);

  const dir = resolve(process.env.INIT_CWD ?? process.cwd(), outputDir);
  const existing = files.filter((file) => existsSync(resolve(dir, file.name)));
  if (existing.length && !flags.force) {
    const names = existing.map((file) => file.name).join(", ");
    const overwrite =
      process.stdin.isTTY && (await confirm(`\nOverwrite ${existing.length} existing file(s) in ${dir} (${names})?`));
    if (!overwrite) {
      throw new Error(
        `Refusing to overwrite ${names} in ${dir}. Generate into a scratch --out folder and diff, or pass --force.`,
      );
    }
  }
  rl?.close();

  mkdirSync(dir, { recursive: true });
  for (const file of files) {
    writeFileSync(resolve(dir, file.name), file.content);
    console.log(`  wrote ${file.name}`);
  }
  console.log(`\nDone — ${files.length} file(s) written to ${dir}`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.stack : err);
    process.exitCode = 1;
  })
  .finally(() => rl?.close());
