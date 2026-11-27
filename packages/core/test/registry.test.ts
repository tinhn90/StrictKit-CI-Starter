import { describe, expect, it } from "vitest";
import { Registry } from "../src/index.js";

describe("Registry", () => {
  it("registers explicitly and looks items up by id in registration order", () => {
    const registry = new Registry<{ id: string; n: number }>("thing");
    registry.register({ id: "b", n: 1 });
    registry.register({ id: "a", n: 2 });
    expect(registry.has("a")).toBe(true);
    expect(registry.get("a")?.n).toBe(2);
    expect(registry.get("missing")).toBeUndefined();
    expect(registry.list().map((item) => item.id)).toEqual(["b", "a"]);
  });

  it("rejects duplicate and empty ids", () => {
    const registry = new Registry<{ id: string }>("validator");
    registry.register({ id: "json" });
    expect(() => registry.register({ id: "json" })).toThrow(
      /already registered/,
    );
    expect(() => registry.register({ id: "" })).toThrow(TypeError);
  });

  it("require throws for unknown ids", () => {
    const registry = new Registry<{ id: string }>("standard");
    expect(() => registry.require("rfc8259")).toThrow(/not registered/);
  });
});
