// A single, shared Prisma Client instance for the whole app.
// Why this file exists: if every file that needs the database created its
// own `new PrismaClient()`, we'd open far too many database connections
// during development (every file save + auto-restart would add one more).
// Importing `prisma` from here instead means everyone shares one connection.

import { PrismaClient } from "@prisma/client";
import { readReplicas } from "@prisma/extension-read-replicas";

const replicaUrl = process.env.DATABASE_REPLICA_URL?.trim();

const baseClient = new PrismaClient();

export const prisma: PrismaClient = replicaUrl
  ? (baseClient.$extends(
      readReplicas({ url: replicaUrl })
    ) as unknown as PrismaClient)
  : baseClient;

export function isReadReplicaEnabled(): boolean {
  return Boolean(replicaUrl);
}
