// The files of one message: which ones the agent imports, reads, or finds in its prompt.
import type { ServerResponse } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fail } from "../../http.js";
import { consoleDir } from "../../sessions.js";

const MAX_FILES = 8;
// shortcut: a longer text is cut for Codex, raise it if real briefs reach it.
const INLINE_CHARS = 100_000;

/** `shown` goes to the transcript, `prompt` to the agent. Null once a 400 is sent. */
export function withFiles(res: ServerResponse, agent: string, text: string, attachments: unknown): { shown: string; prompt: string } | null {
  // Only files staged by the uploads route: a client cannot point the agent elsewhere.
  const staged = Array.isArray(attachments)
    ? (attachments as unknown[]).filter((p): p is string => typeof p === "string" && path.dirname(path.resolve(p)) === path.resolve(consoleDir()))
    : [];
  if (staged.length > MAX_FILES) {
    fail(res, 400, `${MAX_FILES} files at most in one message`);
    return null;
  }
  const isImage = (p: string): boolean => /\.(png|jpe?g|webp|gif|svg)$/i.test(p);
  const photos = staged.filter(isImage);
  const documents = staged.filter((p) => !isImage(p));
  let shown = text;
  if (photos.length) shown += `\n\nAttached photos (import each with import_image before using it):\n${photos.join("\n")}`;
  let prompt = shown;
  if (!documents.length) return { shown, prompt };
  shown += `\n\nAttached documents (read each and use their content):\n${documents.join("\n")}`;
  if (agent !== "codex") return { shown, prompt: shown };
  // Codex runs with no file reader here (its only one is its shell): a text goes in its prompt, a PDF cannot.
  if (documents.some((p) => /\.pdf$/i.test(p))) {
    fail(res, 400, "Codex cannot read a PDF here. Choose another agent for this message, or attach the text as a TXT or MD file.");
    return null;
  }
  try {
    for (const file of documents) {
      const content = fs.readFileSync(file, "utf-8");
      prompt += `\n\nAttached document ${path.basename(file)} (use its content):\n${content.slice(0, INLINE_CHARS)}${content.length > INLINE_CHARS ? "\n[...]" : ""}`;
    }
  } catch {
    fail(res, 400, "an attached file is gone: attach it again");
    return null;
  }
  return { shown, prompt };
}
