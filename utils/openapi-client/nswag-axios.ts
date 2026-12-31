// Port of NSwag 14.6.x TypeScriptClientGenerator (Axios template, interface DTOs) for the settings
// our backends use:
//   TypeStyle = Interface, DateTimeType = String, NullValue = Null, Template = Axios,
//   UseAbortSignal = true, OperationNameGenerator = MultipleClientsFromPathSegments.
// Only the code paths reachable with those settings are ported. Anything else throws, so an
// unsupported spec fails loudly instead of producing silently different output.

type Schema = Record<string, any>;

export interface GenerateOptions {
  /** Text after "Generated using the NSwag toolchain v" in the header comment. */
  toolchainVersion?: string;
  /** Default base URL written into each client constructor. Defaults to servers[0].url. */
  baseUrl?: string;
  /** NSwag >= 14.7 stopped wrapping Axios responses in JSON.parse (axios already parses them). */
  axiosJsonParse?: boolean;
}

const NONE = 0, ARRAY = 1, BOOLEAN = 2, INTEGER = 4, NULL = 8, NUMBER = 16, OBJECT = 32, STRING = 64, FILE = 128;
const TYPE_FLAGS: Record<string, number> = {
  array: ARRAY, boolean: BOOLEAN, integer: INTEGER, null: NULL, number: NUMBER, object: OBJECT, string: STRING, file: FILE,
};

// ---------------------------------------------------------------- ConversionUtilities

function camel(input: string, firstMustBeAlpha: boolean, mode: "upper" | "lower"): string {
  if (!input) return "";
  if (input.includes(" ") || input.includes("/")) input = input.replaceAll(" ", "_").replaceAll("/", "_");
  const isDigit = (c: string) => /\p{Nd}/u.test(c);
  if (!input.includes("-")) {
    const c = input[0]!;
    if (isDigit(c)) return firstMustBeAlpha ? "_" + input : input;
    const f = mode === "upper" ? c.toUpperCase() : c.toLowerCase();
    return f !== c ? f + input.slice(1) : input;
  }
  let out = "";
  let flag = false;
  for (let i = 0; i < input.length; i++) {
    let c = input[i]!;
    if (c === "-") flag = true;
    else if (flag) { out += c.toUpperCase(); flag = false; }
    else {
      if (i === 0) {
        if (firstMustBeAlpha && isDigit(c)) out += "_";
        else if (mode === "upper") c = c.toUpperCase();
        else c = c.toLowerCase();
      }
      out += c;
    }
  }
  return out;
}
const upperCamel = (s: string, alpha: boolean) => camel(s, alpha, "upper");
const lowerCamel = (s: string, alpha: boolean) => camel(s, alpha, "lower");
const trimWs = (s: string | undefined | null) => (s ?? "").replace(/^[\n\r\t ]+|[\n\r\t ]+$/g, "");

function stringLiteral(input: string): string {
  const map: Record<string, string> = {
    "'": "\\'", '"': '\\"', "\\": "\\\\", "\0": "\\0", "\x07": "\\a", "\b": "\\b",
    "\f": "\\f", "\n": "\\n", "\r": "\\r", "\t": "\\t", "\v": "\\v",
  };
  let out = "";
  for (const ch of input) {
    for (let i = 0; i < ch.length; i++) {
      const c = ch[i]!;
      if (map[c] !== undefined) out += map[c];
      else if (c >= " " && c <= "~") out += c;
      else out += "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0");
    }
  }
  return out;
}

function removeLineBreaks(text: string | undefined): string {
  return (text ?? "")
    .replaceAll("\r", "")
    .replaceAll("\n", " \n")
    .replaceAll("\n ", "\n")
    .replaceAll("  \n", " \n")
    .replaceAll("\n", "")
    .replace(/^[\n\t ]+|[\n\t ]+$/g, "");
}

// ---------------------------------------------------------------- JsonSchema model

class Doc {
  root: any;
  constructor(root: any) { this.root = root; }

  deref(s: Schema): Schema | undefined {
    const ref = s?.$ref;
    if (typeof ref !== "string") return undefined;
    if (!ref.startsWith("#/")) throw new Error(`Unsupported $ref ${ref}`);
    let node = this.root;
    for (const part of ref.slice(2).split("/")) node = node?.[part.replaceAll("~1", "/").replaceAll("~0", "~")];
    if (node === undefined) throw new Error(`Unresolved $ref ${ref}`);
    return node;
  }

  type(s: Schema): number {
    const t = s.type;
    if (t === undefined) return NONE;
    if (Array.isArray(t)) return t.reduce((a: number, x: string) => a | (TYPE_FLAGS[x] ?? NONE), NONE);
    return TYPE_FLAGS[t] ?? NONE;
  }

  oneOf(s: Schema): Schema[] { return s.oneOf ?? []; }
  anyOf(s: Schema): Schema[] { return s.anyOf ?? []; }
  allOf(s: Schema): Schema[] { return s.allOf ?? []; }
  props(s: Schema): Record<string, Schema> { return s.properties ?? {}; }
  isEnum(s: Schema): boolean { return Array.isArray(s.enum) && s.enum.length > 0; }
  addlSchema(s: Schema): Schema | undefined {
    return s.additionalProperties && typeof s.additionalProperties === "object" ? s.additionalProperties : undefined;
  }
  allowAddl(s: Schema): boolean { return s.additionalProperties !== false; }
  patternProps(s: Schema): number { return Object.keys(s.patternProperties ?? {}).length; }

  private onlyOne(s: Schema, which: "allOf" | "oneOf" | "anyOf"): boolean {
    const others = (["allOf", "oneOf", "anyOf"] as const).filter((k) => k !== which);
    return this.type(s) === NONE &&
      others.every((k) => (s[k] ?? []).length === 0) &&
      Object.keys(this.props(s)).length === 0 &&
      this.patternProps(s) === 0 &&
      this.addlSchema(s) === undefined &&
      s.multipleOf === undefined &&
      !this.isEnum(s) &&
      (s[which] ?? []).length === 1 &&
      this.hasReference(s[which][0]);
  }

  hasReference(s: Schema): boolean {
    return s.$ref !== undefined || this.onlyOne(s, "allOf") || this.onlyOne(s, "oneOf") || this.onlyOne(s, "anyOf");
  }

  actual(s: Schema, seen: Set<Schema> = new Set()): Schema {
    if (!this.hasReference(s)) return s;
    if (seen.has(s)) throw new Error("Cyclic references detected.");
    seen.add(s);
    if (this.onlyOne(s, "allOf")) return this.actual(s.allOf[0], seen);
    if (this.onlyOne(s, "oneOf")) return this.actual(s.oneOf[0], seen);
    if (this.onlyOne(s, "anyOf")) return this.actual(s.anyOf[0], seen);
    const target = this.deref(s);
    return target ? this.actual(target, seen) : s;
  }

  actualType(s: Schema): Schema {
    const schema = this.deref(s) ?? s;
    const allOf = this.allOf(schema);
    if (allOf.length > 1) throw new Error("allOf inheritance is not supported");
    const nonNull = this.oneOf(schema).find((o) => !this.isNullable(o));
    return nonNull ? this.actual(nonNull) : this.actual(s);
  }

  isNullable(s: Schema): boolean {
    if (s.nullable === true) return true;
    if (this.isEnum(s) && s.enum.includes(null)) return true;
    const t = this.type(s);
    if (t & NULL) return true;
    if (t === NONE) for (const o of this.oneOf(s)) if (this.isNullable(o)) return true;
    const a = this.actual(s);
    if (a !== s && this.isNullable(a)) return true;
    const at = this.actualType(s);
    if (at !== s && this.isNullable(at)) return true;
    return false;
  }

  isBinary(s: Schema): boolean {
    const t = this.type(s);
    return (t & FILE) !== 0 || ((t & STRING) !== 0 && s.format === "binary");
  }
  // A nullable reference to a file, `oneOf: [{$ref: IFormFile}]`. IFormFile is itself nullable,
  // so removeNullability and actualType never unwrap that oneOf.
  isNullableFileRef(s: Schema): boolean {
    const [only, ...rest] = this.oneOf(s);
    return only !== undefined && rest.length === 0 && this.isBinary(this.actual(only));
  }
  isArray(s: Schema): boolean { return (this.type(s) & ARRAY) !== 0 && !(Array.isArray(s.items) && s.items.length > 0); }
  isTuple(s: Schema): boolean { return (this.type(s) & ARRAY) !== 0 && Array.isArray(s.items) && s.items.length > 0; }
  item(s: Schema): Schema | undefined { return s.items && !Array.isArray(s.items) ? s.items : undefined; }
  hasActualProps(s: Schema): boolean {
    if (this.allOf(s).length > 0) throw new Error("allOf inheritance is not supported");
    return Object.keys(this.props(s)).length > 0;
  }
  isDictionary(s: Schema): boolean {
    return (this.type(s) & OBJECT) !== 0 && !this.hasActualProps(s) && (this.addlSchema(s) !== undefined || this.patternProps(s) > 0);
  }
  isAnyType(s: Schema): boolean {
    const t = this.type(s);
    return ((t & OBJECT) !== 0 || t === NONE) &&
      s.$ref === undefined &&
      this.allOf(s).length === 0 && this.anyOf(s).length === 0 && this.oneOf(s).length === 0 &&
      !this.hasActualProps(s) && this.patternProps(s) === 0 && this.addlSchema(s) === undefined &&
      s.multipleOf === undefined && !this.isEnum(s);
  }
  hasTypeNameTitle(s: Schema): boolean { return typeof s.title === "string" && /^[a-zA-Z0-9_]*$/.test(s.title) && s.title !== ""; }
}

// ---------------------------------------------------------------- DefaultTypeNameGenerator

function lastSegment(input: string | undefined): string | undefined {
  if (input == null) return input;
  const i = input.lastIndexOf(".");
  return i !== -1 ? input.slice(i + 1) : input;
}

function removeIllegalCharacters(name: string): string {
  const isLetterOrUnderscore = (c: string) => /[A-Za-z_]/.test(c);
  const isDigit = (c: string) => /\p{Nd}/u.test(c);
  let invalid = false;
  for (let i = 0; i < name.length; i++) {
    const c = name[i]!;
    if (i === 0 && (!isLetterOrUnderscore(c) || isDigit(c))) { invalid = true; break; }
    if (!isLetterOrUnderscore(c) && !isDigit(c)) { invalid = true; break; }
  }
  if (!invalid) return name;
  throw new Error(`Type name "${name}" needs illegal-character cleanup, which is not ported`);
}

class TypeNameGenerator {
  doc: Doc;
  constructor(doc: Doc) { this.doc = doc; }

  generate(schema: Schema, hint: string | undefined, reserved: Set<string>): string {
    hint ??= "";
    if (/[\[\]<>, ]/.test(hint)) {
      hint = hint.replaceAll("[", " Of ").replaceAll("]", " ").replaceAll("<", " Of ").replaceAll(">", " ")
        .replaceAll(",", " And ").replaceAll("  ", " ");
      hint = hint.split(" ").map((p) => this.gen(schema, p)).join("");
    }
    let name = this.gen(schema, hint);
    name = name === "" ? name : removeIllegalCharacters(name);
    if (!name || reserved.has(name)) name = this.anonymous(hint, reserved);
    return name;
  }

  private gen(schema: Schema, hint: string): string {
    if (!hint && this.doc.hasTypeNameTitle(schema)) hint = schema.title;
    return upperCamel(lastSegment(hint) ?? "Anonymous", true);
  }

  private anonymous(hint: string, reserved: Set<string>): string {
    if (hint) {
      hint = upperCamel(lastSegment(hint)!, true);
      if (!reserved.has(hint) && hint !== "object") return hint;
      let count = 1, name: string;
      do { count++; name = hint + count; } while (reserved.has(name));
      return name;
    }
    return this.anonymous("Anonymous", reserved);
  }
}

// ---------------------------------------------------------------- TypeScriptTypeResolver

class Resolver {
  doc: Doc;
  names = new Map<Schema, string>();
  reserved = new Set<string>();
  namer: TypeNameGenerator;
  constructor(doc: Doc) { this.doc = doc; this.namer = new TypeNameGenerator(doc); }

  removeNullability(s: Schema): Schema {
    return this.doc.oneOf(s).find((o) => !this.doc.isNullable(o)) ?? s;
  }

  isDefinitionTypeSchema(s: Schema): boolean {
    const d = this.doc;
    if (d.isDictionary(s)) return true; // InlineNamedDictionaries = false
    const t = d.type(s);
    return !d.isTuple(s) && !d.isDictionary(s) && !d.isArray(s) && (d.isEnum(s) || t === NONE || (t & OBJECT) !== 0);
  }

  resolvable(s: Schema): Schema {
    s = this.removeNullability(s);
    return this.isDefinitionTypeSchema(this.doc.actual(s)) ? s : this.doc.actual(s);
  }

  registerDefinitions(defs: Record<string, Schema> | undefined) {
    for (const [key, value] of Object.entries(defs ?? {})) {
      const s = this.doc.actual(value);
      if (this.isDefinitionTypeSchema(s)) this.nameOf(s, key);
    }
  }

  nameOf(s: Schema, hint: string | undefined): string {
    s = this.doc.actual(this.removeNullability(s));
    let name = this.names.get(s);
    if (name === undefined) {
      name = this.namer.generate(s, hint, this.reserved);
      this.names.set(s, name);
      this.reserved.add(name);
    }
    return name;
  }

  resolve(schema: Schema, hint: string | undefined): string {
    const d = this.doc;
    schema = this.resolvable(schema);
    const ats = d.actualType(schema);
    if (d.isAnyType(ats) && d.allOf(schema).length === 0 && !this.names.has(schema) && !d.hasReference(schema)) return "any";
    let type = d.type(ats);
    if (type === NONE && d.isEnum(ats)) type = ats.enum.every((v: any) => Number.isInteger(v)) ? INTEGER : STRING;
    if (type & NUMBER) return "number";
    if ((type & INTEGER) && !d.isEnum(ats)) return "number";
    if (type & BOOLEAN) return "boolean";
    // NSwag types a format: binary property as string; it's an uploaded file (AB#13011).
    if (d.isBinary(ats)) return "FileParameter";
    // NSwag types these as string too. Forms pass a plain File, which objectToFormData accepts.
    if (d.isNullableFileRef(ats)) return "File | FileParameter";
    if ((type & STRING) && !d.isEnum(ats)) return "string";
    if (d.isEnum(ats)) return this.nameOf(schema, hint);
    if (d.type(schema) & ARRAY) return this.resolveArray(schema, hint);
    if (d.isDictionary(schema)) {
      const addl = d.addlSchema(schema);
      const valueType = addl ? this.resolve(addl, undefined) : "any";
      if (schema["x-dictionaryKey"]) throw new Error("x-dictionaryKey is not supported");
      return `{ [key: string]: ${valueType}; }`;
    }
    return this.nameOf(schema, hint);
  }

  private resolveArray(schema: Schema, hint: string | undefined): string {
    const d = this.doc;
    const item = d.item(schema);
    if (item) {
      const itemType = this.resolve(item, hint);
      return `${d.isNullable(item) ? `(${itemType} | null)` : itemType}[]`;
    }
    if (d.isTuple(schema)) throw new Error("Tuples are not supported");
    return "any[]";
  }
}

// ---------------------------------------------------------------- Operations

interface Param {
  name: string;
  kind: "query" | "header" | "path" | "cookie" | "body" | "formData";
  required: boolean;
  schema: Schema | undefined;
  description?: string;
  multi: boolean;
  raw?: Schema;
}

interface OpModel {
  path: string;
  method: string;
  controller: string;
  operationName: string;
  op: Schema;
  params: { p: Param; variable: string; type: string }[];
}

const APP_JSON = /application\/(\S+?)?\+?json;?(\S+)?/;

function lines(...xs: (string | false | undefined)[]): string[] {
  return xs.filter((x): x is string => typeof x === "string");
}

export function generate(spec: any, options: GenerateOptions = {}): string {
  const doc = new Doc(spec);
  const resolver = new Resolver(doc);
  if (spec.openapi === undefined || !String(spec.openapi).startsWith("3.")) throw new Error("Only OpenAPI 3.x is supported");
  resolver.registerDefinitions(spec.components?.schemas);

  const toolchain = options.toolchainVersion ?? "14.6.3.0 (NJsonSchema v11.5.2.0 (Newtonsoft.Json v13.0.0.0))";
  const baseUrl = options.baseUrl ?? spec.servers?.[0]?.url ?? "";

  // --- collect operations (ClientGeneratorBase.GetOperations)
  const all: { path: string; method: string; op: Schema }[] = [];
  for (const [rawPath, item] of Object.entries<Schema>(spec.paths ?? {})) {
    if (item.$ref) throw new Error("Path item $ref is not supported");
    if (item.parameters) throw new Error("Path-level parameters are not supported");
    for (const [method, op] of Object.entries<Schema>(item)) {
      if (!["get", "put", "post", "delete", "options", "head", "patch", "trace"].includes(method)) continue;
      all.push({ path: rawPath, method, op });
    }
  }

  const segments = (path: string) => path.split("/").filter((p) => !p.includes("{") && p.trim() !== "").reverse();
  const clientName = (path: string) => segments(path)[1] ?? "";
  const pathToName = (path: string) => segments(path)[0] ?? "Index";

  const ops: OpModel[] = [];
  for (const { path: rawPath, method, op } of all) {
    const path = rawPath.replace(/^\/+/, "");
    let name = pathToName(path);
    const conflict = all.filter((o) => {
      const p = o.path.replace(/^\/+|\/+$/g, "");
      return clientName(p) === clientName(path) && pathToName(p) === name;
    }).length > 1;
    if (conflict) name += method[0]!.toUpperCase() + method.slice(1);
    name = name.replaceAll(".", "_");
    if (name.endsWith("Async")) name = name.slice(0, -5);
    ops.push(buildOperation(doc, resolver, op, path, method, clientName(path), name));
  }

  // --- render clients grouped by controller, in first-seen order
  const groups = new Map<string, OpModel[]>();
  for (const o of ops) {
    if (!groups.has(o.controller)) groups.set(o.controller, []);
    groups.get(o.controller)!.push(o);
  }
  const clientCode: string[] = [];
  for (const [controller, groupOps] of groups) {
    clientCode.push(renderClient(doc, resolver, controller, groupOps, baseUrl, options.axiosJsonParse ?? true));
  }

  // --- DTO types (GeneratorBase.GenerateTypes)
  const typeCode: string[] = [];
  const processed = new Set<string>();
  for (;;) {
    const missing = [...resolver.names].filter(([, n]) => !processed.has(n));
    if (missing.length === 0) break;
    for (const [schema, name] of missing) {
      processed.add(name);
      typeCode.push(renderType(doc, resolver, schema, name));
    }
  }

  const requiresFileParameter = all.some(({ op }) => {
    const params: Schema[] = op.parameters ?? [];
    if (params.some((p) => doc.isBinary(doc.actualType(paramSchema(doc, p) ?? {})))) return true;
    for (const media of Object.values<Schema>(op.requestBody?.content ?? {})) {
      const s = media.schema;
      if (!s) continue;
      if (doc.isBinary(s)) return true;
      // NSwag checks Schema.ActualProperties, which doesn't follow a $ref: a body that is a bare
      // $ref never counts here, even when the referenced schema has file properties.
      const props = doc.props(s);
      if (Object.values(props).some((p) => doc.isBinary(p) || (doc.item(p) && doc.isBinary(doc.item(p)!)))) return true;
    }
    return false;
  });
  const requiresFileResponse = ops.some((o) => Object.values<Schema>(o.op.responses ?? {}).some((r) => responseIsBinary(doc, o.op, r)));
  if (requiresFileResponse) throw new Error("Binary responses are not supported yet");

  const out: string[] = [];
  out.push(
    "//----------------------",
    "// <auto-generated>",
    `//     Generated using the NSwag toolchain v${toolchain} (http://NSwag.org)`,
    "// </auto-generated>",
    "//----------------------",
    "",
    "/* eslint-disable */",
    "// ReSharper disable InconsistentNaming",
    "",
    "import axios, { AxiosError } from 'axios';",
    "import type { AxiosInstance, AxiosRequestConfig, AxiosResponse, CancelToken } from 'axios';",
    "",
  );
  let text = out.join("\n") + "\n" + trimWs(clientCode.join("\n\n")) + "\n\n" + trimWs(typeCode.join("\n\n")) + "\n\n";
  if (requiresFileParameter) {
    text += "export interface FileParameter {\n    data: any;\n    fileName: string;\n}\n\n";
  }
  // RequiresExceptionClass / File.Utilities only render when there is client code.
  if (clientCode.length > 0) text += FOOTER;
  text = text.replaceAll("\r", "").replaceAll("\n\n\n\n", "\n\n").replaceAll("\n\n\n", "\n\n");
  // With no operations NSwag's template leaves the trailing blank lines of the empty sections.
  return clientCode.length > 0 ? text : text.replace(/\n+$/, "\n\n\n");
}

function paramSchema(doc: Doc, p: Schema): Schema | undefined {
  if (p.$ref) throw new Error("Parameter $ref is not supported");
  return p.schema;
}

function buildOperation(doc: Doc, resolver: Resolver, op: Schema, path: string, method: string, controller: string, operationName: string): OpModel {
  const raw: Param[] = (op.parameters ?? []).map((p: Schema) => ({
    name: p.name,
    kind: p.in,
    required: p.required === true,
    schema: paramSchema(doc, p),
    description: p.description,
    multi: false,
    raw: p,
  }));
  if (op.requestBody) {
    const rb = op.requestBody;
    if (rb.$ref) throw new Error("requestBody $ref is not supported");
    const first = Object.values<Schema>(rb.content ?? {})[0];
    raw.push({
      name: rb["x-name"] ?? "body",
      kind: "body",
      required: rb.required === true,
      schema: first?.schema,
      description: rb.description,
      multi: false,
    });
  }

  // OperationModelBase.GetActualParameters
  let params = [...raw];
  const formSchema = op.requestBody?.content?.["multipart/form-data"]?.schema;
  const formProps = formSchema ? doc.props(doc.actual(formSchema)) : {};
  if (Object.keys(formProps).length > 0) {
    params = params.filter((p) => !isBinaryBodyParameter(doc, op, p));
    for (const [name, s] of Object.entries(formProps)) {
      params.push({
        name, kind: "formData", required: false, schema: s, description: s.description,
        multi: (doc.type(s) & ARRAY) !== 0 && doc.item(s) !== undefined,
      });
    }
  }

  const varName = (p: Param) => {
    let name = p.name || "unnamed";
    if (!p.name) return "unnamed";
    name = name.replaceAll("-", "_").replaceAll(".", "_").replaceAll(":", "_")
      .replaceAll("$", "").replaceAll("@", "").replaceAll("[", "").replaceAll("]", "");
    return lowerCamel(name, true);
  };
  const kindName: Record<string, string> = { query: "Query", header: "Header", path: "Path", cookie: "Cookie", body: "Body", formData: "FormData" };

  const models = params.map((p) => {
    let variable = varName(p);
    if (raw.filter((x) => varName(x) === variable).length > 1) variable += kindName[p.kind];
    return { p, variable, type: resolveParameterType(doc, resolver, op, p) };
  });
  return { path, method, controller, operationName, op, params: models };
}

function isBinaryBodyParameter(doc: Doc, op: Schema, p: Param): boolean {
  if (p.kind !== "body") return false;
  const content: Record<string, Schema> = op.requestBody?.content ?? {};
  const keys = Object.keys(content);
  if (keys.some((k) => k.includes("application/xml")) && !keys.some((k) => APP_JSON.test(k))) return false; // xml body
  const entries = Object.entries(content);
  return (content["multipart/form-data"] !== undefined || entries.some(([, m]) => !m.schema || doc.isBinary(m.schema))) &&
    !entries.some(([k, m]) => k.includes("*/*") && !(m.schema && doc.isBinary(m.schema))) &&
    !entries.some(([k, m]) => APP_JSON.test(k) && !(m.schema && doc.isBinary(m.schema)));
}

function resolveParameterType(doc: Doc, resolver: Resolver, op: Schema, p: Param): string {
  if (isBinaryBodyParameter(doc, op, p)) return "Blob";
  const schema = doc.actual(p.schema ?? {});
  if (doc.type(schema) === ARRAY && doc.item(schema) && doc.isBinary(doc.item(schema)!)) return "FileParameter[]";
  if (doc.isBinary(schema)) return p.multi && !(doc.type(schema) & ARRAY) ? "FileParameter[]" : "FileParameter";
  const hint = !doc.hasTypeNameTitle(schema) ? upperCamel(p.name, true) : undefined;
  return resolver.resolve(schema, hint);
}

function paramNullable(doc: Doc, p: Param): boolean {
  if (p.raw?.nullable !== undefined) return p.raw.nullable === true;
  return p.schema ? doc.isNullable(p.schema) : false;
}

function successResponse(op: Schema): [string, Schema] | undefined {
  const responses = op.responses ?? {};
  let firstOther: [string, Schema] | undefined;
  let def: Schema | undefined;
  for (const [code, r] of Object.entries<Schema>(responses)) {
    if (r.$ref) throw new Error("Response $ref is not supported");
    if (code === "200") return [code, r];
    if (!firstOther && /^2\d\d$/.test(code)) firstOther = [code, r];
    else if (code === "default") def = r;
  }
  return firstOther ?? (def ? ["default", def] : undefined);
}

function responseSchema(r: Schema): Schema | undefined {
  return Object.values<Schema>(r.content ?? {}).find((m) => m.schema != null)?.schema;
}

const CANNOT_BE_BINARY = (k: string) => k.includes("application/json") || k.includes("text/plain") || APP_JSON.test(k);

function responseIsBinary(doc: Doc, op: Schema, r: Schema): boolean {
  for (const [code, other] of Object.entries<Schema>(op.responses ?? {})) {
    if (other !== r || code === "204") continue;
    const content: Record<string, Schema> = r.content ?? {};
    const entries = Object.entries(content);
    if (entries.length > 0) {
      if (entries.every(([, m]) => m.schema && doc.isBinary(doc.actual(m.schema)))) return true;
      const contentIsBinary = entries.every(([, m]) => {
        const a = m.schema ? doc.actual(m.schema) : undefined;
        return !a || doc.isAnyType(a) || doc.isBinary(a);
      }) && !entries.some(([k]) => CANNOT_BE_BINARY(k));
      if (contentIsBinary) return true;
    }
    break;
  }
  return false;
}

function responseIsEmpty(doc: Doc, op: Schema, r: Schema): boolean {
  return Object.keys(r.content ?? {}).length === 0 && !responseSchema(r) && !responseIsBinary(doc, op, r);
}

// ---------------------------------------------------------------- client rendering

function renderClient(doc: Doc, resolver: Resolver, controller: string, ops: OpModel[], baseUrl: string, jsonParse: boolean): string {
  const cls = upperCamel(controller, false) + "Client";
  const body: string[] = [];
  body.push(
    `export class ${cls} {`,
    "    protected instance: AxiosInstance;",
    "    protected baseUrl: string;",
    "    protected jsonParseReviver: ((key: string, value: any) => any) | undefined = undefined;",
    "",
    "    constructor(baseUrl?: string, instance?: AxiosInstance) {",
    "",
    "        this.instance = instance || axios.create();",
    "",
    `        this.baseUrl = baseUrl ?? "${baseUrl}";`,
    "",
    "    }",
  );
  for (const o of ops) body.push("", ...renderOperation(doc, resolver, o, jsonParse));
  body.push("}");
  return body.join("\n");
}

function renderOperation(doc: Doc, resolver: Resolver, o: OpModel, jsonParse: boolean): string[] {
  const op = o.op;
  const success = successResponse(op);
  const hasResultType = success !== undefined && !responseIsEmpty(doc, op, success[1]);
  let resultType: string;
  {
    if (!success || responseIsEmpty(doc, op, success[1])) resultType = "void";
    else if (responseIsBinary(doc, op, success[1])) resultType = "FileResponse";
    else {
      const s = responseSchema(success[1]);
      const hint = s && doc.hasTypeNameTitle(s) ? undefined : "Response";
      resultType = !s ? "void" : doc.isBinary(doc.actualType(s)) ? "FileResponse" : resolver.resolve(doc.actual(s), hint);
    }
    const nullable = success ? (responseSchema(success[1]) ? doc.isNullable(responseSchema(success[1])!) : false) : false;
    if (nullable && resultType !== "void" && resultType !== "null") resultType += " | null";
  }

  const methodName = lowerCamel(o.operationName, true);
  const methodUpper = upperCamel(o.operationName, false);
  const params = o.params;
  const sig = params.map((m) => {
    const nullable = paramNullable(doc, m.p);
    return `${m.variable}: ${m.type}${nullable ? " | null" : ""}${!m.p.required ? " | undefined" : ""}`;
  });

  const out: string[] = [];
  const I = (n: number) => " ".repeat(n * 4);

  // documentation
  const summary = trimWs(op.summary);
  const resultDescription = success ? trimWs(success[1].description) : "";
  const anyParamDescription = params.some((m) => trimWs(m.p.description) !== "");
  if (summary || resultDescription || anyParamDescription || op.deprecated) {
    out.push(`${I(1)}/**`);
    if (summary) out.push(`${I(1)} * ${summary}`);
    for (const m of params) {
      const desc = trimWs(m.p.description);
      if (desc || !m.p.required) out.push(`${I(1)} * @param ${m.variable}${!m.p.required ? " (optional)" : ""} ${desc}`);
    }
    if (resultDescription) out.push(`${I(1)} * @return ${resultDescription}`);
    if (op.deprecated) out.push(`${I(1)} * @deprecated`);
    out.push(`${I(1)} */`);
  }

  out.push(`${I(1)}${methodName}(${[...sig, "signal?: AbortSignal"].join(", ")}): Promise<${resultType}> {`);

  // request url
  const query = params.filter((m) => m.p.kind === "query");
  if (params.some((m) => m.p.kind === "path" || m.p.kind === "cookie")) throw new Error("Path/cookie parameters are not supported yet");
  out.push(`${I(2)}let url_ = this.baseUrl + "/${o.path}${query.length ? "?" : ""}";`);
  for (const m of query) {
    const v = m.variable;
    const nullable = paramNullable(doc, m.p);
    if (m.p.required) {
      if (nullable) {
        out.push(`${I(2)}if (${v} === undefined)`, `${I(3)}throw new globalThis.Error("The parameter '${v}' must be defined.");`, `${I(2)}else if(${v} !== null)`);
      } else {
        out.push(`${I(2)}if (${v} === undefined || ${v} === null)`, `${I(3)}throw new globalThis.Error("The parameter '${v}' must be defined and cannot be null.");`, `${I(2)}else`);
      }
    } else if (nullable) {
      out.push(`${I(2)}if (${v} !== undefined && ${v} !== null)`);
    } else {
      out.push(`${I(2)}if (${v} === null)`, `${I(3)}throw new globalThis.Error("The parameter '${v}' cannot be null.");`, `${I(2)}else if (${v} !== undefined)`);
    }
    const schema = doc.actual(m.p.schema ?? {});
    const isArray = (doc.type(schema) & ARRAY) !== 0 || m.p.multi;
    const item = doc.item(schema);
    const isObjectArray = isArray && item !== undefined && (doc.type(doc.actual(item)) === OBJECT || doc.isAnyType(doc.actual(item)));
    const isDateOrDateTime = (schema.format === "date" || schema.format === "date-time") && resolver.resolve(schema, undefined) !== "string";
    const itemIsDate = item !== undefined && ["date", "date-time"].includes(doc.actual(item).format) && resolver.resolve(doc.actual(item), undefined) !== "string";
    if (isArray && itemIsDate) {
      out.push(`${I(3)}${v} && ${v}.forEach(item_ => { url_ += "${m.p.name}=" + encodeURIComponent(item_ ? "" + item_. : "null") + "&"; });`);
    } else if (isObjectArray) {
      out.push(
        `${I(3)}${v} && ${v}.forEach((item, index) => {`,
        `${I(3)}    for (const attr in item)`,
        `${I(2)}\t\t\tif (item.hasOwnProperty(attr)) {`,
        `${I(2)}\t\t\t\turl_ += "${m.p.name}[" + index + "]." + attr + "=" + encodeURIComponent("" + (item as any)[attr]) + "&";`,
        `${I(2)}\t\t\t}`,
        `${I(3)}});`,
      );
    } else if (isDateOrDateTime) {
      out.push(`${I(3)}url_ += "${m.p.name}=" + encodeURIComponent(${v} ? "" + ${v}. : "") + "&";`);
    } else if (isArray) {
      out.push(`${I(3)}${v} && ${v}.forEach(item => { url_ += "${m.p.name}=" + encodeURIComponent("" + item) + "&"; });`);
    } else {
      out.push(`${I(3)}url_ += "${m.p.name}=" + encodeURIComponent("" + ${v}) + "&";`);
    }
  }
  out.push(`${I(2)}url_ = url_.replace(/[?&]$/, "");`, "");

  // request body
  const contentParam = params.find((m) => m.p.kind === "body");
  const formParams = params.filter((m) => m.p.kind === "formData");
  const hasBody = contentParam !== undefined || formParams.length > 0;
  const requestContent: Record<string, Schema> = op.requestBody?.content ?? {};
  const consumes = Object.keys(requestContent)[0] ?? "application/json";
  const consumesOnlyFormUrlEncoded = requestContent["application/x-www-form-urlencoded"] !== undefined && requestContent["application/json"] === undefined;
  if (consumesOnlyFormUrlEncoded) throw new Error("x-www-form-urlencoded bodies are not supported yet");
  if (formParams.length > 0) {
    out.push(`${I(2)}const content_ = new FormData();`);
    for (const m of formParams) {
      const v = m.variable;
      const n = m.p.name;
      if (paramNullable(doc, m.p)) out.push(`${I(2)}if (${v} !== null && ${v} !== undefined)`);
      else out.push(`${I(2)}if (${v} === null || ${v} === undefined)`, `${I(3)}throw new globalThis.Error("The parameter '${v}' cannot be null.");`, `${I(2)}else`);
      const schema = doc.actual(m.p.schema ?? {});
      const isArray = (doc.type(schema) & ARRAY) !== 0 || m.p.multi;
      const item = doc.item(schema);
      const isFile = doc.isBinary(schema) || (isArray && item !== undefined && doc.isBinary(item));
      if (isFile) {
        if (isArray) out.push(`${I(3)}${v}.forEach(item_ => content_.append("${n}", item_.data, item_.fileName ? item_.fileName : "${n}") );`);
        else out.push(`${I(3)}content_.append("${n}", ${v}.data, ${v}.fileName ? ${v}.fileName : "${n}");`);
      } else if ((schema.format === "date" || schema.format === "date-time") && resolver.resolve(schema, undefined) !== "string") {
        out.push(`${I(3)}content_.append("${n}", ${v}.toJSON());`);
      } else if (doc.type(doc.actual(schema)) === OBJECT) {
        out.push(`${I(3)}content_.append("${n}", JSON.stringify(${v}));`);
      } else if (isArray) {
        out.push(`${I(3)}${v}.forEach(item_ => content_.append("${n}", item_.toString()));`);
      } else {
        out.push(`${I(3)}content_.append("${n}", ${v}.toString());`);
      }
    }
    out.push("");
  } else if (contentParam) {
    if (isBinaryBodyParameter(doc, op, contentParam.p) || consumes === "text/plain") out.push(`${I(2)}const content_ = ${contentParam.variable};`);
    else if (consumes === "application/x-www-form-urlencoded") throw new Error("x-www-form-urlencoded bodies are not supported yet");
    else out.push(`${I(2)}const content_ = JSON.stringify(${contentParam.variable});`);
    out.push("");
  }

  // options
  const successProduces = (() => {
    if (!success) return undefined;
    const content = success[1].content ?? {};
    if (content["*/*"]) return "*/*";
    if (content["application/json"]) return "application/json";
    return Object.keys(content)[0];
  })();
  const produces = successProduces ?? "application/json";
  const headers = params.filter((m) => m.p.kind === "header");
  const hasAcceptHeader = headers.some((m) => m.p.name.toLowerCase() === "accept");
  out.push(`${I(2)}let options_: AxiosRequestConfig = {`);
  if (hasBody) out.push(`${I(3)}data: content_,`);
  out.push(`${I(3)}method: "${upperCamel(o.method, false).toUpperCase()}",`, `${I(3)}url: url_,`, `${I(3)}headers: {`);
  for (const m of headers) out.push(`${I(4)}"${m.p.name}": ${m.variable} !== undefined && ${m.variable} !== null ? "" + ${m.variable} : "",`);
  if (contentParam !== undefined || consumesOnlyFormUrlEncoded) out.push(`${I(4)}"Content-Type": "${consumes}",`);
  if (hasResultType && !hasAcceptHeader) out.push(`${I(4)}"Accept": "${produces}"`);
  out.push(`${I(3)}},`, `${I(3)}signal`, `${I(2)}};`, "");

  out.push(
    `${I(2)}return this.instance.request(options_).catch((_error: any) => {`,
    `${I(3)}if (isAxiosError(_error) && _error.response) {`,
    `${I(4)}return _error.response;`,
    `${I(3)}} else {`,
    `${I(4)}throw _error;`,
    `${I(3)}}`,
    `${I(2)}}).then((_response: AxiosResponse) => {`,
    `${I(3)}return this.process${methodUpper}(_response);`,
    `${I(2)}});`,
    `${I(1)}}`,
    "",
  );

  // process response
  out.push(
    `${I(1)}protected process${methodUpper}(response: AxiosResponse): Promise<${resultType}> {`,
    `${I(2)}const status = response.status;`,
    `${I(2)}let _headers: any = {};`,
    `${I(2)}if (response.headers && typeof response.headers === "object") {`,
    `${I(3)}for (const k in response.headers) {`,
    `${I(4)}if (response.headers.hasOwnProperty(k)) {`,
    `${I(5)}_headers[k] = response.headers[k];`,
    `${I(4)}}`,
    `${I(3)}}`,
    `${I(2)}}`,
  );
  const responses = Object.entries<Schema>(op.responses ?? {}).sort(([a], [b]) => {
    const x = Number(a), y = Number(b);
    return Number.isInteger(x) && Number.isInteger(y) ? x - y : a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0;
  });
  if (responses.some(([code]) => code === "default")) throw new Error("default responses are not supported yet");
  let prefix = `${I(2)}`;
  for (const [code, r] of responses) {
    if (code !== success?.[0]) throw new Error("Non-success responses are not supported yet");
    out.push(`${prefix}if (status === ${code}) {`);
    out.push(`${I(3)}const _responseText = response.data;`);
    const rs = responseSchema(r);
    if (rs) {
      const content = r.content ?? {};
      const isPlainText = !content["application/json"] && content["text/plain"];
      out.push(`${I(3)}let result${code}: any = null;`, `${I(3)}let resultData${code}  = _responseText;`);
      out.push(isPlainText || !jsonParse ? `${I(3)}result${code} = resultData${code};` : `${I(3)}result${code} = JSON.parse(resultData${code});`);
    }
    out.push(`${I(3)}return Promise.resolve<${resultType}>(${rs ? `result${code}` : "null as any"});`, "");
    prefix = `${I(2)}} else `;
  }
  out.push(
    `${prefix}if (status !== 200 && status !== 204) {`,
    `${I(3)}const _responseText = response.data;`,
    `${I(3)}return throwException("An unexpected server error occurred.", status, _responseText, _headers);`,
    `${I(2)}}`,
    `${I(2)}return Promise.resolve<${resultType}>(null as any);`,
    `${I(1)}}`,
  );
  return out;
}

// ---------------------------------------------------------------- DTO rendering

const VALID_PROPERTY_NAME = /^[a-zA-Z_$][0-9a-zA-Z_$]*$/;

function propertyName(name: string): string {
  if (/["@?.=+]/.test(name)) {
    name = name.replaceAll('"', "").replaceAll("@", "").replaceAll("?", "").replaceAll(".", "-").replaceAll("=", "-").replaceAll("+", "plus");
  }
  name = lowerCamel(name, true);
  if (/[*#:-]/.test(name)) name = name.replaceAll("*", "Star").replaceAll("#", "_").replaceAll(":", "_").replaceAll("-", "_");
  if (["constructor", "init", "fromJS", "toJSON"].includes(name)) return name + "_";
  return name;
}

function renderType(doc: Doc, resolver: Resolver, schema: Schema, name: string): string {
  if (doc.isEnum(schema)) {
    const lines: string[] = [];
    if (schema.description) lines.push(`/** ${removeLineBreaks(schema.description)} */`);
    lines.push(`export enum ${name} {`);
    const isInt = (doc.type(schema) & INTEGER) !== 0;
    const names: string[] = schema["x-enumNames"] ?? schema["x-enum-varnames"] ?? [];
    schema.enum.forEach((value: any, i: number) => {
      if (value === null) return;
      const raw = names.length > i ? names[i]! : isInt ? "_" + value : String(value);
      lines.push(`    ${enumMemberName(raw)} = ${isInt ? String(value) : `"${value}"`},`);
    });
    lines.push("}");
    return lines.join("\n");
  }
  if (doc.allOf(schema).length > 0) throw new Error(`allOf is not supported (${name})`);
  const lines: string[] = [];
  if (schema.description) lines.push(`/** ${removeLineBreaks(schema.description)} */`);
  lines.push(`export interface ${name} {`);
  const required: string[] = schema.required ?? [];
  for (const [propName, prop] of Object.entries(doc.props(schema))) {
    if (prop.description) lines.push(`    /** ${prop.description} */`);
    const pn = propertyName(propName);
    let hint = pn;
    if (doc.isEnum(prop) && !name.includes("Anonymous") && !pn.toLowerCase().startsWith(name.toLowerCase())) {
      hint = name + upperCamel(pn, false);
    }
    const type = resolver.resolve(prop, hint);
    const iname = VALID_PROPERTY_NAME.test(propName) ? propName : `"${propName}"`;
    const optional = !required.includes(propName);
    lines.push(`    ${prop.readOnly ? "readonly " : ""}${iname}${optional ? "?" : ""}: ${type}${doc.isNullable(prop) ? " | null" : ""};`);
  }
  const hasIndexer = doc.isDictionary(schema) || doc.allowAddl(doc.actualType(schema)) || doc.addlSchema(doc.actualType(schema)) !== undefined;
  if (hasIndexer) {
    const addl = doc.addlSchema(schema);
    const valueType = addl ? resolver.resolve(addl, "") : "any";
    lines.push("", `    [key: string]: ${valueType !== "any" ? valueType + " | any" : valueType};`);
  }
  lines.push("}");
  return lines.join("\n");
}

function enumMemberName(name: string): string {
  if (!name) return "Empty";
  const ops: Record<string, string> = { "=": "Eq", "!=": "Ne", ">": "Gt", "<": "Lt", ">=": "Ge", "<=": "Le", "~=": "Approx" };
  name = ops[name] ?? name;
  if (name.startsWith("-")) name = "Minus" + name.slice(1);
  if (name.startsWith("+")) name = "Plus" + name.slice(1);
  if (name.startsWith("_-")) name = "__" + name.slice(2);
  const cleaned = name.replaceAll(":", "-").replaceAll('"', "");
  return upperCamel(cleaned, true).replace(/[^\p{Lu}\p{Ll}\p{Lt}\p{Lm}\p{Lo}\p{Nl}\p{Mn}\p{Mc}\p{Nd}\p{Pc}\p{Cf}]/gu, "_");
}

const FOOTER = `export class ApiException extends Error {
    override message: string;
    status: number;
    response: string;
    headers: { [key: string]: any; };
    result: any;

    constructor(message: string, status: number, response: string, headers: { [key: string]: any; }, result: any) {
        super();

        this.message = message;
        this.status = status;
        this.response = response;
        this.headers = headers;
        this.result = result;
    }

    protected isApiException = true;

    static isApiException(obj: any): obj is ApiException {
        return obj.isApiException === true;
    }
}

function throwException(message: string, status: number, response: string, headers: { [key: string]: any; }, result?: any): any {
    if (result !== null && result !== undefined)
        throw result;
    else
        throw new ApiException(message, status, response, headers, null);
}

function isAxiosError(obj: any): obj is AxiosError {
    return obj && obj.isAxiosError === true;
}`;
