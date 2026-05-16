import { execa } from "execa";
import { config } from "../config.js";
import { getStatus as getPreviewStatus } from "./previewMgr.js";

export interface PortEntry {
  port: number;
  pid: number;
  processName: string;
  /** Owned by this web app server itself. */
  isSelf: boolean;
  /** Owned by the managed `hyperframes preview` child. */
  isPreviewChild: boolean;
}

/**
 * Process names that are interesting in a HyperFrames context. Anything else
 * (system services, IDE, etc.) is hidden from the panel. The kill endpoint
 * also rejects PIDs whose name isn't on this allowlist.
 */
const ALLOWED_NAMES = [
  "node.exe",
  "node",
  "tsx",
  "chrome.exe",
  "chrome",
  "chrome-headless-shell",
  "chrome-headless-shell.exe",
  "ffmpeg.exe",
  "ffmpeg",
  "ffprobe.exe",
  "ffprobe",
  "python.exe",
  "python",
  "python3",
];

function isAllowedName(name: string): boolean {
  const lower = name.toLowerCase();
  return ALLOWED_NAMES.some((n) => n.toLowerCase() === lower);
}

async function listWindows(): Promise<PortEntry[]> {
  let netstat = "";
  let tasklist = "";
  try {
    const r = await execa("netstat", ["-ano"], { reject: false });
    netstat = r.stdout || "";
  } catch {
    return [];
  }
  try {
    const r = await execa("tasklist", ["/FO", "CSV", "/NH"], { reject: false });
    tasklist = r.stdout || "";
  } catch {
    /* fall through with empty names */
  }

  const pidToName = new Map<number, string>();
  for (const line of tasklist.split(/\r?\n/)) {
    const m = line.match(/^"([^"]+)","(\d+)"/);
    if (m) {
      const name = m[1];
      const pid = Number(m[2]);
      if (name && Number.isFinite(pid)) pidToName.set(pid, name);
    }
  }

  const entries: PortEntry[] = [];
  const seen = new Set<string>();
  for (const raw of netstat.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.includes("LISTENING")) continue;
    // Format:  TCP    0.0.0.0:5173    0.0.0.0:0    LISTENING    1234
    const parts = line.split(/\s+/);
    if (parts.length < 5) continue;
    const local = parts[1] ?? "";
    const pidStr = parts[parts.length - 1] ?? "";
    const pid = Number(pidStr);
    if (!Number.isFinite(pid) || pid <= 0) continue;
    const portMatch = local.match(/:(\d+)$/);
    if (!portMatch) continue;
    const port = Number(portMatch[1]);
    const name = pidToName.get(pid) ?? "";
    if (!isAllowedName(name)) continue;
    const key = `${pid}:${port}`;
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({
      port,
      pid,
      processName: name,
      isSelf: pid === process.pid,
      isPreviewChild: false,
    });
  }
  return entries;
}

async function listPosix(): Promise<PortEntry[]> {
  // Try lsof first; fall back to ss.
  try {
    const r = await execa("lsof", ["-i", "-P", "-n"], { reject: false });
    if (r.exitCode === 0 && r.stdout) {
      const out: PortEntry[] = [];
      for (const line of r.stdout.split(/\r?\n/)) {
        if (!/LISTEN/i.test(line)) continue;
        // node    1234 user   23u  IPv4 ...  TCP 127.0.0.1:5173 (LISTEN)
        const m = line.match(/^(\S+)\s+(\d+).*?:(\d+)\s+\(LISTEN\)/);
        if (!m) continue;
        const name = m[1] ?? "";
        const pid = Number(m[2]);
        const port = Number(m[3]);
        if (!isAllowedName(name)) continue;
        out.push({
          port,
          pid,
          processName: name,
          isSelf: pid === process.pid,
          isPreviewChild: false,
        });
      }
      return out;
    }
  } catch {
    /* try ss */
  }
  try {
    const r = await execa("ss", ["-tlnp"], { reject: false });
    if (r.exitCode !== 0 || !r.stdout) return [];
    const out: PortEntry[] = [];
    for (const line of r.stdout.split(/\r?\n/)) {
      // LISTEN 0 511 0.0.0.0:5173 0.0.0.0:* users:(("node",pid=1234,fd=23))
      const portMatch = line.match(/:(\d+)\s+\S+:\*/);
      const userMatch = line.match(/users:\(\("([^"]+)",pid=(\d+),/);
      if (!portMatch || !userMatch) continue;
      const port = Number(portMatch[1]);
      const name = userMatch[1] ?? "";
      const pid = Number(userMatch[2]);
      if (!isAllowedName(name)) continue;
      out.push({
        port,
        pid,
        processName: name,
        isSelf: pid === process.pid,
        isPreviewChild: false,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function listPorts(): Promise<PortEntry[]> {
  const previewStatus = getPreviewStatus();
  const raw =
    process.platform === "win32" ? await listWindows() : await listPosix();
  // Tag the managed preview child.
  for (const entry of raw) {
    if (
      previewStatus.running &&
      previewStatus.pid !== null &&
      (entry.pid === previewStatus.pid ||
        entry.port === previewStatus.port)
    ) {
      entry.isPreviewChild = true;
    }
  }
  // Sort: self last, preview child first, then by port asc.
  raw.sort((a, b) => {
    if (a.isSelf !== b.isSelf) return a.isSelf ? 1 : -1;
    if (a.isPreviewChild !== b.isPreviewChild) return a.isPreviewChild ? -1 : 1;
    return a.port - b.port;
  });
  return raw;
}

export async function killPid(pid: number): Promise<void> {
  if (!Number.isFinite(pid) || pid <= 0) {
    throw new Error("invalid pid");
  }
  if (pid === process.pid) {
    throw new Error("refusing to kill the web app itself");
  }
  // Re-list and only kill PIDs that are on our allowlist.
  const ports = await listPorts();
  const match = ports.find((p) => p.pid === pid);
  if (!match) {
    throw new Error(`PID ${pid} is not in the allowed port list`);
  }
  if (process.platform === "win32") {
    await execa("taskkill", ["/PID", String(pid), "/T", "/F"], {
      reject: false,
      windowsHide: true,
    });
  } else {
    try {
      process.kill(pid, "SIGTERM");
      // give it 2s, then SIGKILL
      await new Promise((r) => setTimeout(r, 2000));
      try {
        process.kill(pid, 0);
        process.kill(pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    } catch (err) {
      throw new Error(`kill failed: ${(err as Error).message}`);
    }
  }
}

// Re-export for routes that want to know what we're running.
export { getPreviewStatus };
export const PREVIEW_PORT = config.previewPort;
