import { describe, expect, test } from "bun:test";

import { createSecureAuthStorage, type SecureKeyValueStore } from "../src/auth/secure-storage";

function createMemoryStore(): SecureKeyValueStore & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    async getItemAsync(key) {
      return values.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      values.set(key, value);
    },
    async deleteItemAsync(key) {
      values.delete(key);
    },
  };
}

describe("secure authentication storage", () => {
  test("round trips a value larger than the per-entry secure-store limit", async () => {
    const store = createMemoryStore();
    const storage = createSecureAuthStorage(store);
    const value = "session-data".repeat(600);

    await storage.setItem("supabase-auth", value);

    expect(await storage.getItem("supabase-auth")).toBe(value);
    expect([...store.values.values()].filter((entry) => entry.length > 1_800)).toHaveLength(0);
  });

  test("replaces and removes older session chunks", async () => {
    const store = createMemoryStore();
    const storage = createSecureAuthStorage(store);

    await storage.setItem("supabase-auth", "x".repeat(4_000));
    await storage.setItem("supabase-auth", "new-session");
    expect(await storage.getItem("supabase-auth")).toBe("new-session");

    await storage.removeItem("supabase-auth");
    expect(await storage.getItem("supabase-auth")).toBeNull();
    expect(store.values.size).toBe(0);
  });

  test("keeps UTF-8 secure-store entries below the byte limit", async () => {
    const store = createMemoryStore();
    const storage = createSecureAuthStorage(store);
    const value = "🏙️旅".repeat(900);

    await storage.setItem("unicode-session", value);

    const chunks = [...store.values.entries()]
      .filter(([key]) => key.includes(".current.") === false && !key.endsWith(".current"))
      .map(([, chunk]) => chunk);
    expect(chunks.every((chunk) => new TextEncoder().encode(chunk).byteLength <= 1_800)).toBe(true);
    expect(await storage.getItem("unicode-session")).toBe(value);
  });

  test("returns null for an uninitialized key", async () => {
    const storage = createSecureAuthStorage(createMemoryStore());
    expect(await storage.getItem("supabase-auth")).toBeNull();
  });
});
