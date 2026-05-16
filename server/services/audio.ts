import { execa } from "execa";

/** Returns duration in seconds via ffprobe, or null if probing fails. */
export async function probeDuration(filePath: string): Promise<number | null> {
  try {
    const { exitCode, stdout } = await execa(
      "ffprobe",
      [
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "csv=p=0",
        filePath,
      ],
      { reject: false },
    );
    if (exitCode !== 0) return null;
    const dur = Number(stdout.trim());
    return Number.isFinite(dur) && dur > 0 ? dur : null;
  } catch {
    return null;
  }
}
