import { basename } from "node:path";
import { readFile } from "node:fs/promises";
import { randomInt } from "node:crypto";
import { request, ProxyAgent, FormData } from "undici";

import { Endpoint, Headers } from "../constants.js";

export type Uploadable = string | Uint8Array | Buffer | ArrayBuffer;

function randomName(extension = ".txt"): string {
  return `input_${randomInt(1_000_000, 9_999_999)}${extension}`;
}

export function parseFileName(file: Uploadable): string {
  if (typeof file === "string") {
    return basename(file);
  }
  return randomName();
}

export async function uploadFile(file: Uploadable, proxy?: string, filename?: string): Promise<string> {
  const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;

  let content: Uint8Array;
  let uploadName = filename;

  if (typeof file === "string") {
    content = await readFile(file);
    uploadName = uploadName ?? basename(file);
  } else if (file instanceof ArrayBuffer) {
    content = new Uint8Array(file);
    uploadName = uploadName ?? randomName();
  } else {
    content = file instanceof Buffer ? file : new Uint8Array(file);
    uploadName = uploadName ?? randomName();
  }

  const formData = new FormData();
  formData.set("file", new Blob([Buffer.from(content)]), uploadName);

  const res = await request(Endpoint.UPLOAD, {
    method: "POST",
    dispatcher,
    throwOnError: false,
    headers: {
      ...Headers.UPLOAD
    },
    body: formData
  });

  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`Upload failed: ${res.statusCode}`);
  }

  return (await res.body.text()).trim();
}
