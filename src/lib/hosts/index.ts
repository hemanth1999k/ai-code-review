import { bitbucket } from "./bitbucket";
import { github } from "./github";
import type { CodeHost, HostId } from "./types";

export * from "./types";

const HOSTS: Record<HostId, CodeHost> = { bitbucket, github };

export const hostFor = (id: HostId): CodeHost => HOSTS[id];
export const allHosts = (): CodeHost[] => Object.values(HOSTS);
