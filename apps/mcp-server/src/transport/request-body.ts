import type http from 'node:http';
import { CONTENT_TYPE, HTTP_HEADERS, HTTP_STATUS } from '@zeromttr/utils/http';

/** Largest request body the server reads (1 MiB). */
export const MAX_BODY_BYTES = 1024 * 1024;

/**
 * Reads the request body as text. When it exceeds `maxBytes` the 413 response is sent here, the request is torn down
 * and the promise resolves to `null`, so the caller must not answer again.
 */
export function readBodyWithLimit(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  maxBytes = MAX_BODY_BYTES
): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let bodyBytes = 0;
    let isTooLarge = false;

    req.on('data', (chunk: Buffer | string) => {
      if (isTooLarge) {
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bodyBytes += buf.length;
      if (bodyBytes > maxBytes) {
        isTooLarge = true;
        req.pause();
        res.writeHead(HTTP_STATUS.PAYLOAD_TOO_LARGE, {
          [HTTP_HEADERS.CONTENT_TYPE]: CONTENT_TYPE.JSON
        });
        res.end(
          JSON.stringify({
            error: 'Payload too large',
            message: 'Request body exceeds 1 MiB limit'
          })
        );
        res.on('finish', () => req.destroy());
        resolve(null);
        return;
      }
      chunks.push(buf);
    });

    req.on('end', () => {
      if (!isTooLarge) {
        resolve(Buffer.concat(chunks).toString('utf-8'));
      }
    });
  });
}
