import test from "node:test";
import assert from "node:assert/strict";

import { GeminiClient, Model, ModelOutput } from "../dist/index.js";

test("Model.fromName resolves known model", () => {
  const model = Model.fromName("gemini-3-flash");
  assert.equal(model.modelName, "gemini-3-flash");
  assert.equal(typeof model.modelHeader, "object");
});

test("Model.fromName throws on unknown model", () => {
  assert.throws(() => Model.fromName("not-a-real-model"));
});

test("ChatSession metadata updates from last output", () => {
  const client = new GeminiClient();
  const chat = client.startChat();

  const output = new ModelOutput(
    ["cid_test", "rid_test", "rcid_test"],
    [
      {
        rcid: "rcid_test",
        text: "Hello",
        webImages: [],
        generatedImages: [],
        generatedVideos: [],
        generatedMedia: []
      }
    ]
  );

  chat.lastOutput = output;
  chat.metadata = output.metadata;
  chat.rcid = output.rcid;

  assert.equal(chat.cid, "cid_test");
  assert.equal(chat.rid, "rid_test");
  assert.equal(chat.rcid, "rcid_test");
});

test("ChatSession.chooseCandidate updates chosen index", () => {
  const client = new GeminiClient();
  const chat = client.startChat();

  chat.lastOutput = new ModelOutput(
    ["cid", "rid", "rcid_1"],
    [
      {
        rcid: "rcid_1",
        text: "Option 1",
        webImages: [],
        generatedImages: [],
        generatedVideos: [],
        generatedMedia: []
      },
      {
        rcid: "rcid_2",
        text: "Option 2",
        webImages: [],
        generatedImages: [],
        generatedVideos: [],
        generatedMedia: []
      }
    ]
  );

  const chosen = chat.chooseCandidate(1);

  assert.equal(chosen.chosen, 1);
  assert.equal(chat.rcid, "rcid_2");
  assert.equal(chosen.text, "Option 2");
});
