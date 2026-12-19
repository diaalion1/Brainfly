import type { IncomingMessage, ServerResponse } from 'node:http';
export function byteRange(header: string | undefined, size: number): { start: number; end: number } | null | false;
export function httpError(request: IncomingMessage, response: ServerResponse, status: number, message: string, extraHeaders?: Record<string, string>): void;
export function serveFile(request: IncomingMessage, response: ServerResponse, filePath: string, options?: { expectedBytes?: number }): Promise<void>;
