import { styleText } from "node:util";

export const log = {
  success: (message: string) => console.log(`${styleText("green", "✓")} ${message}`),
  info: (message: string) => console.log(`${styleText("cyan", "ℹ")} ${message}`),
  warn: (message: string) => console.warn(`${styleText("yellow", "⚠")} ${message}`),
  error: (message: string) => console.error(`${styleText("red", "✗")} ${message}`),
  step: (message: string) => console.log(styleText("dim", `  ${message}`)),
  plain: (message = "") => console.log(message),
};

export function bold(text: string): string {
  return styleText("bold", text);
}
