// Files attached in the chat. Shared by the browser (upload) and the server (AI).

export const ATTACHMENT_BUCKET = "attachments";
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_FILES = 5;

export const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];
export const PDF_TYPE = "application/pdf";
export const TEXT_TYPES = ["text/plain", "text/markdown", "text/csv", "text/calendar", "application/json"];

/** For the file picker. */
export const ACCEPT = [...IMAGE_TYPES, PDF_TYPE, ...TEXT_TYPES, ".md", ".csv", ".ics", ".txt", ".json"].join(",");

/** A file as stored on a chat message. `path` is inside the attachments bucket. */
export type Attachment = {
  path: string;
  name: string;
  type: string;
  size: number;
};

export type AttachmentKind = "image" | "pdf" | "text";

const BY_EXTENSION: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  txt: "text/plain",
  csv: "text/csv",
  ics: "text/calendar",
  json: "application/json",
  pdf: PDF_TYPE,
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
};

/** Browsers often leave the type empty for .md or .ics, so fall back to the extension. */
export function fileType(name: string, type: string) {
  if (type && kindOf(type)) return type;
  return BY_EXTENSION[name.split(".").pop()?.toLowerCase() ?? ""] ?? type;
}

export function kindOf(type: string): AttachmentKind | null {
  if (IMAGE_TYPES.includes(type)) return "image";
  if (type === PDF_TYPE) return "pdf";
  if (TEXT_TYPES.includes(type)) return "text";
  return null;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
