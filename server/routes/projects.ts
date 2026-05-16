import { Hono } from "hono";
import {
  createProject,
  deleteProject,
  deriveSlug,
  getProject,
  listProjects,
  renameProject,
} from "../services/projects.js";

export const projectsRoute = new Hono();

projectsRoute.get("/", async (c) => {
  const items = await listProjects();
  return c.json({ projects: items });
});

projectsRoute.post("/preview-slug", async (c) => {
  // Lightweight helper so the UI can show the resolved slug as the user
  // types — same logic as createProject, but no filesystem writes.
  const body = await c.req.json().catch(() => ({}));
  const input = String((body as { input?: unknown })?.input ?? "");
  try {
    const result = deriveSlug(input);
    return c.json({ ok: true, ...result });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

projectsRoute.post("/", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  const input = String((body as { input?: unknown })?.input ?? "");
  try {
    const meta = await createProject(input);
    return c.json({ ok: true, project: meta }, 201);
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

projectsRoute.get("/:slug", async (c) => {
  const slug = c.req.param("slug");
  try {
    const project = await getProject(slug);
    if (!project) return c.json({ error: "not_found" }, 404);
    return c.json({ project });
  } catch (err) {
    return c.json({ error: (err as Error).message }, 400);
  }
});

projectsRoute.patch("/:slug", async (c) => {
  const slug = c.req.param("slug");
  const body = await c.req.json().catch(() => ({}));
  const displayName = String(
    (body as { displayName?: unknown })?.displayName ?? "",
  );
  try {
    const meta = await renameProject(slug, displayName);
    return c.json({ ok: true, project: meta });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});

projectsRoute.delete("/:slug", async (c) => {
  const slug = c.req.param("slug");
  try {
    await deleteProject(slug);
    return c.json({ ok: true });
  } catch (err) {
    return c.json({ ok: false, error: (err as Error).message }, 400);
  }
});
