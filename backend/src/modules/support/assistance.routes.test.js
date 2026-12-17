import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const routes = fs.readFileSync(
  new URL("../operations/exceptions.routes.js", import.meta.url),
  "utf8",
);
const controller = fs.readFileSync(
  new URL("./exceptionBridge.controller.js", import.meta.url),
  "utf8",
);

test("each assistance endpoint passes its explicit decision to the controller", () => {
  for (const decision of ["resume", "cancel"]) {
    assert.match(routes, new RegExp(`assistance/${decision}[\\s\\S]*?assistanceDecision\\(\\"${decision}\\"\\)`));
  }
});

test("there is no in-transit reassign endpoint: Dispatch cannot finish one, so it would strand the exception", () => {
  assert.doesNotMatch(routes, /assistance\/reassign/);
});

test("assistance decisions do not depend on a URL parameter absent from explicit routes", () => {
  assert.match(controller, /assistanceDecision\s*=\s*\(decisionName\)/);
  assert.doesNotMatch(controller, /req\.params\.decision/);
});
