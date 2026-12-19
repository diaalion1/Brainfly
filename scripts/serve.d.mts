import type { Server } from 'node:http';
export function createOfflineServer(options?: { root?: string; installationFile?: string; morphologyDirectory?: string }): Server;
