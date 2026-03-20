export const STREAMING_FLAG_INDEX = 7;
export const GEM_FLAG_INDEX = 19;
export const TEMPORARY_CHAT_FLAG_INDEX = 45;

export const DEFAULT_METADATA: Array<string | null> = ["", "", "", null, null, null, null, null, null, ""];

export const Endpoint = {
  GOOGLE: "https://www.google.com",
  INIT: "https://gemini.google.com/app",
  GENERATE:
    "https://gemini.google.com/_/BardChatUi/data/assistant.lamda.BardFrontendService/StreamGenerate",
  ROTATE_COOKIES: "https://accounts.google.com/RotateCookies",
  UPLOAD: "https://content-push.googleapis.com/upload",
  BATCH_EXEC: "https://gemini.google.com/_/BardChatUi/data/batchexecute"
} as const;

export const GRPC = {
  LIST_CHATS: "MaZiqc",
  READ_CHAT: "hNvQHb",
  DELETE_CHAT_1: "GzXR5e",
  DELETE_CHAT_2: "qWymEb",
  LIST_GEMS: "CNgdBe",
  CREATE_GEM: "oMH3Zd",
  UPDATE_GEM: "kHv0Vd",
  DELETE_GEM: "UXcSJb",
  LIST_MODELS: "otAQ7b",
  GET_FULL_SIZE_IMAGE: "c8o8Fe",
  BARD_SETTINGS: "ESY5D"
} as const;

export const Headers = {
  REFERER: {
    Origin: "https://gemini.google.com",
    Referer: "https://gemini.google.com/"
  },
  SAME_DOMAIN: {
    "X-Same-Domain": "1"
  },
  GEMINI: {
    "Content-Type": "application/x-www-form-urlencoded;charset=utf-8",
    Origin: "https://gemini.google.com",
    Referer: "https://gemini.google.com/",
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36"
  },
  ROTATE_COOKIES: {
    "Content-Type": "application/json",
    Origin: "https://accounts.google.com"
  },
  UPLOAD: {
    "Push-ID": "feeds/mcudyrk2a4khkz",
    "x-tenant-id": "bard-storage"
  },
  BATCH_EXEC: {
    "x-goog-ext-525001261-jspb": "[1,null,null,null,null,null,null,null,[4]]",
    "x-goog-ext-73010989-jspb": "[0]"
  }
} as const;

export enum ErrorCode {
  TEMPORARY_ERROR_1013 = 1013,
  USAGE_LIMIT_EXCEEDED = 1037,
  MODEL_INCONSISTENT = 1050,
  MODEL_HEADER_INVALID = 1052,
  IP_TEMPORARILY_BLOCKED = 1060
}

export type ModelDefinition = {
  modelName: string;
  modelHeader: Record<string, string>;
  advancedOnly: boolean;
};

const UNSPECIFIED: ModelDefinition = {
  modelName: "unspecified",
  modelHeader: {},
  advancedOnly: false
};

const PREDEFINED_MODELS: ModelDefinition[] = [
  UNSPECIFIED,
  {
    modelName: "gemini-3-pro",
    modelHeader: {
      "x-goog-ext-525001261-jspb":
        '[1,null,null,null,"9d8ca3786ebdfbea",null,null,0,[4],null,null,1]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: false
  },
  {
    modelName: "gemini-3-flash",
    modelHeader: {
      "x-goog-ext-525001261-jspb": '[1,null,null,null,"fbb127bbb056c959",null,null,0,[4],null,null,1]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: false
  },
  {
    modelName: "gemini-3-flash-thinking",
    modelHeader: {
      "x-goog-ext-525001261-jspb": '[1,null,null,null,"5bf011840784117a",null,null,0,[4],null,null,1]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: false
  },
  {
    modelName: "gemini-3-pro-plus",
    modelHeader: {
      "x-goog-ext-525001261-jspb":
        '[1,null,null,null,"e6fa609c3fa255c0",null,null,0,[4],null,null,4]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: true
  },
  {
    modelName: "gemini-3-flash-plus",
    modelHeader: {
      "x-goog-ext-525001261-jspb":
        '[1,null,null,null,"56fdd199312815e2",null,null,0,[4],null,null,4]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: true
  },
  {
    modelName: "gemini-3-flash-thinking-plus",
    modelHeader: {
      "x-goog-ext-525001261-jspb":
        '[1,null,null,null,"e051ce1aa80aa576",null,null,0,[4],null,null,4]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: true
  },
  {
    modelName: "gemini-3-pro-advanced",
    modelHeader: {
      "x-goog-ext-525001261-jspb":
        '[1,null,null,null,"e6fa609c3fa255c0",null,null,0,[4],null,null,2]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: true
  },
  {
    modelName: "gemini-3-flash-advanced",
    modelHeader: {
      "x-goog-ext-525001261-jspb":
        '[1,null,null,null,"56fdd199312815e2",null,null,0,[4],null,null,2]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: true
  },
  {
    modelName: "gemini-3-flash-thinking-advanced",
    modelHeader: {
      "x-goog-ext-525001261-jspb":
        '[1,null,null,null,"e051ce1aa80aa576",null,null,0,[4],null,null,2]',
      "x-goog-ext-73010989-jspb": "[0]",
      "x-goog-ext-73010990-jspb": "[0]"
    },
    advancedOnly: true
  }
];

export const Model = {
  UNSPECIFIED,
  values(): ModelDefinition[] {
    return PREDEFINED_MODELS.map((item) => ({ ...item, modelHeader: { ...item.modelHeader } }));
  },
  fromName(name: string): ModelDefinition {
    const found = PREDEFINED_MODELS.find((model) => model.modelName === name);
    if (!found) {
      throw new Error(
        `Unknown model name: ${name}. Available models: ${PREDEFINED_MODELS.map((m) => m.modelName).join(", ")}`
      );
    }
    return { ...found, modelHeader: { ...found.modelHeader } };
  },
  fromCustom(model: { modelName: string; modelHeader: Record<string, string> }): ModelDefinition {
    if (!model.modelName || typeof model.modelName !== "string") {
      throw new Error("Custom model must include modelName");
    }
    if (!model.modelHeader || typeof model.modelHeader !== "object") {
      throw new Error("Custom model must include modelHeader object");
    }
    return {
      modelName: model.modelName,
      modelHeader: { ...model.modelHeader },
      advancedOnly: false
    };
  }
};
