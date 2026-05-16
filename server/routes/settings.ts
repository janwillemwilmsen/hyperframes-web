import { Hono } from "hono";
import {
  isPromptKey,
  listPrompts,
  readPromptInfo,
  writePrompt,
} from "../services/prompts.js";
import { getDoctor, getEnvSummary } from "../services/envInfo.js";
import { listModels } from "../services/gemini.js";

export const settingsRoute = new Hono();

settingsRoute.get("/prompts", async (c) => {
  const prompts = await listPrompts();
  return c.json({ prompts });
});

settingsRoute.get("/prompts/:key", async (c) => {
  const key = c.req.param("key");
  if (!isPromptKey(key)) return c.json({ error: "unknown prompt" }, 404);
  return c.json(await readPromptInfo(key));
});

settingsRoute.put("/prompts/:key", async (c) => {
  const key = c.req.param("key");
  if (!isPromptKey(key)) return c.json({ error: "unknown prompt" }, 404);
  const body = await c.req.json().catch(() => ({}));
  const content = String((body as { content?: unknown })?.content ?? "");
  if (!content.trim()) {
    return c.json({ error: "content cannot be empty" }, 400);
  }
  await writePrompt(key, content);
  return c.json(await readPromptInfo(key));
});

settingsRoute.get("/env", async (c) => {
  return c.json(await getEnvSummary());
});

settingsRoute.get("/doctor", async (c) => {
  const force = c.req.query("force") === "1";
  return c.json(await getDoctor(force));
});

settingsRoute.get("/models", async (c) => {
  try {
    const models = await listModels();
    return c.json({ models });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 500);
  }
});
