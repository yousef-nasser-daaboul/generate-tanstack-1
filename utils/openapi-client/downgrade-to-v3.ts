// The backends don't give NSwag the 3.1 document served at /openapi/{module}.json.
// FikraTech.CleanArchitecture's ClientCodeGenerator.ReadAsync first runs
//   document.SerializeAsV3(new OpenApiJsonWriter(json))
// with Microsoft.OpenApi 2.4.1, and NSwag reads that OpenAPI 3.0 JSON. 2.4.1 is what the
// backends resolve at runtime: FikraTech.CleanArchitecture.Web.Api pulls in Swashbuckle 10.1.5,
// which needs it (Microsoft.AspNetCore.OpenApi 10.0.5 alone would give 2.0.0, which lacks the
// oneOf/anyOf null handling below). This reproduces that serializer on the 3.1 JSON, following
// OpenApiSchema.SerializeInternal, ProcessCompositionForNull, SerializeTypeProperty and
// SerializeNullable in Microsoft.OpenApi v2.4.1. Only schemas change shape in our documents.

type Json = Record<string, any>;

const DROPPED_IN_V3 = [
  "$id", "$schema", "$comment", "const", "$vocabulary", "$defs", "$dynamicRef", "$dynamicAnchor",
  "unevaluatedProperties", "examples", "patternProperties", "dependentRequired",
];

const FLAGS: Record<string, number> = { null: 1, boolean: 2, integer: 4, number: 8, string: 16, object: 32, array: 64 };
const NULL = FLAGS.null!;

function typeFlags(schema: Json | undefined): number | undefined {
  if (!schema || schema.type === undefined) return undefined;
  const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
  return types.reduce((flags, type) => flags | (FLAGS[type] ?? 0), 0);
}

function typeName(flags: number): string | undefined {
  // Single non-null type only: 3.0 can't express more than one.
  return Object.keys(FLAGS).find((name) => FLAGS[name] === flags && name !== "null");
}

// The document being converted, for resolving $ref targets. Set by downgradeToV3.
let currentSpec: Json = {};

function schemaV3(schema: unknown, spec: Json = currentSpec): unknown {
  if (!schema || typeof schema !== "object" || Array.isArray(schema)) return schema;
  const s = schema as Json;
  // A reference serializes as its bare $ref in 3.0: summary/description siblings are 3.1 only.
  if (typeof s.$ref === "string") return { $ref: s.$ref };

  const out: Json = {};
  for (const [key, value] of Object.entries(s)) {
    if (DROPPED_IN_V3.includes(key)) continue;
    out[key] = value;
  }

  // const becomes a single-value enum when there's no enum.
  if (!(Array.isArray(s.enum) && s.enum.length > 0) && typeof s.const === "string" && s.const !== "") {
    out.enum = [s.const];
  }

  // oneOf/anyOf members that are exactly {type: "null"} are removed: the schema becomes nullable,
  // and a type is inferred from the remaining members (a $ref member counts with its target's type).
  let hasNullInComposition = false;
  let inferredType: number | undefined;
  for (const key of ["oneOf", "anyOf"]) {
    const members: unknown[] | undefined = s[key];
    if (!Array.isArray(members) || !members.some((m) => typeFlags(m as Json) === NULL)) continue;
    const rest = members.filter((m) => typeFlags(m as Json) !== NULL);
    hasNullInComposition = true;
    if (rest.length > 0) {
      inferredType = rest.reduce<number>((flags, m) => flags | ((typeFlags(resolve(m as Json, spec)) ?? 0) & ~NULL), 0);
      out[key] = rest;
    } else {
      delete out[key];
    }
  }

  // type: null is removed; several remaining types can't be written in 3.0, so type is dropped.
  const ownType = typeFlags(s);
  const typeToUse = ownType ?? inferredType;
  delete out.type;
  delete out.nullable;
  if (typeToUse !== undefined) {
    const name = typeName(typeToUse & ~NULL);
    if (name) out.type = name;
  }
  if ((ownType !== undefined && (ownType & NULL) !== 0) || hasNullInComposition) out.nullable = true;

  // 3.1 numeric exclusive bounds become the 3.0 boolean form.
  for (const [bound, exclusive] of [["maximum", "exclusiveMaximum"], ["minimum", "exclusiveMinimum"]] as const) {
    if (typeof s[exclusive] === "number") {
      out[bound] = s[exclusive];
      out[exclusive] = true;
    }
  }

  for (const key of ["allOf", "anyOf", "oneOf"]) if (Array.isArray(out[key])) out[key] = out[key].map((m: unknown) => schemaV3(m, spec));
  for (const key of ["not", "items"]) if (out[key] !== undefined) out[key] = schemaV3(out[key], spec);
  if (out.additionalProperties && typeof out.additionalProperties === "object") {
    out.additionalProperties = schemaV3(out.additionalProperties, spec);
  }
  if (out.properties) out.properties = mapValues(out.properties, (p) => schemaV3(p, spec));
  return out;
}

function resolve(schema: Json, spec: Json): Json {
  if (typeof schema?.$ref !== "string") return schema;
  const target = schema.$ref
    .slice(2)
    .split("/")
    .reduce((node: any, part: string) => node?.[part.replaceAll("~1", "/").replaceAll("~0", "~")], spec);
  return target ?? schema;
}

function mapValues(object: Json, fn: (value: any) => any): Json {
  return Object.fromEntries(Object.entries(object).map(([key, value]) => [key, fn(value)]));
}

function contentV3(content: Json | undefined) {
  return content && mapValues(content, (media) => (media.schema ? { ...media, schema: schemaV3(media.schema) } : media));
}

function withSchema(holder: Json) {
  const out = { ...holder };
  if (out.schema) out.schema = schemaV3(out.schema);
  if (out.content) out.content = contentV3(out.content);
  return out;
}

function responseV3(response: Json) {
  const out = { ...response };
  if (out.content) out.content = contentV3(out.content);
  if (out.headers) out.headers = mapValues(out.headers, withSchema);
  return out;
}

function operationV3(operation: Json) {
  const out = { ...operation };
  if (out.parameters) out.parameters = out.parameters.map(withSchema);
  if (out.requestBody) out.requestBody = withSchema(out.requestBody);
  if (out.responses) out.responses = mapValues(out.responses, responseV3);
  return out;
}

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"];

export function downgradeToV3(spec: Json): Json {
  currentSpec = spec;
  const out: Json = { ...spec, openapi: "3.0.4" };
  if (spec.paths) {
    out.paths = mapValues(spec.paths, (item: Json) => {
      const next: Json = { ...item };
      if (next.parameters) next.parameters = next.parameters.map(withSchema);
      for (const method of METHODS) if (next[method]) next[method] = operationV3(next[method]);
      return next;
    });
  }
  const components = spec.components;
  if (components) {
    out.components = { ...components };
    if (components.schemas) out.components.schemas = mapValues(components.schemas, (schema) => schemaV3(schema));
    if (components.parameters) out.components.parameters = mapValues(components.parameters, withSchema);
    if (components.requestBodies) out.components.requestBodies = mapValues(components.requestBodies, withSchema);
    if (components.responses) out.components.responses = mapValues(components.responses, responseV3);
    if (components.headers) out.components.headers = mapValues(components.headers, withSchema);
  }
  return out;
}
