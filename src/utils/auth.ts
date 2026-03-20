import { chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { request, ProxyAgent } from "undici";

import { Endpoint, Headers } from "../constants.js";
import { AuthError } from "../errors.js";
import { CookieJar } from "./cookies.js";

export type AuthResult = {
  accessToken: string;
  buildLabel: string | null;
  sessionId: string | null;
};

type PersistedCookie = {
  name: string;
  value: string;
  domain?: string;
  path?: string;
  expires?: number | null;
};

function getCookieCacheDir(): string {
  const configured = process.env.GEMINI_COOKIE_PATH;
  if (configured?.trim()) {
    return configured;
  }

  // Default to app working directory so cookie cache stays with the host app.
  return resolve(process.cwd(), "gemini_cookies");
}

function getCookiesCachePath(jar: CookieJar): string | null {
  const secure1Psid = jar.get("__Secure-1PSID");
  if (!secure1Psid) {
    return null;
  }
  return resolve(getCookieCacheDir(), `.cached_cookies_${secure1Psid}.json`);
}

async function loadCookiesFromPath(jar: CookieJar, cachePath: string): Promise<boolean> {
  try {
    const raw = await readFile(cachePath, "utf8");
    const parsed = JSON.parse(raw) as PersistedCookie[];
    if (!Array.isArray(parsed)) {
      return false;
    }

    let updated = false;
    for (const cookie of parsed) {
      if (!cookie || typeof cookie.name !== "string" || typeof cookie.value !== "string") {
        continue;
      }
      jar.set(cookie.name, cookie.value);
      updated = true;
    }
    return updated;
  } catch {
    return false;
  }
}

async function tryLoadLatestCachedCookies(jar: CookieJar): Promise<void> {
  const cacheDir = getCookieCacheDir();
  let files: string[] = [];
  try {
    files = await readdir(cacheDir);
  } catch {
    return;
  }

  const candidates = files
    .filter((file) => file.startsWith(".cached_cookies_") && file.endsWith(".json"))
    .map((file) => resolve(cacheDir, file));

  if (!candidates.length) {
    return;
  }

  let latestPath: string | null = null;
  let latestMtime = -1;

  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      const mtime = info.mtimeMs;
      if (mtime > latestMtime) {
        latestMtime = mtime;
        latestPath = candidate;
      }
    } catch {
      continue;
    }
  }

  if (latestPath) {
    await loadCookiesFromPath(jar, latestPath);
  }
}

async function tryLoadCachedCookiesForPsid(jar: CookieJar): Promise<void> {
  const path = getCookiesCachePath(jar);
  if (!path) {
    return;
  }
  await loadCookiesFromPath(jar, path);
}

async function saveCookies(jar: CookieJar): Promise<void> {
  const cachePath = getCookiesCachePath(jar);
  if (!cachePath) {
    return;
  }

  const allCookies = jar.toObject();
  const cookieList: PersistedCookie[] = Object.entries(allCookies)
    .filter(([name, value]) => typeof name === "string" && typeof value === "string" && value.length > 0)
    .map(([name, value]) => ({
      name,
      value,
      domain: ".google.com",
      path: "/",
      expires: null
    }));

  if (!cookieList.length) {
    return;
  }

  await mkdir(dirname(cachePath), { recursive: true });
  await writeFile(cachePath, JSON.stringify(cookieList), "utf8");
  try {
    await chmod(cachePath, 0o600);
  } catch {
    // Best effort: chmod may fail on non-POSIX filesystems.
  }
}

function parseToken(page: string): AuthResult {
  const snlm0e = page.match(/"SNlM0e":\s*"(.*?)"/);
  const cfb2h = page.match(/"cfb2h":\s*"(.*?)"/);
  const fdrfje = page.match(/"FdrFJe":\s*"(.*?)"/);

  if (!snlm0e) {
    throw new AuthError("Failed to extract access token from Gemini init page.");
  }

  return {
    accessToken: snlm0e[1],
    buildLabel: cfb2h?.[1] ?? null,
    sessionId: fdrfje?.[1] ?? null
  };
}

export async function getAccessToken(
  jar: CookieJar,
  proxy?: string,
  verify = true
): Promise<AuthResult> {
  void verify;

  if (!jar.get("__Secure-1PSID")) {
    await tryLoadLatestCachedCookies(jar);
  } else {
    await tryLoadCachedCookiesForPsid(jar);
  }

  if (!jar.get("__Secure-1PSID")) {
    throw new AuthError("Missing __Secure-1PSID cookie.");
  }

  const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;

  // Pull fresh ambient Google cookies first.
  const googleRes = await request(Endpoint.GOOGLE, {
    method: "GET",
    dispatcher,
    throwOnError: false,
    headers: {
      "User-Agent": Headers.GEMINI["User-Agent"]
    }
  });

  if (googleRes.headers["set-cookie"]) {
    const setCookie = googleRes.headers["set-cookie"];
    jar.updateFromHeader(Array.isArray(setCookie) ? setCookie : [setCookie]);
  }

  const initRes = await request(Endpoint.INIT, {
    method: "GET",
    dispatcher,
    throwOnError: false,
    headers: {
      ...Headers.GEMINI,
      Cookie: jar.toHeader()
    }
  });

  if (initRes.statusCode < 200 || initRes.statusCode >= 300) {
    throw new AuthError(`Failed to initialize Gemini session: status ${initRes.statusCode}`);
  }

  const initSetCookie = initRes.headers["set-cookie"];
  if (initSetCookie) {
    jar.updateFromHeader(Array.isArray(initSetCookie) ? initSetCookie : [initSetCookie]);
  }

  await saveCookies(jar);

  const page = await initRes.body.text();
  return parseToken(page);
}

export async function rotate1PsidTs(jar: CookieJar, proxy?: string): Promise<string | null> {
  const dispatcher = proxy ? new ProxyAgent(proxy) : undefined;

  const res = await request(Endpoint.ROTATE_COOKIES, {
    method: "POST",
    dispatcher,
    throwOnError: false,
    headers: {
      ...Headers.ROTATE_COOKIES,
      Cookie: jar.toHeader()
    },
    body: '[000,"-0000000000000000000"]'
  });

  if (res.statusCode === 401) {
    throw new AuthError("Cookie rotation unauthorized.");
  }

  const setCookie = res.headers["set-cookie"];
  if (setCookie) {
    jar.updateFromHeader(Array.isArray(setCookie) ? setCookie : [setCookie]);
  }

  await saveCookies(jar);

  return jar.get("__Secure-1PSIDTS") ?? null;
}
