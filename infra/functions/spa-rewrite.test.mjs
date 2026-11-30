// T43: the CloudFront Function on the app's default behaviour (spa-rewrite.js). Run with `node --test infra/functions/spa-rewrite.test.mjs`
// (Node 22, as in CI, takes test files, not a directory).
// The file is CloudFront Functions code (no modules), so it is evaluated here in a sandbox and its handler called.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("./spa-rewrite.js", import.meta.url), "utf8");
const sandbox = {};
vm.runInNewContext(`${source}\nthis.handler = handler;`, sandbox);

const uriAfter = (uri) => sandbox.handler({ request: { uri, method: "GET", querystring: {}, headers: {} } }).uri;

test("a path with no file extension is the app's page", () => {
  for (const uri of ["/", "/home", "/b/1b2c/services/3d4e", "/accept-invite", "/bookings/", "/manage/b1/bookings"]) {
    assert.equal(uriAfter(uri), "/index.html", uri);
  }
});

test("a file is served as it is", () => {
  for (const uri of ["/index.html", "/assets/index-NT9L735p.js", "/assets/index-Cba55sez.css", "/favicon.ico"]) {
    assert.equal(uriAfter(uri), uri);
  }
});

test("a dot in an earlier segment doesn't make the path a file", () => {
  assert.equal(uriAfter("/v1.2/home"), "/index.html");
});

test("the query string is kept (CloudFront keeps it separately from the URI)", () => {
  const request = { uri: "/accept-invite", method: "GET", querystring: { token: { value: "abc" } }, headers: {} };
  assert.deepEqual(sandbox.handler({ request }).querystring, { token: { value: "abc" } });
});
