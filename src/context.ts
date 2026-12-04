import type { Message } from "./types.js";

/** Discard whole completed turns; never leave an orphaned tool result. */
export function contextWindow(pinned: readonly Message[], turns: readonly Message[][], maxCharacters: number): Message[] {
  if (!Number.isSafeInteger(maxCharacters) || maxCharacters < 1) throw new Error("Context limit must be a positive integer.");
  let first = 0;
  let messages = [...pinned, ...turns.flat()];
  while (JSON.stringify(messages).length > maxCharacters && first < turns.length - 1) {
    first++;
    messages = [...pinned, ...turns.slice(first).flat()];
  }
  if (JSON.stringify(messages).length > maxCharacters) throw new Error("context_limit");
  return structuredClone(messages);
}
