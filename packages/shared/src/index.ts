import { z } from "zod";

export const tablePreviewInputSchema = z.object({
  schemaName: z.string().min(1),
  tableName: z.string().min(1),
  limit: z.number().int().min(1).max(100).default(25),
});

export const runSyncInputSchema = z.object({
  force: z.boolean().optional(),
});

export const createTableInputSchema = z.object({
  name: z
    .string()
    .min(1)
    .max(63)
    .regex(/^[a-zA-Z_][a-zA-Z0-9_]*$/, "Use letters, numbers, and underscores. Start with a letter or underscore."),
  query: z.string().min(1),
});

export const previewDerivedTableQueryInputSchema = z.object({
  query: z.string().min(1),
  limit: z.number().int().min(1).max(100).default(20),
});
