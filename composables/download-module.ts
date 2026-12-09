import { downgradeToV3 } from "../utils/openapi-client/downgrade-to-v3";
import { generate as generateFromOpenApi } from "../utils/openapi-client/nswag-axios";

export enum Projects {
  "Sahab" = "Sahab",
  "Dinarak" = "Dinarak",
  "Masar" = "Masar",
  "Bayan" = "Bayan",
  "AmanPay" = "Aman-Pay",
  "AmanPayBusiness" = "Aman-Pay Business",
}

export const CLIENTS_BY_PROJECT: Record<Projects, string[]> = {
  [Projects.Sahab]: [
    "Common",
    "Complaint",
    "Customer",
    "FCExchange",
    "Finance",
    "EntityManagement",
    "Compliance",
    "Utilities",
    "Remittance",
    "Accounting",
    "SystemSettings",
    "DMS",
    "Audit",
    "Wps",
    "EServices",
    "ServiceAggregator",
  ],
  // Only modules the Dinarak backend serves; Complaint, FCExchange, Finance, Utilities, Remittance,
  // custom and Support 404 on both /openapi and its ClientCode endpoint.
  [Projects.Dinarak]: [
    "Common",
    "Customer",
    "EntityManagement",
    "Compliance",
    "Accounting",
    "SystemSettings",
    "Global",
  ],
  [Projects.Masar]: [
    "Vehicle",
    "Pricing",
    "Rental",
    "ExternalCharges",
    "Shared",
    "Support",
    "EntityManagement",
    "FileManagement",
    "SystemSettings",
  ],
  [Projects.Bayan]: [
    "EmployeeManagement",
    "LeaveManagement",
    "Shared",
    "EntityManagement",
    "FileManagement",
    "SystemSettings",
  ],
  [Projects.AmanPay]: [
    "Wallet",
    "Support",
    "EntityManagement",
    "FileManagement",
    "SystemSettings",
  ],
  [Projects.AmanPayBusiness]: [
    "Wallet",
    "WalletBusiness",
    "Remittance",
    "FileManagement",
    "SystemSettings",
  ],
};

export async function downloadModule(module: string, project: Projects) {
  const response = await fetch(
    project === Projects.Sahab
      ? `https://dev.sahabsoft.com/api/Common/ClientCode/GetFile?module=${module}`
      : project === Projects.Dinarak
        ? `https://dev-dinarak.asasstech.com:443/api/Global/ClientCode/Get?module=${module}`
        : project === Projects.Masar
          ? `https://dev.masarcars.com/ClientCode/Generate?module=${module}`
          : project === Projects.Bayan
            ? `https://dev-bayan.asasstech.com:443/ClientCode/Generate?module=${module}`
            : project === Projects.AmanPay
              ? `https://dev-amanpay.asasstech.com:443/ClientCode/Generate?module=${module}`
              : `https://dev-amanpay-business.asasstech.com:443/ClientCode/Generate?module=${module}`,
  );

  if (!response.ok) {
    throw new Error(`Failed to download module: ${response.statusText}`);
  }
  return await response.text(); // Use .json() or .blob() if needed
}

// Hosts that serve each module's OpenAPI document at /openapi/{module}.json, for
// `--source openapi`.
const OPENAPI_HOSTS: Partial<Record<Projects, string>> = {
  [Projects.Sahab]: "https://dev.sahabsoft.com",
  [Projects.Dinarak]: "https://dev-dinarak.asasstech.com",
  [Projects.Masar]: "https://dev.masarcars.com",
  [Projects.Bayan]: "https://dev-bayan.asasstech.com",
  [Projects.AmanPay]: "https://dev-amanpay.asasstech.com",
  [Projects.AmanPayBusiness]: "https://dev-amanpay-business.asasstech.com",
};

export async function downloadOpenApi(module: string, project: Projects) {
  const host = OPENAPI_HOSTS[project];
  if (!host) throw new Error(`No OpenAPI host is known for ${project}.`);
  const response = await fetch(`${host}/openapi/${module}.json`);
  if (!response.ok) {
    throw new Error(`Failed to download the OpenAPI document: ${response.statusText}`);
  }
  return await response.json();
}

// How each backend turns its OpenAPI document into the NSwag client today, so `--source openapi`
// reproduces it exactly:
// - toolchainVersion/axiosJsonParse: the NSwag build. 14.7 dropped the JSON.parse around Axios
//   responses.
// - downgradeToV3: FikraTech.CleanArchitecture's ClientCodeGenerator serializes the document as
//   OpenAPI 3.0 before NSwag reads it (see utils/openapi-client/downgrade-to-v3.ts). Masar's own
//   endpoint reads the 3.1 JSON over HTTP instead.
// Dinarak uses the same package pipeline (verified on SystemSettings; Customer differs only in
// the name NSwag gives two inline nullable number responses, Anonymous vs our Response, which no
// consumer uses). Bayan isn't verified: its ClientCode endpoint fails, so its entry is a best guess.
const NSWAG_14_6 = "14.6.3.0 (NJsonSchema v11.5.2.0 (Newtonsoft.Json v13.0.0.0))";
const NSWAG_14_7 = "14.7.1.0 (NJsonSchema v11.6.1.0 (Newtonsoft.Json v13.0.0.0))";

export const NSWAG_BUILD_BY_PROJECT: Record<
  Projects,
  { toolchainVersion: string; axiosJsonParse: boolean; downgradeToV3: boolean }
> = {
  [Projects.Sahab]: { toolchainVersion: NSWAG_14_6, axiosJsonParse: true, downgradeToV3: true },
  [Projects.Dinarak]: { toolchainVersion: NSWAG_14_6, axiosJsonParse: true, downgradeToV3: true },
  [Projects.Masar]: { toolchainVersion: NSWAG_14_6, axiosJsonParse: true, downgradeToV3: false },
  [Projects.Bayan]: { toolchainVersion: NSWAG_14_6, axiosJsonParse: true, downgradeToV3: true },
  [Projects.AmanPay]: { toolchainVersion: NSWAG_14_7, axiosJsonParse: false, downgradeToV3: true },
  [Projects.AmanPayBusiness]: { toolchainVersion: NSWAG_14_7, axiosJsonParse: false, downgradeToV3: true },
};

// Where the NSwag client text comes from:
// - openapi: download /openapi/{module}.json and build the client with our own port of NSwag.
//   It carries the fixes the backends' NSwag lacks, such as binary properties typed as
//   FileParameter instead of string (AB#13011).
// - nswag: download the backend's own NSwag client, for as long as backends keep that endpoint.
// The CLI and the browser UI both go through here, so they can't produce different clients.
export type ClientSource = "openapi" | "nswag";

export async function downloadClientCode(
  module: string,
  project: Projects,
  source: ClientSource = "openapi",
): Promise<string> {
  if (source === "nswag") return downloadModule(module, project);
  const build = NSWAG_BUILD_BY_PROJECT[project];
  const spec = await downloadOpenApi(module, project);
  return generateFromOpenApi(build.downgradeToV3 ? downgradeToV3(spec) : spec, build);
}
