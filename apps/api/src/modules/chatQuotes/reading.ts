// Step 3 — the drawing and the 3D model of a chat quote request (docs/chat-quotes.md).
// TODO(step 3): AI reading of the 2D drawing, reuse of an earlier reading of the same file (sha256), geometry and
// input weight from the 3D model, engineer corrections and Approve drawing (which starts the routing: planning.ts).
import type { FileKind } from './chatQuotes.service'

/** A file of the request has arrived (receiveUpload). Starts what can start by itself. Never throws. */
export const onFileArrived = (_requestId: string, _kind: FileKind): void => {}
