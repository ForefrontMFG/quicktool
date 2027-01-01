import "server-only";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";

// Fail loud, not silent: a missing DATABASE_URL should crash on first
// import, not surface as a cryptic connection error three layers down.
if (!process.env.DATABASE_URL) {
  throw new Error(
    "DATABASE_URL is not set. Copy .env.example to .env and fill in your local Postgres connection string.",
  );
}

// Singleton across hot reloads in dev — a fresh client per reload would
// exhaust Postgres connections. After `prisma generate` the class is a new one,
// and the old client doesn't know the new tables, so that one is replaced.
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; prismaClass?: typeof PrismaClient };

const connect = () => new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const kept = globalForPrisma.prismaClass === PrismaClient ? globalForPrisma.prisma : undefined;

export const db = kept ?? connect();

if (process.env.NODE_ENV !== "production") {
  if (!kept) void globalForPrisma.prisma?.$disconnect().catch(() => {});
  globalForPrisma.prisma = db;
  globalForPrisma.prismaClass = PrismaClient;
}
