import "server-only";
import type { ChatEvent } from "@/lib/chat-types";

/** Streams ChatEvents to the browser as newline-delimited JSON. */
export function eventStream(work: (emit: (e: ChatEvent) => void) => Promise<void>) {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      const emit = (e: ChatEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          closed = true;
        }
      };
      try {
        await work(emit);
      } catch (err) {
        console.error("[chat]", err);
        emit({ type: "error", message: err instanceof Error ? err.message : "Something went wrong." });
      } finally {
        emit({ type: "done" });
        closed = true;
        controller.close();
      }
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
