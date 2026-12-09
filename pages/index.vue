<script setup lang="ts">
import {
  CLIENTS_BY_PROJECT,
  downloadClientCode,
  Projects,
  type ClientSource,
} from "~/composables/download-module";
import { generate } from "~/composables/generate";
import { download } from "~/composables/download";
import FileUpload from "~/components/FileUpload.vue";

definePageMeta({
  middleware: "auth",
});

// const module = useState<Projects>("module");

const clients = CLIENTS_BY_PROJECT;

enum generateType {
  Select = "Select",
  Upload = "Upload",
}
const selectedProject = ref<Projects>(
  (localStorage.getItem("current_project") as Projects) ?? Projects.Sahab
);
const selectedClient = ref(clients[selectedProject.value][0]);

watch(
  () => selectedProject.value,
  () => {
    selectedClient.value = clients[selectedProject.value][0];
    // Store Client
    localStorage.setItem("current_project", selectedProject.value);
  }
);

// OpenAPI is the default, the same as `pnpm generate-api`: the backends' own NSwag client types
// file fields as string. Backend NSwag stays as a fallback for a module whose OpenAPI document fails.
const sourceOptions = [
  { label: "OpenAPI", value: "openapi" },
  { label: "Backend NSwag", value: "nswag" },
];
const selectedSource = ref<ClientSource>(
  localStorage.getItem("client_source") === "nswag" ? "nswag" : "openapi"
);
watch(selectedSource, (source) => localStorage.setItem("client_source", source));

const files = ref<{ name: string; content: string }[]>([]);
const downloadError = ref("");

const downloadLoading = ref(false);
const generateLoading = ref(false);
const generateTime = ref("");

const fileContent = ref();
const generateTypeModel = ref<generateType | "Text">(generateType.Select);
const uploadFileModel = ref();

const moduleNameValue = ref();

async function handleGenerateClicked() {
  if (generateTypeModel.value === generateType.Select) {
    downloadFile();
  } else if (generateTypeModel.value === "Text") {
    selectedClient.value = moduleNameValue.value;
    downloadFile();
  } else if (
    generateTypeModel.value === generateType.Upload &&
    fileContent.value
  ) {
    await generateContent(fileContent.value);
  }
}

async function downloadFile() {
  // Download Module
  downloadLoading.value = true;
  downloadError.value = "";
  let fileContent = "";
  try {
    fileContent = await downloadClientCode(
      selectedClient.value,
      selectedProject.value,
      selectedSource.value
    );
  } catch (e) {
    console.error(e);
    downloadError.value = `Couldn't download ${selectedClient.value} (${selectedSource.value}): ${(e as Error).message}`;
  } finally {
    downloadLoading.value = false;
  }
  if (!fileContent) return;

  await generateContent(fileContent);
}

async function generateContent(fileContent: string) {
  // Generate Content
  generateLoading.value = true;
  const start = performance.now();

  files.value = await generate(
    fileContent,
    selectedClient.value,
    withTanstack.value
  );

  const end = performance.now();
  generateLoading.value = false;
  generateTime.value = ((end - start) / 1000).toFixed(2);
}

const withTanstack = ref(false);
const copied = ref(false);
const runtimeConfig = useRuntimeConfig();
const appVersion = computed(() => runtimeConfig.public.appVersion || "dev");

const copyToClipboard = async () => {
  try {
    const text = files.value[0].content;
    await navigator.clipboard.writeText(text);
    console.log("Copied to clipboard:");
    copied.value = true;
    setTimeout(() => (copied.value = false), 300);
  } catch (err) {
    console.error("Failed to copy: ", err);
  }
};

const handleFileChange = async () => {
  fileContent.value = await uploadFileModel.value?.text();
};

watch(uploadFileModel, handleFileChange);
</script>

<template>
  <div class="grid grid-cols-12 h-screen">
    <div class="col-span-12 w-full items-center flex flex-col gap-5">
      <div class="flex flex-col h-full mt-10 gap-5 justify-center">
        <div class="flex flex-col items-center gap-2">
          <h1 class="text-4xl font-bold">Hello World</h1>
          <span class="text-sm text-gray-500">Version: {{ appVersion }}</span>
        </div>
        <Select
          v-model="selectedProject"
          class="w-52"
          :items="Object.values(Projects)"
          label="Select Project"
        />
        <URadioGroup
          v-model="generateTypeModel"
          orientation="horizontal"
          default-value="Select"
          :items="[generateType.Select, generateType.Upload, 'Text']"
        />
        <Select
          v-if="generateTypeModel === generateType.Select"
          v-model="selectedClient"
          class="w-52"
          :items="clients[selectedProject]"
          label="Select Module"
        />
        <FileUpload
          v-else-if="generateTypeModel === generateType.Upload"
          v-model="uploadFileModel"
        />
        <div v-else class="flex flex-col">
          <label class="text-primary">Enter Module Name</label>
          <UInput v-model="moduleNameValue" placeholder="Enter Module Name" />
        </div>
        <URadioGroup
          v-if="generateTypeModel !== generateType.Upload"
          v-model="selectedSource"
          orientation="horizontal"
          legend="Source"
          :items="sourceOptions"
        />
        <UCheckbox v-model="withTanstack">
          <template #label>
            <div class="text-green-400">With Tanstack</div>
          </template>
        </UCheckbox>
        <UButton
          class="w-52"
          block
          @click="handleGenerateClicked"
          :disabled="downloadLoading || generateLoading"
        >
          <span v-if="downloadLoading">Download Module...</span>
          <span v-else-if="generateLoading">Generating...</span>
          <span v-else>Generate</span>
        </UButton>
        <div v-if="downloadError" class="w-52 text-sm text-red-500">
          {{ downloadError }}
        </div>
        <div v-if="generateTime">Generated In {{ generateTime }} seconds</div>
        <div v-if="generateTime" class="flex flex-col justify-center gap-5">
          <div class="relative w-full">
            <UButton
              class="w-full"
              icon="ic:baseline-content-copy"
              color="neutral"
              variant="outline"
              :ui="{
                base: 'justify-center cursor-pointer',
                leadingIcon: 'px-3',
              }"
              @click="copyToClipboard"
            >
              Copy Client To Clipboard
            </UButton>
            <div v-if="copied" class="absolute w-full h-full top-0 left-0">
              <UBadge
                icon="ic:baseline-content-copy"
                :ui="{
                  base: 'justify-center cursor-pointer',
                  leadingIcon: 'px-3',
                }"
                class="w-full h-full"
                >Copied</UBadge
              >
            </div>
          </div>
          <div class="flex justify-center">Or</div>
          <UButton
            trailing-icon="ic:outline-file-download"
            variant="subtle"
            size="md"
            :ui="{
              base: 'justify-center cursor-pointer',
              trailingIcon: 'px-5',
            }"
            @click="download(withTanstack, selectedClient, files, false)"
          >
            Download
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>
