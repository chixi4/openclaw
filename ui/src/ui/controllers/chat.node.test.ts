import { describe, expect, it, vi } from "vitest";
import { triggerBase64FileDownload } from "../download.ts";
import { downloadChatAttachment, sendChatMessage, type ChatState } from "./chat.ts";

vi.mock("../download.ts", () => ({
  triggerBase64FileDownload: vi.fn(),
}));

function createState(overrides: Partial<ChatState> = {}): ChatState {
  return {
    chatAttachments: [],
    chatLoading: false,
    chatMessage: "",
    chatMessages: [],
    chatRunId: null,
    chatSending: false,
    chatStream: null,
    chatStreamStartedAt: null,
    chatThinkingLevel: null,
    client: null,
    connected: true,
    lastError: null,
    sessionKey: "main",
    ...overrides,
  };
}

describe("sendChatMessage", () => {
  it("sends non-image attachments as file payloads", async () => {
    const request = vi.fn().mockResolvedValue({ runId: "run-1" });
    const state = createState({
      connected: true,
      client: { request } as unknown as ChatState["client"],
    });

    await sendChatMessage(state, "please read this", [
      {
        id: "att-1",
        kind: "file",
        dataUrl: "data:text/plain;base64,aGVsbG8=",
        fileName: "notes.txt",
        mimeType: "text/plain",
        sizeBytes: 5,
      },
    ]);

    expect(request).toHaveBeenCalledWith("chat.send", {
      sessionKey: "main",
      message: "please read this",
      deliver: false,
      idempotencyKey: expect.any(String),
      attachments: [
        {
          type: "file",
          mimeType: "text/plain",
          fileName: "notes.txt",
          content: "aGVsbG8=",
        },
      ],
    });
  });
});

describe("downloadChatAttachment", () => {
  it("downloads chat attachments through the gateway", async () => {
    const request = vi.fn().mockResolvedValue({
      content: "aGVsbG8=",
      fileName: "hello.txt",
      mimeType: "text/plain",
    });
    const state = createState({
      connected: true,
      client: { request } as unknown as ChatState["client"],
    });

    const ok = await downloadChatAttachment(state, "/workspace/outbox/hello.txt");

    expect(ok).toBe(true);
    expect(request).toHaveBeenCalledWith("chat.media.download", {
      sessionKey: "main",
      mediaUrl: "/workspace/outbox/hello.txt",
    });
    expect(triggerBase64FileDownload).toHaveBeenCalledWith({
      content: "aGVsbG8=",
      fileName: "hello.txt",
      mimeType: "text/plain",
    });
  });
});
