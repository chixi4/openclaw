import path from "node:path";
import { resolveAgentWorkspaceDir, resolveSessionAgentId } from "../../agents/agent-scope.js";
import { ensureSandboxWorkspaceForSession, resolveSandboxContext } from "../../agents/sandbox.js";
import { execDockerRaw } from "../../agents/sandbox/docker.js";
import { createReplyMediaPathNormalizer } from "../../auto-reply/reply/reply-media-paths.js";
import type { OpenClawConfig } from "../../config/config.js";
import { loadWebMedia, LocalMediaAccessError, type WebMediaResult } from "../../web/media.js";
import { loadSessionEntry } from "../session-utils.js";

const MAX_CHAT_MEDIA_DOWNLOAD_BYTES = 64 * 1024 * 1024;
const SANDBOX_MEDIA_NOT_FOUND_EXIT_CODE = 44;

function buildAllowedRoots(workspaceDir: string, sandboxWorkspaceDir?: string): string[] {
  const roots = [workspaceDir];
  if (sandboxWorkspaceDir && sandboxWorkspaceDir !== workspaceDir) {
    roots.push(sandboxWorkspaceDir);
  }
  return roots;
}

function resolveDownloadName(fileName: string | undefined, mediaUrl: string): string {
  const trimmed = fileName?.trim();
  if (trimmed) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(mediaUrl)) {
    try {
      const parsed = new URL(mediaUrl);
      const candidate = path.basename(parsed.pathname);
      return candidate || "download";
    } catch {
      return "download";
    }
  }
  return path.basename(mediaUrl) || "download";
}

function isLocalMediaNotFound(error: unknown): error is LocalMediaAccessError {
  return error instanceof LocalMediaAccessError && error.code === "not-found";
}

function buildSandboxReadArgs(containerName: string, containerPath: string): string[] {
  const script = [
    "set -eu",
    'path="$1"',
    'if [ ! -f "$path" ]; then',
    `  exit ${SANDBOX_MEDIA_NOT_FOUND_EXIT_CODE}`,
    "fi",
    'cat -- "$path"',
  ].join("\n");
  return ["exec", "-i", containerName, "sh", "-c", script, "openclaw-chat-media", containerPath];
}

async function tryLoadMediaFromSandbox(params: {
  cfg: OpenClawConfig;
  sessionKey: string;
  workspaceDir: string;
  target: string;
}): Promise<WebMediaResult | null> {
  const sandbox = await resolveSandboxContext({
    config: params.cfg,
    sessionKey: params.sessionKey,
    workspaceDir: params.workspaceDir,
  });
  if (!sandbox?.fsBridge) {
    return null;
  }

  let resolved;
  try {
    resolved = sandbox.fsBridge.resolvePath({ filePath: params.target });
  } catch {
    return null;
  }

  const result = await execDockerRaw(
    buildSandboxReadArgs(sandbox.containerName, resolved.containerPath),
    {
      allowFailure: true,
    },
  );
  if (result.code === SANDBOX_MEDIA_NOT_FOUND_EXIT_CODE) {
    return null;
  }
  if (result.code !== 0) {
    const stderr = result.stderr.toString("utf8").trim();
    throw new Error(stderr || `Failed to read sandbox media: ${resolved.containerPath}`);
  }

  return await loadWebMedia(params.target, {
    maxBytes: MAX_CHAT_MEDIA_DOWNLOAD_BYTES,
    sandboxValidated: true,
    readFile: async () => result.stdout,
  });
}

export async function readChatMediaDownload(params: {
  mediaUrl: string;
  sessionKey: string;
}): Promise<{ content: string; fileName: string; mimeType: string }> {
  const { cfg } = loadSessionEntry(params.sessionKey);
  const agentId = resolveSessionAgentId({ sessionKey: params.sessionKey, config: cfg });
  const workspaceDir = resolveAgentWorkspaceDir(cfg, agentId);
  const sandbox = await ensureSandboxWorkspaceForSession({
    config: cfg,
    sessionKey: params.sessionKey,
    workspaceDir,
  });
  const normalizeMedia = createReplyMediaPathNormalizer({
    cfg,
    sessionKey: params.sessionKey,
    workspaceDir,
  });
  const normalized = await normalizeMedia({ mediaUrl: params.mediaUrl });
  const target = normalized.mediaUrl?.trim();
  if (!target) {
    throw new Error("download media source is empty after normalization");
  }

  let media: WebMediaResult;
  try {
    media = await loadWebMedia(target, {
      maxBytes: MAX_CHAT_MEDIA_DOWNLOAD_BYTES,
      localRoots: buildAllowedRoots(workspaceDir, sandbox?.workspaceDir),
    });
  } catch (error) {
    if (!isLocalMediaNotFound(error)) {
      throw error;
    }
    const sandboxMedia = await tryLoadMediaFromSandbox({
      cfg,
      sessionKey: params.sessionKey,
      workspaceDir,
      target,
    });
    if (!sandboxMedia) {
      throw error;
    }
    media = sandboxMedia;
  }

  return {
    content: media.buffer.toString("base64"),
    fileName: resolveDownloadName(media.fileName, target),
    mimeType: media.contentType ?? "application/octet-stream",
  };
}
