type DownloadPayload = {
  content: string;
  fileName: string;
  mimeType: string;
};

function decodeBase64(content: string): Uint8Array {
  const binary = window.atob(content);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function triggerBase64FileDownload(payload: DownloadPayload): void {
  const bytes = decodeBase64(payload.content);
  const blob = new Blob([bytes], { type: payload.mimeType || "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = payload.fileName || "download";
  anchor.rel = "noopener";
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
