import { GeminiClient, Model } from "./dist/index.js";

const prompt = process.argv.slice(2).join(" ") || "Hello from gemini-webapi-ts";
const secure1psid = process.env.SECURE_1PSID || "";
const secure1psidts = process.env.SECURE_1PSIDTS || "";
const proxy = process.env.HTTP_PROXY || process.env.HTTPS_PROXY || undefined;
const modelName = process.env.GEMINI_MODEL || "gemini-3-flash";

if (!secure1psid) {
  console.error("Missing SECURE_1PSID env.");
  console.error("Example:");
  console.error("  SECURE_1PSID='...' SECURE_1PSIDTS='...' npm run start -- \"Hello\"");
  process.exit(1);
}

const client = new GeminiClient({
  secure1psid,
  secure1psidts,
  proxy
});

try {
  await client.init({ timeout: 300, autoRefresh: true });

  const output = await client.generateContent(prompt, {
    model: Model.fromName(modelName)
  });

  process.stdout.write(`${output.text}\n`);

  if (output.images.length > 0) {
    process.stdout.write(`\nImages: ${output.images.length}\n`);
  }
  if (output.videos.length > 0) {
    process.stdout.write(`Videos: ${output.videos.length}\n`);
  }
  if (output.media.length > 0) {
    process.stdout.write(`Media: ${output.media.length}\n`);
  }
} catch (error) {
  console.error("Run failed:", error);
  process.exitCode = 1;
} finally {
  await client.close();
}
