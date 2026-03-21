import { randomInt, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { request, ProxyAgent } from "undici";

import {
  DEFAULT_METADATA,
  Endpoint,
  ErrorCode,
  GEM_FLAG_INDEX,
  GRPC,
  Headers,
  Model,
  type ModelDefinition,
  STREAMING_FLAG_INDEX,
  TEMPORARY_CHAT_FLAG_INDEX
} from "./constants.js";
import {
  APIError,
  AuthError,
  GeminiError,
  ModelInvalid,
  TemporarilyBlocked,
  TimeoutError,
  UsageLimitExceeded
} from "./errors.js";
import {
  type AvailableModel,
  type Candidate,
  type ChatHistory,
  type ChatInfo,
  type ChatMetadata,
  type ChatTurn,
  GeneratedMedia,
  GeneratedImage,
  GeneratedVideo,
  type Gem,
  ModelOutput,
  WebImage
} from "./types.js";
import { getAccessToken, rotate1PsidTs } from "./utils/auth.js";
import { CookieJar } from "./utils/cookies.js";
import { extractJsonFromResponse, getDeltaByFpLen, getNestedValue, parseResponseByFrame } from "./utils/parsing.js";
import { parseFileName, uploadFile, type Uploadable } from "./utils/upload.js";

type BatchRPC = {
  rpcid: string;
  payload: string;
  identifier?: string;
};

type ClientOptions = {
  secure1psid?: string;
  secure1psidts?: string;
  cookies?: Record<string, string>;
  proxy?: string;
  verify?: boolean;
};

type InitOptions = {
  timeout?: number;
  autoRefresh?: boolean;
  refreshInterval?: number;
};

type GenerateOptions = {
  files?: Uploadable[];
  model?: ModelDefinition | string | { modelName: string; modelHeader: Record<string, string> };
  gem?: Gem | string;
  chat?: ChatSession;
  temporary?: boolean;
  language?: string;
};

export class GeminiClient {
  private readonly jar: CookieJar;
  private readonly proxy?: string;
  private readonly verify: boolean;
  private dispatcher?: ProxyAgent;

  private running = false;
  private accessToken: string | null = null;
  private buildLabel: string | null = null;
  private sessionId: string | null = null;
  private timeout = 300_000;

  private autoRefresh = true;
  private refreshInterval = 540_000;
  private refreshTimer: NodeJS.Timeout | null = null;

  private reqid = randomInt(10_000, 99_999);
  private availableModels: AvailableModel[] | null = null;
  private recentChats: ChatInfo[] | null = null;

  public constructor(options: ClientOptions = {}) {
    this.jar = new CookieJar(options.cookies);
    this.proxy = options.proxy;
    this.verify = options.verify ?? true;

    if (options.secure1psid) {
      this.jar.set("__Secure-1PSID", options.secure1psid);
    }
    if (options.secure1psidts) {
      this.jar.set("__Secure-1PSIDTS", options.secure1psidts);
    }

    if (this.proxy) {
      this.dispatcher = new ProxyAgent(this.proxy);
    }
  }

  public async init(options: InitOptions = {}): Promise<void> {
    if (this.running) {
      return;
    }

    this.timeout = (options.timeout ?? 300) * 1000;
    this.autoRefresh = options.autoRefresh ?? true;
    this.refreshInterval = Math.max((options.refreshInterval ?? 540) * 1000, 60_000);

    const auth = await getAccessToken(this.jar, this.proxy, this.verify);
    await rotate1PsidTs(this.jar, this.proxy);

    this.accessToken = auth.accessToken;
    this.buildLabel = auth.buildLabel;
    this.sessionId = auth.sessionId;
    this.running = true;

    await this.initRpc();

    if (this.autoRefresh) {
      this.startAutoRefresh();
    }
  }

  public async close(): Promise<void> {
    this.running = false;
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  public startChat(input: {
    metadata?: Array<string | null>;
    cid?: string;
    rid?: string;
    rcid?: string;
    model?: ModelDefinition | string | { modelName: string; modelHeader: Record<string, string> };
    gem?: Gem | string;
  } = {}): ChatSession {
    return new ChatSession(this, input);
  }

  public async generateContent(prompt: string, options: GenerateOptions = {}): Promise<ModelOutput> {
    let last: ModelOutput | null = null;
    for await (const chunk of this.generateContentStream(prompt, options)) {
      last = chunk;
    }

    if (!last) {
      throw new GeminiError("No output data found in response.");
    }

    return last;
  }

  public async *generateContentStream(prompt: string, options: GenerateOptions = {}): AsyncGenerator<ModelOutput> {
    await this.ensureRunning();

    if (!prompt.trim()) {
      throw new Error("Prompt cannot be empty.");
    }

    const chat = options.chat;
    if (!chat?.cid) {
      this.reqid = randomInt(10_000, 99_999);
    }

    let fileData: unknown[] | null = null;
    if (options.files?.length) {
      await this.sendBardActivity();
      const uploaded = await Promise.all(options.files.map((file) => uploadFile(file, this.proxy)));
      fileData = uploaded.map((url, index) => [[[url], parseFileName(options.files![index])]]);
    }

    await this.sendBardActivity();

    const model = this.resolveModel(options.model);
    const gemId = typeof options.gem === "string" ? options.gem : options.gem?.id;

    const sessionState = {
      lastTexts: new Map<string, string>(),
      lastThoughts: new Map<string, string>(),
      hadResponseData: false,
      originalCid: chat?.cid ?? "",
      originalRcid: chat?.rcid ?? ""
    };

    yield* this.generateInternal({
      prompt,
      fileData,
      model,
      gemId,
      chat,
      temporary: Boolean(options.temporary),
      language: options.language ?? "en",
      sessionState,
      retryLeft: 5
    });
  }

  public async fetchLatestChatResponse(cid: string): Promise<ModelOutput | null> {
    const turns = await this.fetchChatTurns(cid, 10);
    if (!turns?.length) {
      return null;
    }

    const convTurn = turns[turns.length - 1];
    const candidatesList = getNestedValue(convTurn, [3, 0]) as unknown[] | undefined;
    if (!candidatesList?.length) {
      return null;
    }

    const candidateData = getNestedValue(candidatesList, [0]) as unknown;
    const rcid = (getNestedValue(candidateData, [0], "") as string) ?? "";
    const text = (getNestedValue(candidateData, [1, 0], "") as string) ?? "";
    if (!text) {
      return null;
    }

    const turnMetadata = getNestedValue(convTurn, [0]);
    const rid = Array.isArray(turnMetadata) && typeof turnMetadata[1] === "string" ? turnMetadata[1] : "";
    const metadata = rid ? [cid, rid] : [cid];

    return new ModelOutput(metadata, [
      {
        rcid,
        text,
        webImages: [],
        generatedImages: [],
        generatedVideos: [],
        generatedMedia: []
      }
    ]);
  }

  public async deleteChat(cid: string): Promise<void> {
    await this.batchExecute([{ rpcid: GRPC.DELETE_CHAT_1, payload: JSON.stringify([cid]) }]);
    await this.batchExecute([
      {
        rpcid: GRPC.DELETE_CHAT_2,
        payload: JSON.stringify([cid, [1, null, 0, 1]])
      }
    ]);
  }

  public listModels(): AvailableModel[] | null {
    return this.availableModels;
  }

  public listChats(): ChatInfo[] | null {
    return this.recentChats;
  }

  public async readChat(cid: string, limit = 10): Promise<ChatHistory | null> {
    const response = await this.batchExecute([
      {
        rpcid: GRPC.READ_CHAT,
        payload: JSON.stringify([cid, limit, null, 1, [1], [4], null, 1])
      }
    ]);

    const parsed = extractJsonFromResponse(response);
    for (const part of parsed) {
      const bodyString = getNestedValue(part, [2]) as string | undefined;
      if (!bodyString) {
        continue;
      }

      let body: unknown;
      try {
        body = JSON.parse(bodyString);
      } catch {
        continue;
      }

      const turnsData = getNestedValue(body, [0]);
      if (!Array.isArray(turnsData)) {
        continue;
      }

      const turns: ChatTurn[] = [];
      for (const convTurn of turnsData) {
        const rid = (getNestedValue(convTurn, [0, 1], "") as string) ?? "";

        const candidatesList = getNestedValue(convTurn, [3, 0]);
        if (Array.isArray(candidatesList) && candidatesList.length) {
          const outputCandidates: Candidate[] = [];
          for (const candidateData of candidatesList) {
            const rcid = (getNestedValue(candidateData, [0], "") as string) ?? "";
            if (!rcid) {
              continue;
            }

            const parsedCandidate = this.parseCandidate(candidateData, cid, rid, rcid);
            outputCandidates.push({
              rcid,
              text: parsedCandidate.text,
              textDelta: parsedCandidate.text,
              thoughts: parsedCandidate.thoughts,
              thoughtsDelta: parsedCandidate.thoughts,
              webImages: parsedCandidate.webImages,
              generatedImages: parsedCandidate.generatedImages,
              generatedVideos: parsedCandidate.generatedVideos,
              generatedMedia: parsedCandidate.generatedMedia
            });
          }

          if (outputCandidates.length) {
            const modelOutput = new ModelOutput([cid, rid], outputCandidates);
            turns.push({ role: "model", text: modelOutput.text, modelOutput });
          }
        }

        const userText = (getNestedValue(convTurn, [2, 0, 0], "") as string) ?? "";
        if (userText) {
          turns.push({ role: "user", text: userText });
        }
      }

      return { cid, turns };
    }

    return null;
  }

  public async fetchGems(includeHidden = false, language = "en"): Promise<Map<string, Gem>> {
    const response = await this.batchExecute([
      {
        rpcid: GRPC.LIST_GEMS,
        payload: includeHidden ? `[4,['${language}'],0]` : `[3,['${language}'],0]`,
        identifier: "system"
      },
      {
        rpcid: GRPC.LIST_GEMS,
        payload: `[2,['${language}'],0]`,
        identifier: "custom"
      }
    ]);

    const parsed = extractJsonFromResponse(response);
    const predefined = new Array<Gem>();
    const custom = new Array<Gem>();

    for (const part of parsed) {
      const identifier = getNestedValue(part, [-1]) as string | undefined;
      const bodyString = getNestedValue(part, [2]) as string | undefined;
      if (!bodyString) {
        continue;
      }

      let body: unknown;
      try {
        body = JSON.parse(bodyString);
      } catch {
        continue;
      }

      const list = (getNestedValue(body, [2], []) as unknown[]) ?? [];
      for (const item of list) {
        const gem = {
          id: (getNestedValue(item, [0], "") as string) ?? "",
          name: (getNestedValue(item, [1, 0], "") as string) ?? "",
          description: (getNestedValue(item, [1, 1], "") as string) ?? "",
          prompt: ((getNestedValue(item, [2, 0], "") as string) || null) ?? null,
          predefined: identifier === "system"
        };
        if (!gem.id) {
          continue;
        }
        if (identifier === "system") {
          predefined.push(gem);
        } else {
          custom.push(gem);
        }
      }
    }

    const map = new Map<string, Gem>();
    for (const gem of [...predefined, ...custom]) {
      map.set(gem.id, gem);
    }

    return map;
  }

  public async createGem(name: string, prompt: string, description = ""): Promise<Gem> {
    const response = await this.batchExecute([
      {
        rpcid: GRPC.CREATE_GEM,
        payload: JSON.stringify([[name, description, prompt, null, null, null, null, null, 0, null, 1, null, null, null, []]])
      }
    ]);

    const parsed = extractJsonFromResponse(response);
    const bodyString = getNestedValue(parsed, [0, 2], "") as string;
    const body = JSON.parse(bodyString);
    const gemId = (getNestedValue(body, [0], "") as string) ?? "";
    if (!gemId) {
      throw new APIError("Failed to create gem.");
    }

    return { id: gemId, name, description, prompt, predefined: false };
  }

  public async updateGem(gem: Gem | string, name: string, prompt: string, description = ""): Promise<Gem> {
    const gemId = typeof gem === "string" ? gem : gem.id;
    await this.batchExecute([
      {
        rpcid: GRPC.UPDATE_GEM,
        payload: JSON.stringify([
          gemId,
          [name, description, prompt, null, null, null, null, null, 0, null, 1, null, null, null, [], 0]
        ])
      }
    ]);

    return { id: gemId, name, description, prompt, predefined: false };
  }

  public async deleteGem(gem: Gem | string): Promise<void> {
    const gemId = typeof gem === "string" ? gem : gem.id;
    await this.batchExecute([{ rpcid: GRPC.DELETE_GEM, payload: JSON.stringify([gemId]) }]);
  }

  public getCookies(): Record<string, string> {
    return this.jar.toObject();
  }

  private async initRpc(): Promise<void> {
    await this.fetchModels();
    await this.sendBardSettings();
    await this.sendBardActivity();
    await this.fetchRecentChats();
  }

  private async fetchModels(): Promise<void> {
    const response = await this.batchExecute([{ rpcid: GRPC.LIST_MODELS, payload: "[]" }]);
    const parsed = extractJsonFromResponse(response);
    const result: AvailableModel[] = [];

    for (const part of parsed) {
      const bodyString = getNestedValue(part, [2]) as string | undefined;
      if (!bodyString) {
        continue;
      }

      let body: unknown;
      try {
        body = JSON.parse(bodyString);
      } catch {
        continue;
      }

      const models = getNestedValue(body, [15]);
      if (!Array.isArray(models)) {
        continue;
      }

      for (const modelData of models) {
        const modelId = (getNestedValue(modelData, [0], "") as string) ?? "";
        const name = ((getNestedValue(modelData, [10], "") as string) || (getNestedValue(modelData, [1], "") as string)) ?? "";
        const description =
          ((getNestedValue(modelData, [12], "") as string) || (getNestedValue(modelData, [2], "") as string)) ?? "";
        if (!modelId || !name) {
          continue;
        }

        let coreModelName = Model.UNSPECIFIED.modelName;
        for (const enumModel of Model.values()) {
          const marker = enumModel.modelHeader["x-goog-ext-525001261-jspb"] ?? "";
          if (marker && marker.includes(modelId)) {
            coreModelName = enumModel.modelName;
            break;
          }
        }

        result.push({
          id: coreModelName,
          name,
          modelName: coreModelName,
          description
        });
      }

      break;
    }

    this.availableModels = result;
  }

  private async fetchRecentChats(recent = 13): Promise<void> {
    const response1 = await this.batchExecute([
      { rpcid: GRPC.LIST_CHATS, payload: JSON.stringify([recent, null, [1, null, 1]]) }
    ]);
    const response2 = await this.batchExecute([
      { rpcid: GRPC.LIST_CHATS, payload: JSON.stringify([recent, null, [0, null, 1]]) }
    ]);

    const chats: ChatInfo[] = [];
    for (const raw of [response1, response2]) {
      const parsed = extractJsonFromResponse(raw);
      for (const part of parsed) {
        const bodyString = getNestedValue(part, [2]) as string | undefined;
        if (!bodyString) {
          continue;
        }

        let body: unknown;
        try {
          body = JSON.parse(bodyString);
        } catch {
          continue;
        }

        const chatList = getNestedValue(body, [2]);
        if (!Array.isArray(chatList)) {
          continue;
        }

        for (const chatData of chatList) {
          const cid = (getNestedValue(chatData, [0], "") as string) ?? "";
          if (!cid || chats.some((item) => item.cid === cid)) {
            continue;
          }

          const title = (getNestedValue(chatData, [1], "") as string) ?? "";
          const isPinned = Boolean(getNestedValue(chatData, [2], false));
          const timestampData = getNestedValue(chatData, [5]);
          let timestamp = 0;
          if (Array.isArray(timestampData) && timestampData.length >= 2) {
            const seconds = Number(timestampData[0] ?? 0);
            const nanos = Number(timestampData[1] ?? 0);
            timestamp = seconds + nanos / 1e9;
          }

          chats.push({ cid, title, isPinned, timestamp });
        }
      }
    }

    this.recentChats = chats;
  }

  private async sendBardSettings(): Promise<void> {
    await this.batchExecute([
      {
        rpcid: GRPC.BARD_SETTINGS,
        payload: '[[["adaptive_device_responses_enabled","enable_token_streaming","voice_language"]]]'
      }
    ]);
  }

  private async sendBardActivity(): Promise<void> {
    await this.batchExecute([
      {
        rpcid: GRPC.BARD_SETTINGS,
        payload: '[[["bard_activity_enabled"]]]'
      }
    ]);
  }

  private parseCandidate(candidateData: unknown, cid: string, rid: string, rcid: string): {
    text: string;
    thoughts: string;
    webImages: WebImage[];
    generatedImages: GeneratedImage[];
    generatedVideos: GeneratedVideo[];
    generatedMedia: GeneratedMedia[];
  } {
    let text = (getNestedValue(candidateData, [1, 0], "") as string) ?? "";
    if (/^http:\/\/googleusercontent\.com\/card_content\/\d+/.test(text)) {
      text = ((getNestedValue(candidateData, [22, 0], "") as string) || text) ?? text;
    }
    text = text.replace(/http:\/\/googleusercontent\.com\/\w+\/\d+\n*/g, "");

    const thoughts = ((getNestedValue(candidateData, [37, 0, 0], "") as string) || "") ?? "";

    const webImages: WebImage[] = [];
    const webImageList = (getNestedValue(candidateData, [12, 1], []) as unknown[]) ?? [];
    for (const webItem of webImageList) {
      const url = (getNestedValue(webItem, [0, 0, 0], "") as string) ?? "";
      if (!url) {
        continue;
      }
      webImages.push(new WebImage(url, "[Image]", ((getNestedValue(webItem, [0, 4], "") as string) || "") ?? ""));
    }

    const generatedImages: GeneratedImage[] = [];
    const generatedList = (getNestedValue(candidateData, [12, 7, 0], []) as unknown[]) ?? [];
    for (let imgIdx = 0; imgIdx < generatedList.length; imgIdx += 1) {
      const generatedItem = generatedList[imgIdx];
      const url = (getNestedValue(generatedItem, [0, 3, 3], "") as string) ?? "";
      if (!url) {
        continue;
      }
      generatedImages.push(
        new GeneratedImage(
          url,
          `[Generated Image ${imgIdx}]`,
          ((getNestedValue(generatedItem, [0, 3, 2], "") as string) || "") ?? "",
          this.getCookies()
        )
      );
    }

    const generatedVideos: GeneratedVideo[] = [];
    const videoInfo = (getNestedValue(candidateData, [12, 59, 0, 0, 0], []) as unknown[]) ?? [];
    const urls = (getNestedValue(videoInfo, [0, 7], []) as unknown[]) ?? [];
    if (urls.length >= 2) {
      generatedVideos.push(
        new GeneratedVideo(
          String(urls[1] ?? ""),
          String(urls[0] ?? ""),
          "[Generated Video]",
          this.proxy
        )
      );
    }

    const generatedMedia: GeneratedMedia[] = [];
    const mediaData = (getNestedValue(candidateData, [12, 86], []) as unknown[]) ?? [];
    if (mediaData.length) {
      const mp3List = (getNestedValue(mediaData, [0, 1, 7], []) as unknown[]) ?? [];
      const mp4List = (getNestedValue(mediaData, [1, 1, 7], []) as unknown[]) ?? [];
      const mp3Thumb = mp3List.length >= 2 ? String(mp3List[0] ?? "") : "";
      const mp3Url = mp3List.length >= 2 ? String(mp3List[1] ?? "") : "";
      const mp4Thumb = mp4List.length >= 2 ? String(mp4List[0] ?? "") : "";
      const mp4Url = mp4List.length >= 2 ? String(mp4List[1] ?? "") : "";
      if (mp3Url || mp4Url) {
        generatedMedia.push(new GeneratedMedia(mp4Url, mp4Thumb, mp3Url, mp3Thumb, "[Media]", this.proxy));
      }
    }

    void cid;
    void rid;
    void rcid;

    return { text, thoughts, webImages, generatedImages, generatedVideos, generatedMedia };
  }

  private async *generateInternal(args: {
    prompt: string;
    fileData: unknown[] | null;
    model: ModelDefinition;
    gemId?: string;
    chat?: ChatSession;
    temporary: boolean;
    language: string;
    sessionState: {
      lastTexts: Map<string, string>;
      lastThoughts: Map<string, string>;
      hadResponseData: boolean;
      originalCid: string;
      originalRcid: string;
    };
    retryLeft: number;
  }): AsyncGenerator<ModelOutput> {
    const _reqid = this.reqid;
    this.reqid += 100000;

    const messageContent = [args.prompt, 0, null, args.fileData, null, null, 0];
    const innerReq = new Array<unknown>(69).fill(null);
    innerReq[0] = messageContent;
    innerReq[2] = args.chat?.metadata ?? [...DEFAULT_METADATA];
    innerReq[STREAMING_FLAG_INDEX] = 1;
    if (args.gemId) {
      innerReq[GEM_FLAG_INDEX] = args.gemId;
    }
    if (args.temporary) {
      innerReq[TEMPORARY_CHAT_FLAG_INDEX] = 1;
    }
    innerReq[1] = [args.language || "en"];
    innerReq[6] = [0];
    innerReq[10] = 1;
    innerReq[11] = 0;
    innerReq[17] = [[0]];
    innerReq[18] = 0;
    innerReq[27] = 1;
    innerReq[30] = [4];
    innerReq[41] = [1];
    innerReq[53] = 0;
    innerReq[61] = [];
    innerReq[68] = 1;

    const uuid = randomUUID();
    innerReq[59] = uuid;

    const params = new URLSearchParams({
      _reqid: String(_reqid),
      rt: "c"
    });
    if (this.buildLabel) {
      params.set("bl", this.buildLabel);
    }
    if (this.sessionId) {
      params.set("f.sid", this.sessionId);
    }

    const body = new URLSearchParams({
      at: this.accessToken ?? "",
      "f.req": JSON.stringify([null, JSON.stringify(innerReq)])
    });

    const response = await request(`${Endpoint.GENERATE}?${params.toString()}`, {
      method: "POST",
      dispatcher: this.dispatcher,
      headers: {
        ...Headers.GEMINI,
        ...args.model.modelHeader,
        "x-goog-ext-525005358-jspb": `[\"${uuid}\",1]`,
        Cookie: this.jar.toHeader()
      },
      body: body.toString(),
      throwOnError: false,
      headersTimeout: this.timeout,
      bodyTimeout: this.timeout
    });

    const setCookie = response.headers["set-cookie"];
    if (setCookie) {
      this.jar.updateFromHeader(Array.isArray(setCookie) ? setCookie : [setCookie]);
    }

    if (response.statusCode !== 200) {
      throw new APIError(`Failed to generate content. Status: ${response.statusCode}`);
    }

    const decoder = new TextDecoder();
    let buffer = "";
    let hadYield = false;
    const self = this;

    const processParts = async function* (
      parts: unknown[],
      state: typeof args.sessionState,
      chat?: ChatSession
    ): AsyncGenerator<ModelOutput> {
      for (const part of parts) {
        const errorCode = getNestedValue(part, [5, 2, 0, 1, 0]) as number | undefined;
        if (errorCode) {
          switch (errorCode) {
            case ErrorCode.USAGE_LIMIT_EXCEEDED:
              throw new UsageLimitExceeded("Usage limit exceeded for the requested model.");
            case ErrorCode.MODEL_INCONSISTENT:
            case ErrorCode.MODEL_HEADER_INVALID:
              throw new ModelInvalid("Model is inconsistent with history or unavailable.");
            case ErrorCode.IP_TEMPORARILY_BLOCKED:
              throw new TemporarilyBlocked("IP temporarily blocked by Google.");
            case ErrorCode.TEMPORARY_ERROR_1013:
              throw new APIError("Gemini temporary error 1013.");
            default:
              throw new APIError(`Unknown API error code: ${errorCode}`);
          }
        }

        const innerJsonStr = getNestedValue(part, [2]) as string | undefined;
        if (!innerJsonStr) {
          continue;
        }

        let partJson: unknown;
        try {
          partJson = JSON.parse(innerJsonStr);
        } catch {
          continue;
        }

        const metadata = (getNestedValue(partJson, [1], []) as string[]) ?? [];
        if (chat && metadata.length) {
          chat.metadata = metadata;
          state.hadResponseData = true;
        }

        const candidatesList = (getNestedValue(partJson, [4], []) as unknown[]) ?? [];
        const outputCandidates: Candidate[] = [];

        for (let i = 0; i < candidatesList.length; i += 1) {
          const candidateData = candidatesList[i];
          const rcid = (getNestedValue(candidateData, [0], "") as string) ?? "";
          if (!rcid) {
            continue;
          }

          if (chat) {
            chat.rcid = rcid;
          }

          const parsedCandidate = self.parseCandidate(candidateData, chat?.cid ?? "", chat?.rid ?? "", rcid);

          let text = parsedCandidate.text;
          const thoughts = parsedCandidate.thoughts;
          const isFinalChunk = Array.isArray(getNestedValue(candidateData, [2])) || getNestedValue(candidateData, [8, 0], 1) === 2;

          text = text.replace(/http:\/\/googleusercontent\.com\/\w+\/\d+\n*/g, "");

          const lastText = state.lastTexts.get(rcid) ?? state.lastTexts.get(`idx_${i}`) ?? "";
          const [textDelta, newFullText] = getDeltaByFpLen(text, lastText, isFinalChunk);
          const lastThought = state.lastThoughts.get(rcid) ?? state.lastThoughts.get(`idx_${i}`) ?? "";
          const [thoughtDelta, newFullThought] = thoughts
            ? getDeltaByFpLen(thoughts, lastThought, isFinalChunk)
            : ["", ""];

          state.lastTexts.set(rcid, newFullText);
          state.lastTexts.set(`idx_${i}`, newFullText);
          state.lastThoughts.set(rcid, newFullThought);
          state.lastThoughts.set(`idx_${i}`, newFullThought);
          outputCandidates.push({
            rcid,
            text,
            textDelta,
            thoughts: thoughts || null,
            thoughtsDelta: thoughtDelta,
            webImages: parsedCandidate.webImages,
            generatedImages: parsedCandidate.generatedImages,
            generatedVideos: parsedCandidate.generatedVideos,
            generatedMedia: parsedCandidate.generatedMedia
          });
        }

        if (outputCandidates.length) {
          const output = new ModelOutput(metadata, outputCandidates);
          if (chat) {
            chat.lastOutput = output;
          }
          yield output;
        }
      }
    };

    try {
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        if (buffer.startsWith(")]}'")) {
          buffer = buffer.slice(4).trimStart();
        }

        const framed = parseResponseByFrame(buffer);
        buffer = framed.rest;

        for await (const output of processParts(framed.parts, args.sessionState, args.chat)) {
          hadYield = true;
          yield output;
        }
      }

      buffer += decoder.decode();
      if (buffer.trim()) {
        const framed = parseResponseByFrame(buffer);
        for await (const output of processParts(framed.parts, args.sessionState, args.chat)) {
          hadYield = true;
          yield output;
        }
      }

      if (!hadYield) {
        throw new APIError("Stream ended without candidates.");
      }
    } catch (error) {
      if (error instanceof UsageLimitExceeded || error instanceof ModelInvalid || error instanceof TemporarilyBlocked) {
        throw error;
      }

      if (args.chat?.cid && args.retryLeft > 0) {
        const recovered = await this.fetchLatestChatResponse(args.chat.cid);
        if (recovered) {
          if (args.chat) {
            args.chat.metadata = recovered.metadata;
            args.chat.lastOutput = recovered;
          }
          yield recovered;
          return;
        }
      }

      if (args.retryLeft > 0) {
        await sleep((6 - args.retryLeft) * 5000);
        yield* this.generateInternal({ ...args, retryLeft: args.retryLeft - 1 });
        return;
      }

      if (error instanceof APIError || error instanceof GeminiError) {
        throw error;
      }

      if (error instanceof Error && /timeout/i.test(error.message)) {
        throw new TimeoutError(error.message);
      }

      throw new APIError(`Failed to parse stream response: ${String(error)}`);
    }
  }

  private async fetchChatTurns(cid: string, maxTurns = 10): Promise<unknown[] | null> {
    const response = await this.batchExecute([
      {
        rpcid: GRPC.READ_CHAT,
        payload: JSON.stringify([cid, maxTurns, null, 1, [0], [4], null, 1])
      }
    ]);

    const parsed = extractJsonFromResponse(response);
    for (const part of parsed) {
      const bodyString = getNestedValue(part, [2]) as string | undefined;
      if (!bodyString) {
        continue;
      }

      try {
        const body = JSON.parse(bodyString);
        const turns = getNestedValue(body, [0]);
        if (Array.isArray(turns)) {
          return turns;
        }
      } catch {
        continue;
      }
    }

    return null;
  }

  private async batchExecute(payloads: BatchRPC[]): Promise<string> {
    await this.ensureRunning();

    const reqid = this.reqid;
    this.reqid += 100000;

    const params = new URLSearchParams({
      rpcids: payloads.map((item) => item.rpcid).join(","),
      _reqid: String(reqid),
      rt: "c",
      "source-path": "/app"
    });

    if (this.buildLabel) {
      params.set("bl", this.buildLabel);
    }
    if (this.sessionId) {
      params.set("f.sid", this.sessionId);
    }

    const body = new URLSearchParams({
      at: this.accessToken ?? "",
      "f.req": JSON.stringify([
        payloads.map((item) => [item.rpcid, item.payload, null, item.identifier ?? "generic"])
      ])
    });

    const response = await request(`${Endpoint.BATCH_EXEC}?${params.toString()}`, {
      method: "POST",
      dispatcher: this.dispatcher,
      throwOnError: false,
      headers: {
        ...Headers.GEMINI,
        ...Headers.BATCH_EXEC,
        ...Headers.SAME_DOMAIN,
        Cookie: this.jar.toHeader()
      },
      body: body.toString(),
      headersTimeout: this.timeout,
      bodyTimeout: this.timeout
    });

    const setCookie = response.headers["set-cookie"];
    if (setCookie) {
      this.jar.updateFromHeader(Array.isArray(setCookie) ? setCookie : [setCookie]);
    }

    if (response.statusCode !== 200) {
      throw new APIError(`Batch execution failed with status code ${response.statusCode}`);
    }

    return response.body.text();
  }

  private resolveModel(model?: ModelDefinition | string | { modelName: string; modelHeader: Record<string, string> }): ModelDefinition {
    if (!model) {
      return Model.UNSPECIFIED;
    }
    if (typeof model === "string") {
      return Model.fromName(model);
    }
    if ("modelName" in model && "modelHeader" in model) {
      if ("advancedOnly" in model) {
        return {
          modelName: model.modelName,
          modelHeader: { ...model.modelHeader },
          advancedOnly: Boolean(model.advancedOnly)
        };
      }
      return Model.fromCustom(model);
    }
    throw new Error("Invalid model configuration.");
  }

  private startAutoRefresh(): void {
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
    }

    this.refreshTimer = setInterval(() => {
      void rotate1PsidTs(this.jar, this.proxy).catch((error) => {
        if (!(error instanceof AuthError)) {
          return;
        }
      });
    }, this.refreshInterval);
  }

  private async ensureRunning(): Promise<void> {
    if (!this.running) {
      await this.init({
        timeout: this.timeout / 1000,
        autoRefresh: this.autoRefresh,
        refreshInterval: this.refreshInterval / 1000
      });
    }

    if (!this.running || !this.accessToken) {
      throw new APIError("GeminiClient initialization failed.");
    }
  }
}

export class ChatSession {
  private readonly _metadata: ChatMetadata = [...DEFAULT_METADATA];

  public readonly client: GeminiClient;
  public lastOutput: ModelOutput | null = null;
  public model: ModelDefinition | string | { modelName: string; modelHeader: Record<string, string> };
  public gem?: Gem | string;

  public constructor(
    client: GeminiClient,
    input: {
      metadata?: Array<string | null>;
      cid?: string;
      rid?: string;
      rcid?: string;
      model?: ModelDefinition | string | { modelName: string; modelHeader: Record<string, string> };
      gem?: Gem | string;
    } = {}
  ) {
    this.client = client;
    this.model = input.model ?? Model.UNSPECIFIED;
    this.gem = input.gem;

    if (input.metadata) {
      this.metadata = input.metadata;
    }
    if (input.cid) {
      this.cid = input.cid;
    }
    if (input.rid) {
      this.rid = input.rid;
    }
    if (input.rcid) {
      this.rcid = input.rcid;
    }
  }

  public async sendMessage(
    prompt: string,
    options: { files?: Uploadable[]; temporary?: boolean; language?: string } = {}
  ): Promise<ModelOutput> {
    const output = await this.client.generateContent(prompt, {
      files: options.files,
      temporary: options.temporary,
      language: options.language,
      model: this.model,
      gem: this.gem,
      chat: this
    });

    this.lastOutput = output;
    this.metadata = output.metadata;
    this.rcid = output.rcid;
    return output;
  }

  public async *sendMessageStream(
    prompt: string,
    options: { files?: Uploadable[]; temporary?: boolean; language?: string } = {}
  ): AsyncGenerator<ModelOutput> {
    for await (const output of this.client.generateContentStream(prompt, {
      files: options.files,
      temporary: options.temporary,
      language: options.language,
      model: this.model,
      gem: this.gem,
      chat: this
    })) {
      this.lastOutput = output;
      this.metadata = output.metadata;
      this.rcid = output.rcid;
      yield output;
    }
  }

  public chooseCandidate(index: number): ModelOutput {
    if (!this.lastOutput) {
      throw new Error("No previous output data found in this chat session.");
    }
    if (index < 0 || index >= this.lastOutput.candidates.length) {
      throw new Error(`Index ${index} exceeds the number of candidates.`);
    }

    this.lastOutput.chosen = index;
    this.rcid = this.lastOutput.rcid;
    return this.lastOutput;
  }

  public get metadata(): ChatMetadata {
    return this._metadata;
  }

  public set metadata(value: Array<string | null>) {
    for (let i = 0; i < value.length && i < this._metadata.length; i += 1) {
      if (value[i] !== null && value[i] !== undefined) {
        this._metadata[i] = value[i];
      }
    }
  }

  public get cid(): string {
    return this._metadata[0] ?? "";
  }

  public set cid(value: string) {
    this._metadata[0] = value;
  }

  public get rid(): string {
    return this._metadata[1] ?? "";
  }

  public set rid(value: string) {
    this._metadata[1] = value;
  }

  public get rcid(): string {
    return this._metadata[2] ?? "";
  }

  public set rcid(value: string) {
    this._metadata[2] = value;
  }
}
