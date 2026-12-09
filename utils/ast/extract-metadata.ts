import ts from "typescript";
import { exceptClasses } from "../../client-config";

export interface ParamDetails {
  paramName: string;
  paramType: string;
}

export enum HttpMethod {
  GET = "GET",
  POST = "POST",
  PUT = "PUT",
  DELETE = "DELETE",
  PATCH = "PATCH",
  UNKNOWN = "UNKNOWN",
}

export enum MethodType {
  FormData,
  Json,
  Replace,
  AddQueryParam,
}

export interface MethodDetails {
  name: string;
  params: ParamDetails[];
  returnType: string;
  httpMethod: HttpMethod;
  url: string;
  methodType: MethodType;
}

export interface ClassDetails {
  className: string;
  methods: MethodDetails[];
}

export interface InterfaceDetails {
  interfaceName: string;
  code: string;
  attributes: AttributeDetails[];
}

export interface AttributeDetails {
  name: string;
  type: string;
  isReadonly: boolean;
}

export interface EnumDetails {
  name: string;
  code: string;
  values: string[];
}

export function extractClassDetails(
  fileContent: string
): ClassDetails[] {
  const sourceFile = ts.createSourceFile(
    "source.ts",
    fileContent,
    ts.ScriptTarget.Latest
  );

  const classes: ClassDetails[] = [];

  ts.forEachChild(sourceFile, (node) => {
    if (ts.isClassDeclaration(node)) {
      const className = node.name?.text || "";

      // Skip if class is in except array
      if (exceptClasses?.includes(className)) return;

      // console.log(`Found class: ${className}`);

      const methods: MethodDetails[] = [];

      // Extracting methods
      ts.forEachChild(node, (classNode) => {
        if (ts.isMethodDeclaration(classNode)) {
          const methodName = classNode.name.getText(sourceFile);

          // Skip methods starting with "process"
          if (methodName.startsWith("process")) {
            return;
          }

          const params =
            classNode.parameters
              ?.filter(
                (param) =>
                  param.name.getText(sourceFile) !== "branchIdHeader" &&
                  param.name.getText(sourceFile) !== "x_Idempotence_Key" &&
                  param.name.getText(sourceFile) !== "signal"
              )
              .map((param) => ({
                paramName: param.name.getText(sourceFile),
                paramType: param.type?.getText(sourceFile) ?? "unknown",
              })) ?? [];

          const returnType = classNode.type?.getText(sourceFile) ?? "void";

          // Extract method HTTP verb (GET, POST, etc.)
          let httpMethod = HttpMethod.UNKNOWN;
          const bodyText = classNode.body?.getFullText(sourceFile) ?? "";

          const methodMatch = bodyText.match(
            /method:\s*["'](GET|POST|PUT|DELETE|PATCH)["']/i
          );
          if (methodMatch) {
            httpMethod = methodMatch[1].toUpperCase() as HttpMethod;
          }

          // Extract URL
          let url = "";
          const urlMatch = bodyText.match(
            /let url_ = this\.baseUrl \+ "([^"]+)"/
          );
          if (urlMatch) {
            url = urlMatch[1];
          }

          // Detect MethodType
          const methodType = detectMethodType(classNode);

          methods.push({
            name: methodName,
            params,
            returnType,
            httpMethod,
            methodType,
            url,
          });
        }
      });

      classes.push({ className, methods });
    }
  });

  return classes;
}

function detectMethodType(classNode: any) {
  let methodType = MethodType.FormData;
  try {
    // A body decides the mode for every verb. NSwag writes
    // `url_ = url_.replace(/[?&]$/, "")` for any method without query
    // parameters, DELETE included, and then serializes the body into
    // `content_`. Checking the URL line first made a DELETE with a body
    // Replace, and `_handler` sends no body in that mode.
    const contentStatement = classNode.body?.statements?.find(
      (statement: any) =>
        statement?.declarationList?.declarations?.[0]?.name?.text ===
        "content_"
    );
    const initializer =
      contentStatement?.declarationList?.declarations?.[0]?.initializer;

    //
    // Without a body, the URL line decides for every verb too. NSwag builds
    // the query string the same way for a POST as for a GET, so a POST with
    // only query parameters (`TempExpire?id=`) is AddQueryParam and one with
    // none (`Logout`) is Replace. Limiting this to GET and DELETE left both
    // FormData, which moved the query parameters into a multipart body the
    // backend never reads. A `new FormData()` body stays FormData.
    if (initializer?.expression?.name?.text === "stringify") {
      methodType = MethodType.Json;
    } else if (!contentStatement) {
      const secondStatement = classNode.body?.statements?.[1];
      if (secondStatement && "elseStatement" in secondStatement) {
        methodType = MethodType.AddQueryParam;
      } else if (
        secondStatement?.expression?.right?.expression?.name?.text === "replace"
      ) {
        methodType = MethodType.Replace;
      }
    }
  } catch (e) {
    console.warn("Method type extraction failed:", e);
  }
  return methodType;

  // let methodType = MethodType.FormData;
  // try {
  //   if (httpMethod === "GET" || httpMethod === "DELETE") {
  //     if (!!classNode.body.statements?.[1]?.elseStatement) {
  //       methodType = MethodType.AddQueryParam;
  //     } else if (
  //       classNode.body.statements?.[1]?.expression?.right?.expression?.name
  //         ?.text === "replace"
  //     ) {
  //       methodType = MethodType.Replace;
  //     }
  //   } else {
  //     const contentStatement = classNode.body.statements?.find(
  //       (statement) =>
  //         statement?.declarationList?.declarations?.[0]?.name?.text ===
  //         "content_"
  //     );
  //     if (
  //       contentStatement?.declarationList?.declarations?.[0]?.initializer
  //         ?.expression?.name?.text === "stringify"
  //     ) {
  //       methodType = MethodType.Json;
  //     }
  //   }
  // } catch (e) {}
}

export function extractInterfaceDetails(
  fileContent: string
): InterfaceDetails[] {
  const sourceFile = ts.createSourceFile(
    "source.ts",
    fileContent,
    ts.ScriptTarget.Latest
  );

  const interfaces: InterfaceDetails[] = [];

  ts.forEachChild(sourceFile, (node) => {
    if (ts.isInterfaceDeclaration(node)) {
      const interfaceName = node.name?.text || "";
      const attributes: AttributeDetails[] = [];

      ts.forEachChild(node, (interfaceNode) => {
        if (ts.isPropertySignature(interfaceNode)) {
          const attributeName = interfaceNode.name.getText(sourceFile);
          const attributeType =
            interfaceNode.type?.getText(sourceFile) || "unknown";
          attributes.push({
            name: attributeName,
            type: attributeType,
            isReadonly:
              interfaceNode.modifiers?.some(
                (modifier) => modifier.kind === ts.SyntaxKind.ReadonlyKeyword
              ) || false,
          });
        }
      });

      interfaces.push({
        interfaceName,
        attributes,
        code: node.getFullText(sourceFile),
      });
    }
  });

  return interfaces;
}

export function extractEnumDetails(fileContent: string): EnumDetails[] {
  const sourceFile = ts.createSourceFile(
    "source.ts",
    fileContent,
    ts.ScriptTarget.Latest
  );

  const enums: EnumDetails[] = [];

  ts.forEachChild(sourceFile, (node) => {
    if (ts.isEnumDeclaration(node)) {
      const enumName = node.name?.text || "";
      const enumValues = node.members.map((member) =>
        member.name.getText(sourceFile)
      );

      enums.push({
        name: enumName,
        values: enumValues,
        code: node.getFullText(sourceFile),
      });
    }
  });

  return enums;
}
