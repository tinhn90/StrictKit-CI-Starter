import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { Registry, type StandardReference } from "../src/index.js";

const dir = new URL("../../../standards/registry/", import.meta.url);
const organizations = ["IETF", "W3C", "WHATWG", "ECMA", "ISO", "OTHER"];
const statuses = ["current", "superseded", "deprecated", "draft"];

describe("standards/registry", () => {
  const files = fs.readdirSync(dir).filter((name) => name.endsWith(".json"));

  it("is not empty", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files)(
    "%s is a well-formed StandardReference named after its id",
    (name) => {
      const entry = JSON.parse(
        fs.readFileSync(new URL(name, dir), "utf8"),
      ) as StandardReference;
      expect(Object.keys(entry).sort()).toEqual([
        "id",
        "name",
        "organization",
        "specificationUrl",
        "status",
        "version",
      ]);
      expect(name).toBe(`${entry.id}.json`);
      expect(organizations).toContain(entry.organization);
      expect(statuses).toContain(entry.status);
      expect(entry.version).not.toBe("");
      expect(new URL(entry.specificationUrl).protocol).toBe("https:");
      new Registry<StandardReference>("standard").register(entry);
    },
  );
});
