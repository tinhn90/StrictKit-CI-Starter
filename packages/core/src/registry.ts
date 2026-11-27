/** Explicit, in-memory registry keyed by `id`. Used for validators and standards. */
export class Registry<T extends { readonly id: string }> {
  readonly #items = new Map<string, T>();
  readonly #kind: string;

  constructor(kind: string) {
    this.#kind = kind;
  }

  /** Registers an item. Throws if the id is empty or already registered. */
  register(item: T): void {
    if (typeof item.id !== "string" || item.id.length === 0) {
      throw new TypeError(`${this.#kind} id must be a non-empty string`);
    }
    if (this.#items.has(item.id)) {
      throw new Error(`${this.#kind} "${item.id}" is already registered`);
    }
    this.#items.set(item.id, item);
  }

  get(id: string): T | undefined {
    return this.#items.get(id);
  }

  /** Like `get`, but throws when the id is not registered. */
  require(id: string): T {
    const item = this.#items.get(id);
    if (item === undefined) {
      throw new Error(`${this.#kind} "${id}" is not registered`);
    }
    return item;
  }

  has(id: string): boolean {
    return this.#items.has(id);
  }

  /** Items in registration order. */
  list(): T[] {
    return [...this.#items.values()];
  }
}
