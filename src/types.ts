import { mkdir, writeFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import { request } from "undici";

export type ChatMetadata = Array<string | null>;

export type Gem = {
  id: string;
  name: string;
  description?: string | null;
  prompt?: string | null;
  predefined: boolean;
};

export type RPCData = {
  rpcid: string;
  payload: string;
  identifier?: string;
};

export type ConversationTurn = {
  rid: string;
  userPrompt: string;
  assistantResponse: string;
  rcid: string;
  thoughts?: string | null;
  timestamp?: Date | null;
};

export type AvailableModel = {
  id: string;
  name: string;
  modelName: string;
  description: string;
};

export type ChatInfo = {
  cid: string;
  title: string;
  isPinned: boolean;
  timestamp: number;
};

export type ChatTurn = {
  role: "user" | "model";
  text: string;
  modelOutput?: ModelOutput;
};

export type ChatHistory = {
  cid: string;
  turns: ChatTurn[];
};

export class Image {
  public url: string;
  public title: string;
  public alt: string;
  public proxy?: string;

  public constructor(url: string, title = "[Image]", alt = "", proxy?: string) {
    this.url = url;
    this.title = title;
    this.alt = alt;
    this.proxy = proxy;
  }

  public async save(path = "temp", filename?: string): Promise<string> {
    const safeFilename = filename ?? basename(this.url.split("?")[0]);
    const { body, statusCode } = await request(this.url, { method: "GET" });
    if (statusCode !== 200) {
      throw new Error(`Error downloading image: ${statusCode}`);
    }

    const data = Buffer.from(await body.arrayBuffer());
    await mkdir(path, { recursive: true });
    const target = resolve(path, safeFilename);
    await writeFile(target, data);
    return target;
  }
}

export class WebImage extends Image {}

export class GeneratedImage extends Image {
  public cookies: Record<string, string>;

  public constructor(
    url: string,
    title = "[Generated Image]",
    alt = "",
    cookies: Record<string, string>,
    proxy?: string
  ) {
    super(url, title, alt, proxy);
    this.cookies = cookies;
  }

  public override async save(path = "temp", filename?: string, fullSize = true): Promise<string> {
    const withSize = fullSize ? `${this.url}=s2048` : this.url;
    const safeFilename =
      filename ?? `${new Date().toISOString().replace(/[-:.TZ]/g, "")}_${withSize.slice(-10)}.png`;
    const { body, statusCode } = await request(withSize, {
      method: "GET",
      headers: {
        Cookie: Object.entries(this.cookies)
          .map(([k, v]) => `${k}=${v}`)
          .join("; ")
      }
    });
    if (statusCode !== 200) {
      throw new Error(`Error downloading generated image: ${statusCode}`);
    }
    const data = Buffer.from(await body.arrayBuffer());
    await mkdir(path, { recursive: true });
    const target = resolve(path, safeFilename);
    await writeFile(target, data);
    return target;
  }
}

export class Video {
  public url: string;
  public title: string;
  public proxy?: string;

  public constructor(url: string, title = "[Video]", proxy?: string) {
    this.url = url;
    this.title = title;
    this.proxy = proxy;
  }

  public async save(path = "temp", filename?: string): Promise<string> {
    const safeFilename = filename ?? (basename(this.url.split("?")[0]) || "video.mp4");
    const { body, statusCode } = await request(this.url, { method: "GET" });
    if (statusCode !== 200) {
      throw new Error(`Error downloading video: ${statusCode}`);
    }

    const data = Buffer.from(await body.arrayBuffer());
    await mkdir(path, { recursive: true });
    const target = resolve(path, safeFilename.endsWith(".mp4") ? safeFilename : `${safeFilename}.mp4`);
    await writeFile(target, data);
    return target;
  }
}

export class GeneratedVideo extends Video {
  public thumbnail: string;

  public constructor(url: string, thumbnail = "", title = "[Generated Video]", proxy?: string) {
    super(url, title, proxy);
    this.thumbnail = thumbnail;
  }
}

export class GeneratedMedia extends GeneratedVideo {
  public mp3Url: string;
  public mp3Thumbnail: string;

  public constructor(
    videoUrl: string,
    videoThumbnail = "",
    mp3Url = "",
    mp3Thumbnail = "",
    title = "[Media]",
    proxy?: string
  ) {
    super(videoUrl, videoThumbnail, title, proxy);
    this.mp3Url = mp3Url;
    this.mp3Thumbnail = mp3Thumbnail;
  }
}

export type Candidate = {
  rcid: string;
  text: string;
  textDelta?: string;
  thoughts?: string | null;
  thoughtsDelta?: string;
  webImages: WebImage[];
  generatedImages: GeneratedImage[];
  generatedVideos: GeneratedVideo[];
  generatedMedia: GeneratedMedia[];
};

export class ModelOutput {
  public metadata: string[];
  public candidates: Candidate[];
  public chosen = 0;

  public constructor(metadata: string[], candidates: Candidate[], chosen = 0) {
    this.metadata = metadata;
    this.candidates = candidates;
    this.chosen = chosen;
  }

  public get text(): string {
    return this.candidates[this.chosen]?.text ?? "";
  }

  public get textDelta(): string {
    return this.candidates[this.chosen]?.textDelta ?? "";
  }

  public get thoughts(): string | null | undefined {
    return this.candidates[this.chosen]?.thoughts;
  }

  public get thoughtsDelta(): string {
    return this.candidates[this.chosen]?.thoughtsDelta ?? "";
  }

  public get images(): Image[] {
    const candidate = this.candidates[this.chosen];
    if (!candidate) {
      return [];
    }
    return [...candidate.webImages, ...candidate.generatedImages];
  }

  public get rcid(): string {
    return this.candidates[this.chosen]?.rcid ?? "";
  }

  public get videos(): GeneratedVideo[] {
    return this.candidates[this.chosen]?.generatedVideos ?? [];
  }

  public get media(): GeneratedMedia[] {
    return this.candidates[this.chosen]?.generatedMedia ?? [];
  }
}
