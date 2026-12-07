import { describe, expect, it } from "vitest";
import * as json from "@strictly-validator-kit/validator-json";
import * as aggregate from "../src/index.js";
import {
  builtInValidators,
  createValidatorRegistry,
  jsonValidator,
  yamlValidator,
} from "../src/index.js";
import * as yamlSubpath from "../src/yaml.js";

describe("aggregate exports", () => {
  it("re-exports each package's own objects, not copies", () => {
    expect(jsonValidator).toBe(json.jsonValidator);
    expect(yamlSubpath.yamlValidator).toBe(yamlValidator);
    for (const name of Object.keys(json)) {
      expect(aggregate).toHaveProperty(name);
    }
  });

  it("exposes the core API", () => {
    expect(typeof aggregate.Registry).toBe("function");
    expect(typeof aggregate.createValidator).toBe("function");
    expect(typeof aggregate.resolveOptions).toBe("function");
  });
});

describe("createValidatorRegistry", () => {
  it("registers every built-in validator by id", () => {
    const registry = createValidatorRegistry();
    expect(registry.list().map((v) => v.id)).toEqual([
      "json",
      "json-schema",
      "toml",
      "yaml",
      "xml",
      "uri",
      "uri-reference",
    ]);
    expect(registry.list()).toEqual([...builtInValidators]);
  });

  it("returns an independent registry on each call", () => {
    const first = createValidatorRegistry();
    first.register({ ...jsonValidator, id: "custom" });
    expect(createValidatorRegistry().has("custom")).toBe(false);
  });

  it("validates each format through the registry", async () => {
    const registry = createValidatorRegistry();
    const cases: [string, string, boolean][] = [
      ["json", '{"a": 1, "a": 2}', false],
      ["json-schema", '{"type": "object"}', true],
      ["toml", 'title = "x"\n', true],
      ["yaml", "a: 1\n", true],
      ["xml", "<a></b>", false],
      ["uri", "https://example.com/a?b#c", true],
      ["uri-reference", "//example.com", true],
    ];
    for (const [id, input, valid] of cases) {
      const result = await registry.require(id).validate(input);
      expect(result.valid, id).toBe(valid);
    }
  });
});
