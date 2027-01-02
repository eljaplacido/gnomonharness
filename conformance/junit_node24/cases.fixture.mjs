import { describe, it } from "node:test";
import assert from "node:assert/strict";
const fixed = process.env.SIDE === "head";
describe("batch", () => {
  describe("one", () => {
    it("assertion", () => assert.equal(fixed, true, "not fixed"));
    it("throw", () => { if (!fixed) throw Error("ordinary exception"); });
    it.skip("deferred", () => {});
    it.todo("future");
  });
  describe("two", () => it("steady", () => {}));
  it("direct", () => {});
});
