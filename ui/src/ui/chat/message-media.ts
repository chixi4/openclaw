import { splitMediaFromOutput } from "../../../../src/media/parse.js";

export type MessageFileAttachment = {
  fileName: string;
  key: string;
  mediaUrl?: string;
  mimeType?: string;
  sizeBytes?: number;
};

function resolveFileNameFromUrl(mediaUrl: string): string {
  if (/^https?:\/\//i.test(mediaUrl)) {
    try {
      const parsed = new URL(mediaUrl);
      const parts = parsed.pathname.split("/").filter(Boolean);
      return parts.at(-1) || mediaUrl;
    } catch {
      return mediaUrl;
    }
  }
  const normalized = mediaUrl.replace(/\\/g, "/");
  const parts = normalized.split("/").filter(Boolean);
  return parts.at(-1) || mediaUrl;
}

function extractExplicitFileBlocks(message: unknown): MessageFileAttachment[] {
  const m = message as Record<string, unknown>;
  const content = Array.isArray(m.content) ? m.content : [];
  const files: MessageFileAttachment[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") {
      continue;
    }
    const entry = block as Record<string, unknown>;
    if (entry.type !== "file") {
      continue;
    }
    const fileName =
      typeof entry.fileName === "string"
        ? entry.fileName.trim()
        : typeof entry.name === "string"
          ? entry.name.trim()
          : "";
    if (!fileName) {
      continue;
    }
    const mediaUrl = typeof entry.url === "string" ? entry.url.trim() : undefined;
    const mimeType = typeof entry.mimeType === "string" ? entry.mimeType.trim() : undefined;
    const sizeBytes =
      typeof entry.sizeBytes === "number" && Number.isFinite(entry.sizeBytes)
        ? Math.trunc(entry.sizeBytes)
        : undefined;
    files.push({
      fileName,
      key: mediaUrl ? `file:${mediaUrl}` : `file:${fileName}:${sizeBytes ?? "unknown"}`,
      mediaUrl,
      mimeType,
      sizeBytes,
    });
  }
  return files;
}

function extractTopLevelMediaFiles(message: unknown): MessageFileAttachment[] {
  const m = message as Record<string, unknown>;
  const candidates = Array.isArray(m.mediaUrls)
    ? m.mediaUrls
    : typeof m.mediaUrl === "string"
      ? [m.mediaUrl]
      : [];
  const files: MessageFileAttachment[] = [];
  for (const candidate of candidates) {
    if (typeof candidate !== "string") {
      continue;
    }
    const mediaUrl = candidate.trim();
    if (!mediaUrl) {
      continue;
    }
    files.push({
      fileName: resolveFileNameFromUrl(mediaUrl),
      key: `file:${mediaUrl}`,
      mediaUrl,
    });
  }
  return files;
}

const FALLBACK_MEDIA_PATH_RE =
  /(?:file:\/\/[^\s`"'<>]+|\/workspace\/[^\s`"'<>]+|(?:\.{1,2}\/)[^\s`"'<>]+|[A-Za-z]:\\[^\s`"'<>]+|(?:inbox|outbox|imports|tmp)\/[^\s`"'<>]+)/g;

function cleanFallbackMediaPath(raw: string): string | null {
  const cleaned = raw.replace(/^[`"'([{]+/, "").replace(/[`"')\]}>,.;:!?]+$/, "");
  return cleaned.trim() || null;
}

function extractFallbackMediaPaths(rawText: string, seen: Set<string>): MessageFileAttachment[] {
  const matches = rawText.match(FALLBACK_MEDIA_PATH_RE) ?? [];
  return matches.flatMap((match) => {
    const mediaUrl = cleanFallbackMediaPath(match);
    if (!mediaUrl) {
      return [];
    }
    const key = `file:${mediaUrl}`;
    if (seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [
      {
        fileName: resolveFileNameFromUrl(mediaUrl),
        key,
        mediaUrl,
      },
    ];
  });
}

export function extractDisplayTextAndFiles(
  message: unknown,
  rawText: string | null,
): { files: MessageFileAttachment[]; text: string | null } {
  const explicitFiles = [
    ...extractExplicitFileBlocks(message),
    ...extractTopLevelMediaFiles(message),
  ];
  if (!rawText?.trim()) {
    return { files: explicitFiles, text: rawText };
  }

  const parsed = splitMediaFromOutput(rawText);
  const seen = new Set(explicitFiles.map((file) => file.key));
  const mediaFiles = (parsed.mediaUrls ?? []).flatMap((mediaUrl) => {
    const trimmed = mediaUrl.trim();
    if (!trimmed) {
      return [];
    }
    const key = `file:${trimmed}`;
    if (seen.has(key)) {
      return [];
    }
    seen.add(key);
    return [
      {
        fileName: resolveFileNameFromUrl(trimmed),
        key,
        mediaUrl: trimmed,
      },
    ];
  });
  const fallbackFiles = extractFallbackMediaPaths(rawText, seen);

  return {
    files: [...explicitFiles, ...mediaFiles, ...fallbackFiles],
    text: parsed.text?.trim() ? parsed.text : null,
  };
}
