export type SecureKeyValueStore = {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
};

const CHUNK_BYTE_LIMIT = 1_800;
const MAX_CHUNKS = 4_096;
const STORAGE_PREFIX = "urban.auth.v1";

type Pointer = { generation: string; chunks: number };

function parsePointer(value: string | null): Pointer | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      "generation" in parsed &&
      typeof parsed.generation === "string" &&
      "chunks" in parsed &&
      typeof parsed.chunks === "number" &&
      Number.isInteger(parsed.chunks) &&
      parsed.chunks > 0 &&
      parsed.chunks <= MAX_CHUNKS
    ) {
      return { generation: parsed.generation, chunks: parsed.chunks };
    }
  } catch {
    return null;
  }
  return null;
}

export function createSecureAuthStorage(store: SecureKeyValueStore) {
  const baseKey = (key: string) => `${STORAGE_PREFIX}.${encodeURIComponent(key)}`;
  const chunkKey = (base: string, generation: string, index: number) =>
    `${base}.${generation}.${index}`;
  let operationQueue = Promise.resolve();
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = operationQueue.then(operation, operation);
    operationQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  };
  const splitIntoByteChunks = (value: string) => {
    const chunks: string[] = [];
    let current = "";
    let currentBytes = 0;

    for (const character of value) {
      const codePoint = character.codePointAt(0) ?? 0;
      const bytes = codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
      if (currentBytes + bytes > CHUNK_BYTE_LIMIT) {
        chunks.push(current);
        current = "";
        currentBytes = 0;
      }
      current += character;
      currentBytes += bytes;
    }

    if (current.length > 0 || chunks.length === 0) chunks.push(current);
    if (chunks.length > MAX_CHUNKS) {
      throw new Error("The secure authentication session is too large to store.");
    }
    return chunks;
  };

  return {
    getItem(key: string): Promise<string | null> {
      return serialize(async () => {
        const base = baseKey(key);
        const pointer = parsePointer(await store.getItemAsync(`${base}.current`));
        if (!pointer) return null;
        const pieces = await Promise.all(
          Array.from({ length: pointer.chunks }, (_, index) =>
            store.getItemAsync(chunkKey(base, pointer.generation, index)),
          ),
        );
        if (pieces.some((piece) => piece === null)) {
          throw new Error("A secure authentication session is incomplete.");
        }
        return pieces.join("");
      });
    },

    setItem(key: string, value: string): Promise<void> {
      return serialize(async () => {
        const base = baseKey(key);
        const pointerKey = `${base}.current`;
        const previous = parsePointer(await store.getItemAsync(pointerKey));
        const generation = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
        const chunks = splitIntoByteChunks(value);

        await Promise.all(
          chunks.map((chunk, index) =>
            store.setItemAsync(chunkKey(base, generation, index), chunk),
          ),
        );
        await store.setItemAsync(
          pointerKey,
          JSON.stringify({ generation, chunks: chunks.length } satisfies Pointer),
        );

        if (previous) {
          await Promise.all(
            Array.from({ length: previous.chunks }, (_, index) =>
              store.deleteItemAsync(chunkKey(base, previous.generation, index)),
            ),
          );
        }
      });
    },

    removeItem(key: string): Promise<void> {
      return serialize(async () => {
        const base = baseKey(key);
        const pointerKey = `${base}.current`;
        const pointer = parsePointer(await store.getItemAsync(pointerKey));
        await store.deleteItemAsync(pointerKey);
        if (pointer) {
          await Promise.all(
            Array.from({ length: pointer.chunks }, (_, index) =>
              store.deleteItemAsync(chunkKey(base, pointer.generation, index)),
            ),
          );
        }
      });
    },
  };
}
