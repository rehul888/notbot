// The few Node built-ins the server and the tests use; the project has no @types/node.
declare module "node:sqlite" {
  interface StatementSync {
    all(...params: never[]): unknown[];
    get(...params: never[]): unknown;
    run(...params: never[]): { changes: number | bigint; lastInsertRowid: number | bigint };
    columns(): unknown[];
    sourceSQL: string;
  }
  export class DatabaseSync {
    constructor(path: string, options?: { readOnly?: boolean });
    exec(sql: string): void;
    prepare(sql: string): StatementSync;
    close(): void;
  }
}
declare module "node:fs" {
  export function readFileSync(path: string): Uint8Array<ArrayBuffer>;
  export function readFileSync(path: string, encoding: "utf8"): string;
  export function readdirSync(path: string, options: { recursive: true; withFileTypes: true }): { name: string; parentPath: string; isFile(): boolean }[];
  export function existsSync(path: string): boolean;
  export function mkdtempSync(prefix: string): string;
  export function rmSync(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
}
declare module "node:crypto" {
  export function createHash(algorithm: string): { update(data: Uint8Array): { digest(encoding: "base64url"): string } };
}
declare module "node:http" {
  export interface IncomingMessage extends AsyncIterable<Uint8Array> {
    method?: string;
    url?: string;
    headers: Record<string, string | string[] | undefined>;
  }
  export interface ServerResponse {
    headersSent: boolean;
    writeHead(status: number, headers?: Record<string, string | string[]>): void;
    end(data?: string | Uint8Array): void;
    destroy(): void;
  }
  export interface Server {
    listen(port: number, host: string, cb?: () => void): void;
    close(cb?: () => void): void;
    closeIdleConnections(): void;
    address(): { port: number };
  }
  export function createServer(handler: (req: IncomingMessage, res: ServerResponse) => void): Server;
}
declare const process: {
  env: Record<string, string | undefined>;
  on(event: "SIGTERM" | "SIGINT", cb: () => void): void;
  exit(code: number): never;
};
