import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SandboxFsBridge } from "../../agents/sandbox/fs-bridge.js";
import type { SandboxContext } from "../../agents/sandbox/types.js";

const mockState = vi.hoisted(() => ({
  workspaceDir: "",
  sessionKey: "main",
  containerName: "openclaw-sandbox-main",
  containerPath: "/workspace/outbox/hello.txt",
  dockerStdout: Buffer.from("download me", "utf8"),
}));

function createBridge(): SandboxFsBridge {
  return {
    resolvePath: ({ filePath }) => ({
      hostPath: String(filePath),
      relativePath: "outbox/hello.txt",
      containerPath: mockState.containerPath,
    }),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    mkdirp: vi.fn(),
    remove: vi.fn(),
    rename: vi.fn(),
    stat: vi.fn(),
  };
}

function createSandboxContext(): SandboxContext {
  return {
    enabled: true,
    sessionKey: mockState.sessionKey,
    workspaceDir: mockState.workspaceDir,
    agentWorkspaceDir: mockState.workspaceDir,
    workspaceAccess: "rw",
    containerName: mockState.containerName,
    containerWorkdir: "/workspace",
    docker: {
      image: "sandbox-image",
      containerPrefix: "openclaw-sandbox-",
      workdir: "/workspace",
      readOnlyRoot: true,
      tmpfs: [],
      network: "none",
      env: { LANG: "C.UTF-8" },
      capDrop: ["ALL"],
    },
    tools: { allow: [], deny: [] },
    browserAllowHostControl: false,
    fsBridge: createBridge(),
  };
}

vi.mock("../session-utils.js", () => ({
  loadSessionEntry: () => ({
    cfg: {},
  }),
}));

vi.mock("../../agents/agent-scope.js", () => ({
  resolveSessionAgentId: () => "student-main",
  resolveAgentWorkspaceDir: () => mockState.workspaceDir,
}));

vi.mock("../../agents/sandbox.js", () => ({
  ensureSandboxWorkspaceForSession: () =>
    Promise.resolve({
      workspaceDir: mockState.workspaceDir,
      containerWorkdir: "/workspace",
    }),
  resolveSandboxContext: () => Promise.resolve(createSandboxContext()),
}));

const execDockerRawMock = vi.fn(async () => ({
  stdout: mockState.dockerStdout,
  stderr: Buffer.alloc(0),
  code: 0,
}));

vi.mock("../../agents/sandbox/docker.js", () => ({
  execDockerRaw: execDockerRawMock,
}));

const { readChatMediaDownload } = await import("./chat-media-download.js");

describe("readChatMediaDownload", () => {
  afterEach(async () => {
    execDockerRawMock.mockClear();
    if (mockState.workspaceDir) {
      await fs.rm(mockState.workspaceDir, { recursive: true, force: true });
    }
    mockState.workspaceDir = "";
  });

  it("reads sandbox media when the normalized host path is missing", async () => {
    mockState.workspaceDir = await fs.mkdtemp(path.join(os.tmpdir(), "openclaw-chat-media-"));

    const result = await readChatMediaDownload({
      sessionKey: mockState.sessionKey,
      mediaUrl: "/workspace/outbox/hello.txt",
    });

    expect(result.fileName).toBe("hello.txt");
    expect(result.mimeType).toBe("text/plain");
    expect(Buffer.from(result.content, "base64").toString("utf8")).toBe("download me");
    expect(execDockerRawMock).toHaveBeenCalledTimes(1);
    expect(execDockerRawMock.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        "exec",
        "-i",
        mockState.containerName,
        "sh",
        "-c",
        expect.stringContaining('cat -- "$path"'),
        "openclaw-chat-media",
        mockState.containerPath,
      ]),
    );
  });
});
