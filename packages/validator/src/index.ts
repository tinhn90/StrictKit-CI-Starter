import { Registry, type Validator } from "@strictly-validator-kit/core";
import { jsonValidator } from "@strictly-validator-kit/validator-json";
import { jsonSchemaValidator } from "@strictly-validator-kit/validator-json-schema";
import { tomlValidator } from "@strictly-validator-kit/validator-toml";
import {
  uriReferenceValidator,
  uriValidator,
} from "@strictly-validator-kit/validator-uri";
import { xmlValidator } from "@strictly-validator-kit/validator-xml";
import { yamlValidator } from "@strictly-validator-kit/validator-yaml";

export * from "@strictly-validator-kit/core";
export * from "@strictly-validator-kit/validator-json";
export * from "@strictly-validator-kit/validator-json-schema";
export * from "@strictly-validator-kit/validator-toml";
export * from "@strictly-validator-kit/validator-uri";
export * from "@strictly-validator-kit/validator-xml";
export * from "@strictly-validator-kit/validator-yaml";

/** Every built-in validator, in a stable order. */
export const builtInValidators: readonly Validator[] = Object.freeze([
  jsonValidator,
  jsonSchemaValidator,
  tomlValidator,
  yamlValidator,
  xmlValidator,
  uriValidator,
  uriReferenceValidator,
]);

/**
 * A new registry holding every built-in validator, keyed by id:
 * `json`, `json-schema`, `toml`, `yaml`, `xml`, `uri`, `uri-reference`.
 * Each call returns a separate registry, so registering your own
 * validators on it does not affect other callers.
 */
export function createValidatorRegistry(): Registry<Validator> {
  const registry = new Registry<Validator>("validator");
  for (const validator of builtInValidators) registry.register(validator);
  return registry;
}
