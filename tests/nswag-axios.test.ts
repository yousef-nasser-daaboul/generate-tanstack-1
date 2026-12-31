// Golden tests for utils/openapi-client/nswag-axios.ts. Each fixture pair is an OpenAPI
// document from a dev backend's /openapi/{module}.json and the client its NSwag endpoint
// returned for it on 2026-11-18. The port has to reproduce that client byte for byte, apart from
// the deliberate DEVIATIONS below.
//
// The set is the smallest one that runs every code path the full 59 dev modules ran (measured
// with V8 block coverage), so each pair here is load-bearing. Once the backends drop NSwag these
// expected outputs can't be downloaded again: don't delete one without replacing its coverage.
//
// Masar's endpoint feeds NSwag the 3.1 JSON as served. Sahab's and AmanPay's go through
// FikraTech.CleanArchitecture's ClientCodeGenerator, which serializes the document as OpenAPI 3.0
// first, so their fixtures run through downgradeToV3 the same way.
//
// Run: pnpm test (node --test through tsx, which the CLI already uses).
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import { downgradeToV3 } from "../utils/openapi-client/downgrade-to-v3.ts";
import { generate } from "../utils/openapi-client/nswag-axios.ts";

// Fixture folder → whether that backend downgrades to 3.0 before NSwag.
const DOWNGRADES_TO_V3: Record<string, boolean> = { masar: false, sahab: true, amanpay: true, amanpaybiz: true };

// Where we deliberately differ from NSwag, as [NSwag text, our text] replacements applied to the
// expected output. Each must match at least once, so a stale entry fails instead of hiding.
// AB#13011: NSwag types a format: binary property (and a flattened multipart field) as string;
// we type it FileParameter so the clients stop needing a hand patch after every regeneration.
const fileParam = (nswag: string): [string, string] => [nswag, nswag.replace("string", "FileParameter")];
// A nullable reference to a file (oneOf: [null, IFormFile]) also takes a plain File.
const nullableFile = (name: string): [string, string][] =>
  [`${name}?: string | null;`, `${name}: string | null | undefined`].map((nswag) => [
    nswag,
    nswag.replace("string", "File | FileParameter"),
  ]);
const DEVIATIONS: Record<string, [string, string][]> = {
  "amanpay/Accounting": [fileParam("attachment_Files: string[]"), fileParam("files?: string[] | null;")],
  "masar/Accounting": [fileParam("attachment_Files: string[]"), fileParam("files?: string[] | null;")],
  "amanpay/Migrator": [fileParam("    file?: string;")],
  "amanpay/Wallet": [
    fileParam("reportFile?: string | null;"),
    ...nullableFile("addLogoFile"),
    ...nullableFile("newLogoFile"),
    nullableFile(" logoFile")[0]!,
    nullableFile("addAttachment")[0]!,
  ],
  "amanpaybiz/Support": [...nullableFile("attachmentFile"), ...nullableFile("attachment")],
  "sahab/EServices": [fileParam('"attachment.files"?: string[] | null;'), fileParam("files?: string[];")],
  "sahab/Remittance": [
    fileParam("files?: string[];"),
    fileParam("logo?: string | null;"),
    fileParam("templateFile?: string | null;"),
  ],
};

function applyDeviations(id: string, nswag: string): string {
  let text = nswag;
  for (const [from, to] of DEVIATIONS[id] ?? []) {
    assert.ok(text.includes(from), `${id}: deviation "${from}" no longer matches the NSwag output`);
    text = text.replaceAll(from, to);
  }
  return text;
}

const root = new URL("./fixtures/", import.meta.url);
const read = (path: string) => gunzipSync(readFileSync(new URL(path, root))).toString("utf8");

for (const system of readdirSync(root).sort()) {
  const modules = readdirSync(new URL(`${system}/`, root))
    .filter((file) => file.endsWith(".json.gz"))
    .map((file) => file.slice(0, -".json.gz".length))
    .sort();

  for (const module of modules) {
    test(`${system}/${module}`, () => {
      const spec = JSON.parse(read(`${system}/${module}.json.gz`));
      const nswag = read(`${system}/${module}.ts.gz`);
      // The header and default baseUrl come from the backend's NSwag install and host, not
      // from the spec, so take them from the expected output.
      const toolchainVersion = nswag.match(/NSwag toolchain v(.*) \(http:\/\/NSwag\.org\)/)![1]!;
      const baseUrl = nswag.match(/this\.baseUrl = baseUrl \?\? "(.*)";/)?.[1];
      const input = DOWNGRADES_TO_V3[system] ? downgradeToV3(spec) : spec;
      const actual = generate(input, {
        toolchainVersion,
        baseUrl,
        axiosJsonParse: toolchainVersion.startsWith("14.6"),
      });
      const expected = applyDeviations(`${system}/${module}`, nswag);
      assert.ok(actual === expected, `${system}/${module} differs from the NSwag output`);
    });
  }
}

test("same input, same output", () => {
  const spec = JSON.parse(read("amanpay/Accounting.json.gz"));
  assert.equal(generate(downgradeToV3(structuredClone(spec))), generate(downgradeToV3(structuredClone(spec))));
});

test("downgradeToV3 drops a null oneOf member and marks the schema nullable", () => {
  const spec = {
    openapi: "3.1.1",
    components: {
      schemas: {
        Status: { enum: ["Active", null] },
        Row: { properties: { status: { oneOf: [{ type: "null" }, { $ref: "#/components/schemas/Status" }] } } },
      },
    },
  };
  assert.deepEqual(downgradeToV3(spec).components.schemas.Row.properties.status, {
    oneOf: [{ $ref: "#/components/schemas/Status" }],
    nullable: true,
  });
});
