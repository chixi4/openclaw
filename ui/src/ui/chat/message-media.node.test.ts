import { describe, expect, it } from "vitest";
import { extractDisplayTextAndFiles } from "./message-media.ts";

describe("extractDisplayTextAndFiles", () => {
  it("extracts MEDIA paths from assistant text", () => {
    const result = extractDisplayTextAndFiles(
      {
        role: "assistant",
        content: [{ type: "text", text: "Done\nMEDIA:/workspace/outbox/report.pdf" }],
      },
      "Done\nMEDIA:/workspace/outbox/report.pdf",
    );

    expect(result.text).toBe("Done");
    expect(result.files).toEqual([
      expect.objectContaining({
        fileName: "report.pdf",
        mediaUrl: "/workspace/outbox/report.pdf",
      }),
    ]);
  });

  it("falls back to workspace paths even when MEDIA is malformed", () => {
    const result = extractDisplayTextAndFiles(
      {
        role: "assistant",
        content: [
          {
            type: "text",
            text: "输出文件在这里： /workspace/outbox/v1_仅第7页.pptx\nMEDIA",
          },
        ],
      },
      "输出文件在这里： /workspace/outbox/v1_仅第7页.pptx\nMEDIA",
    );

    expect(result.files).toEqual([
      expect.objectContaining({
        fileName: "v1_仅第7页.pptx",
        mediaUrl: "/workspace/outbox/v1_仅第7页.pptx",
      }),
    ]);
  });

  it("reads top-level mediaUrls even when assistant text has no path", () => {
    const result = extractDisplayTextAndFiles(
      {
        role: "assistant",
        content: [{ type: "text", text: "MEDIA" }],
        mediaUrls: ["/workspace/outbox/final-report.pdf"],
      },
      "MEDIA",
    );

    expect(result.files).toEqual([
      expect.objectContaining({
        fileName: "final-report.pdf",
        mediaUrl: "/workspace/outbox/final-report.pdf",
      }),
    ]);
  });
});
