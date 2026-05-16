import type { Config } from "tailwindcss";
import typography from "@tailwindcss/typography";

export default {
  content: ["./web/**/*.{ts,tsx,html}"],
  theme: {
    extend: {
      colors: {
        ink: {
          900: "#0b0d10",
          800: "#11141a",
          700: "#171b22",
          600: "#1f242d",
          500: "#2a3140",
        },
        accent: {
          500: "#3b82f6",
          400: "#60a5fa",
        },
        ok: "#22c55e",
        warn: "#f59e0b",
        err: "#ef4444",
      },
      fontFamily: {
        sans: ["Inter", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SFMono-Regular", "Menlo", "monospace"],
      },
    },
  },
  plugins: [typography],
} satisfies Config;
