// Tests for how utils/ast/extract-metadata.ts classifies each NSwag method, which decides the
// `mode` the generated client passes to `_handler` (and so whether the request carries a body).
// Runs over a real NSwag client from the fixtures rather than hand-written snippets, so it checks
// the shape NSwag actually emits.
//
// Run: pnpm test (node --test through tsx: this module uses enums and extensionless imports,
// which Node's own type stripping can't load).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { gunzipSync } from "node:zlib";
import {
  extractClassDetails,
  HttpMethod,
  MethodType,
  type MethodDetails,
} from "../utils/ast/extract-metadata.ts";

const walletClient = gunzipSync(
  readFileSync(new URL("./fixtures/amanpay/Wallet.ts.gz", import.meta.url)),
).toString("utf8");

const methods: MethodDetails[] = extractClassDetails(walletClient).flatMap(
  (classDetails) => classDetails.methods,
);

function method(url: string, httpMethod: HttpMethod): MethodDetails {
  const found = methods.find(
    (candidate) => candidate.url === url && candidate.httpMethod === httpMethod,
  );
  assert.ok(found, `no ${httpMethod} ${url} in the Wallet fixture`);
  return found;
}

// NSwag writes `url_ = url_.replace(/[?&]$/, "")` for every method without query parameters,
// DELETE included, and then serializes the body into `content_`. Reading only the URL line made
// these Replace, and `_handler` sends no body in that mode, so the backend answered 400
// ("Required parameter ... was not provided from body").
test("a DELETE with a JSON body is Json, not Replace", () => {
  const deletes = methods.filter(
    (candidate) =>
      candidate.httpMethod === HttpMethod.DELETE &&
      candidate.params.some((param) => param.paramName === "body"),
  );
  assert.ok(deletes.length > 0, "the Wallet fixture has DELETEs with a body");
  for (const deleteMethod of deletes) {
    assert.equal(
      deleteMethod.methodType,
      MethodType.Json,
      `DELETE ${deleteMethod.url} should send its body as JSON`,
    );
  }
  assert.equal(
    method("/api/Wallet/AccountTypes/Delete", HttpMethod.DELETE).methodType,
    MethodType.Json,
  );
});

test("a GET with query parameters is still AddQueryParam", () => {
  const gets = methods.filter(
    (candidate) =>
      candidate.httpMethod === HttpMethod.GET && candidate.params.length > 1,
  );
  assert.ok(gets.length > 0);
  assert.ok(
    gets.some((get) => get.methodType === MethodType.AddQueryParam),
    "some GET with parameters builds a query string",
  );
});

test("a GET with no parameters and no body is still Replace", () => {
  const bare = methods.filter(
    (candidate) =>
      candidate.httpMethod === HttpMethod.GET &&
      !candidate.params.some((param) => param.paramName !== "accept_Language"),
  );
  assert.ok(bare.length > 0, "the Wallet fixture has a GET with no parameters");
  for (const get of bare) {
    assert.equal(get.methodType, MethodType.Replace, `GET ${get.url}`);
  }
});

test("POST and PUT keep their JSON or form-data classification", () => {
  const writes = methods.filter(
    (candidate) =>
      candidate.httpMethod === HttpMethod.POST ||
      candidate.httpMethod === HttpMethod.PUT,
  );
  assert.ok(writes.length > 0);
  for (const write of writes) {
    assert.ok(
      write.methodType === MethodType.Json ||
        write.methodType === MethodType.FormData,
      `${write.httpMethod} ${write.url}`,
    );
  }
});
