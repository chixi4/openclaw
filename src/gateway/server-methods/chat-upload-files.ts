import crypto from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { decodeStrictBase64 } from "../../agents/subagent-attachments.js";
import type { ChatAttachment } from "../chat-attachments.js";

const MAX_CHAT_UPLOAD_FILES = 20;
const MAX_CHAT_UPLOAD_TOTAL_BYTES = 64 * 1024 * 1024;
const MAX_CHAT_UPLOAD_FILE_BYTES = 32 * 1024 * 1024;

type MaterializedChatUploadFile = {
  bytes: number;
  fileName: string;
  mimeType: string;
  relativePath: string;
  sha256: string;
};

export type MaterializedChatUploads = {
  agentNote: string;
  files: MaterializedChatUploadFile[];
  relativeDir: string;
};

function normalizeMimeType(mimeType?: string): string {
  const trimmed = mimeType?.trim().toLowerCase();
  return trimmed || "application/octet-stream";
}

function guessExtension(mimeType: string): string {
  const normalized = normalizeMimeType(mimeType);
  if (normalized === "application/pdf") {
    return ".pdf";
  }
  if (normalized === "application/vnd.openxmlformats-officedocument.presentationml.presentation") {
    return ".pptx";
  }
  if (normalized === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    return ".docx";
  }
  if (normalized === "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") {
    return ".xlsx";
  }
  if (normalized === "text/plain") {
    return ".txt";
  }
  if (normalized === "text/csv") {
    return ".csv";
  }
  if (normalized.startsWith("image/")) {
    return `.${normalized.slice("image/".length).split("+")[0]}`;
  }
  return "";
}

function replaceUnsafeFileNameChars(value: string): string {
  const chars: string[] = [];
  for (const char of value) {
    const code = char.charCodeAt(0);
    chars.push(code <= 0x1f || /[\\/:*?"<>|]/.test(char) ? "_" : char);
  }
  return chars.join("");
}

function sanitizeFileName(rawName: string, fallbackBaseName: string, mimeType: string): string {
  const trimmed = rawName.trim();
  const source = trimmed || `${fallbackBaseName}${guessExtension(mimeType)}`;
  const cleaned = replaceUnsafeFileNameChars(source)
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .replace(/\.+$/, "");
  if (!cleaned || cleaned === "." || cleaned === "..") {
    return `${fallbackBaseName}${guessExtension(mimeType)}`;
  }
  return cleaned;
}

function buildFileLine(file: MaterializedChatUploadFile): string {
  return `- ${file.relativePath} (${file.bytes} bytes, ${file.mimeType}, sha256 ${file.sha256})`;
}

function buildAgentNote(files: MaterializedChatUploadFile[], relativeDir: string): string {
  return [
    "Uploaded files are available in the workspace before you answer.",
    `Upload directory: ${relativeDir}`,
    ...files.map(buildFileLine),
    "Use these exact workspace-relative paths when reading or editing the uploaded files.",
  ].join("\n");
}

function assertAttachmentCount(attachments: ChatAttachment[]) {
  if (attachments.length > MAX_CHAT_UPLOAD_FILES) {
    throw new Error(`too many uploaded files (${attachments.length} > ${MAX_CHAT_UPLOAD_FILES})`);
  }
}

function decodeAttachmentContent(att: ChatAttachment, index: number): Buffer {
  if (typeof att.content !== "string") {
    throw new Error(`attachment ${index + 1}: content must be base64 string`);
  }
  const decoded = decodeStrictBase64(att.content, MAX_CHAT_UPLOAD_FILE_BYTES);
  if (!decoded) {
    throw new Error(`attachment ${index + 1}: invalid base64 or file too large`);
  }
  return decoded;
}

function buildUploadFile(
  att: ChatAttachment,
  index: number,
  relativeDir: string,
): { buffer: Buffer; file: MaterializedChatUploadFile } {
  const mimeType = normalizeMimeType(att.mimeType);
  const buffer = decodeAttachmentContent(att, index);
  const fileName = sanitizeFileName(att.fileName ?? "", `upload-${index + 1}`, mimeType);
  const sha256 = crypto.createHash("sha256").update(buffer).digest("hex");
  return {
    buffer,
    file: {
      bytes: buffer.byteLength,
      fileName,
      mimeType,
      relativePath: path.posix.join(relativeDir, fileName),
      sha256,
    },
  };
}

function assertTotalBytes(totalBytes: number) {
  if (totalBytes > MAX_CHAT_UPLOAD_TOTAL_BYTES) {
    throw new Error(
      `uploaded files exceed total size limit (${totalBytes} > ${MAX_CHAT_UPLOAD_TOTAL_BYTES})`,
    );
  }
}

export async function materializeChatUploads(params: {
  attachments: ChatAttachment[];
  uploadId: string;
  workspaceDir: string;
}): Promise<MaterializedChatUploads | null> {
  const attachments = params.attachments.filter(Boolean);
  if (attachments.length === 0) {
    return null;
  }

  assertAttachmentCount(attachments);
  const relativeDir = path.posix.join("inbox", "uploads", params.uploadId);
  const absoluteDir = path.join(params.workspaceDir, "inbox", "uploads", params.uploadId);
  await fs.mkdir(absoluteDir, { recursive: true, mode: 0o700 });

  const seenNames = new Set<string>();
  const files: MaterializedChatUploadFile[] = [];
  let totalBytes = 0;

  for (const [index, att] of attachments.entries()) {
    const { buffer, file } = buildUploadFile(att, index, relativeDir);
    if (seenNames.has(file.fileName)) {
      throw new Error(`duplicate uploaded file name: ${file.fileName}`);
    }
    seenNames.add(file.fileName);
    totalBytes += file.bytes;
    assertTotalBytes(totalBytes);
    await fs.writeFile(path.join(absoluteDir, file.fileName), buffer, { mode: 0o600, flag: "wx" });
    files.push(file);
  }

  return {
    agentNote: buildAgentNote(files, relativeDir),
    files,
    relativeDir,
  };
}
