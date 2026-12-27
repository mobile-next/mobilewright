import { promisify } from 'node:util';
import { brotliDecompress, gunzip, inflate, inflateRaw } from 'node:zlib';
import type { NetworkSession } from '@mobilewright/protocol';

type FetchedResponse = Awaited<ReturnType<NetworkSession['fetch']>>;
type Decompress = (data: Buffer, options: { maxOutputLength: number }) => Promise<Buffer>;

// Also the largest body that fulfill() can send
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const EXCERPT_LENGTH = 100;

const inflateZlib: Decompress = promisify(inflate);
const inflateWithoutHeader: Decompress = promisify(inflateRaw);
const decompressGzip: Decompress = promisify(gunzip);

/** Some servers leave out the zlib header, which browsers accept. A body without one can look as if it had one. */
async function decompressDeflate(data: Buffer, options: { maxOutputLength: number }): Promise<Buffer> {
  try {
    return await inflateZlib(data, options);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE') {
      throw error;
    }
    return inflateWithoutHeader(data, options).catch((rawError: NodeJS.ErrnoException) => {
      throw rawError.code === 'ERR_BUFFER_TOO_LARGE' ? rawError : error;
    });
  }
}

const DECOMPRESS = new Map<string, Decompress>([
  ['br', promisify(brotliDecompress)],
  ['deflate', decompressDeflate],
  ['gzip', decompressGzip],
  ['x-gzip', decompressGzip],
]);

export function withLowerCaseNames(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [name.toLowerCase(), String(value)]),
  );
}

/** The response of the server to `route.fetch()`. The app has not seen it. */
export class APIResponse<T = any> {
  private readonly allHeaders: Record<string, string>;
  /** What the body is compressed with, in the order it was applied. Empty when body() returns it as it came. */
  private readonly encodings: string[];
  private decompressed: Promise<Buffer> | undefined;

  /** @internal */
  constructor(private readonly response: FetchedResponse) {
    this.allHeaders = withLowerCaseNames(response.headers);
    const encodings = (this.allHeaders['content-encoding'] ?? '')
      .split(',')
      .map((encoding) => encoding.trim().toLowerCase())
      .filter((encoding) => encoding !== '' && encoding !== 'identity');
    // the headers of an empty body, such as after a HEAD request, describe the body it stands for
    const canDecompress = response.body.length > 0 && encodings.every((encoding) => DECOMPRESS.has(encoding));
    this.encodings = canDecompress ? encodings : [];
    if (this.encodings.length > 0) {
      // they describe the compressed body
      delete this.allHeaders['content-encoding'];
      delete this.allHeaders['content-length'];
    }
  }

  /** The URL of the response, after redirects. */
  url(): string {
    return this.response.url;
  }

  status(): number {
    return this.response.status;
  }

  statusText(): string {
    return this.response.statusText;
  }

  /** Whether the status is in the range 200-299. */
  ok(): boolean {
    return this.status() >= 200 && this.status() <= 299;
  }

  /** The response's headers, with lower-case names. Several `set-cookie` headers are separated by line breaks. */
  headers(): Record<string, string> {
    return { ...this.allHeaders };
  }

  /** The body, decompressed when it came with gzip, deflate or br. */
  async body(): Promise<Buffer> {
    this.decompressed ??= this.decompress();
    const body = await this.decompressed;
    // a copy, so that changing it does not change the response
    return Buffer.from(body);
  }

  async text(): Promise<string> {
    const body = await this.body();
    return body.toString('utf-8');
  }

  async json(): Promise<T> {
    const text = await this.text();
    try {
      return JSON.parse(text) as T;
    } catch (cause) {
      const excerpt = text.length > EXCERPT_LENGTH ? `${text.slice(0, EXCERPT_LENGTH)}…` : text;
      throw new Error(`The response of ${this.url()} with status ${this.status()} is not JSON: ${excerpt || 'its body is empty'}`, { cause });
    }
  }

  private async decompress(): Promise<Buffer> {
    let body = this.response.body;
    for (const encoding of [...this.encodings].reverse()) {
      try {
        body = await DECOMPRESS.get(encoding)!(body, { maxOutputLength: MAX_BODY_BYTES });
      } catch (cause) {
        const isTooLarge = (cause as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE';
        const reason = isTooLarge ? `it is larger than ${MAX_BODY_BYTES} bytes, which is the limit` : (cause as Error).message;
        throw new Error(`The ${encoding} body of ${this.url()} could not be decompressed: ${reason}`, { cause });
      }
    }
    return body;
  }
}
