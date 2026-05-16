import type { Context, Next } from "hono";

/**
 * Lighter-weight request logger than Hono's built-in.
 *
 * - Mutations (POST/PUT/PATCH/DELETE) always log.
 * - GET requests log ONLY when they return non-2xx, take long, or hit a path
 *   the caller wants to keep visible (SSE streams, slow CLI calls, etc.).
 * - The single noisy class — successful GET polls — stays silent.
 *
 * Set `HYPERFRAMES_LOG_LEVEL=verbose` to log everything (the old behaviour),
 * or `=off` to log nothing at all.
 */
export function quietLogger() {
  const level = (process.env.HYPERFRAMES_LOG_LEVEL ?? "quiet").toLowerCase();
  if (level === "off") {
    return async (_c: Context, next: Next) => next();
  }
  const verbose = level === "verbose";

  // Always-log path patterns even on 2xx GETs.
  const alwaysLog = [
    /\/settings\/doctor/,
    /\/preview\/(?:start|stop)$/,
    /\/auth\/(?:login|logout)$/,
  ];
  // SSE streams are useful to see when they're real connections, but the same
  // path also gets hit by poll loops that return in 0-1ms. Only log streams
  // whose duration suggests a genuine open connection.
  const alwaysLogStreams = [/\/(?:capture|pipeline|tts|renders)\/stream$/];
  const STREAM_MIN_MS = 500;

  return async (c: Context, next: Next) => {
    const method = c.req.method;
    const path = c.req.path;
    const start = Date.now();
    await next();
    const dur = Date.now() - start;
    const status = c.res.status;
    const isMutation =
      method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
    const isError = status >= 400;
    const isSlow = dur >= 1000;
    const isAlways =
      alwaysLog.some((re) => re.test(path)) ||
      (alwaysLogStreams.some((re) => re.test(path)) && dur >= STREAM_MIN_MS);

    if (verbose || isMutation || isError || isSlow || isAlways) {
      const tag =
        status >= 500
          ? "\x1b[31m"
          : status >= 400
            ? "\x1b[33m"
            : isMutation
              ? "\x1b[36m"
              : "\x1b[2m";
      // eslint-disable-next-line no-console
      console.log(
        `${tag}${method.padEnd(6)} ${status} ${dur.toString().padStart(4)}ms ${path}\x1b[0m`,
      );
    }
  };
}
