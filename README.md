# @lupmit/gemini-api

TypeScript package version of this repository, implemented under the `typescript/` folder.

## Install

```bash
npm install
npm run build
```

## Publish To npm

### One-time setup

```bash
npm login
```

If package name already exists on npm, rename `name` in `package.json` first (for example: `@your-scope/gemini-api`).

### Verify before publish

```bash
npm run prepublishOnly
```

### Publish

```bash
npm publish
```

For scoped package:

```bash
npm publish --access public
```

## Quick Start

```ts
import { GeminiClient, Model } from "@lupmit/gemini-api";

const client = new GeminiClient({
  secure1psid: process.env.SECURE_1PSID,
  secure1psidts: process.env.SECURE_1PSIDTS
});

await client.init({ timeout: 300, autoRefresh: true });

const output = await client.generateContent("Hello from TypeScript", {
  model: Model.fromName("gemini-3-flash")
});

console.log(output.text);
await client.close();
```

## Implemented API

- `GeminiClient.init()`
- `GeminiClient.close()`
- `GeminiClient.generateContent()`
- `GeminiClient.generateContentStream()`
- `GeminiClient.startChat()`
- `GeminiClient.readChat()`
- `GeminiClient.listModels()`
- `GeminiClient.listChats()`
- `GeminiClient.fetchLatestChatResponse()`
- `GeminiClient.deleteChat()`
- `GeminiClient.fetchGems()`
- `GeminiClient.createGem()`
- `GeminiClient.updateGem()`
- `GeminiClient.deleteGem()`
- `ChatSession.sendMessage()`
- `ChatSession.sendMessageStream()`
- `ChatSession.chooseCandidate()`

## Synced From Latest Python

- Updated model catalog (`gemini-3-*`, plus/advanced variants)
- Two-step chat deletion RPC flow
- Chat list and available model cache APIs
- Candidate outputs now include images, videos, and generated media
- `language` option added to generation methods

## Notes

- This package keeps all newly added code in `typescript/` as requested.
- Browser cookie auto-import from local browsers is not implemented yet in the TypeScript port.
- Upload accepts file path string, Buffer, Uint8Array, and ArrayBuffer.
- Rotated cookies are persisted to disk.
  - If `GEMINI_COOKIE_PATH` is set: saved under that directory.
  - Otherwise default path is `<app-working-directory>/gemini_cookies/.cached_cookies_<Secure-1PSID>.json`.
