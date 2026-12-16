/** Generic id-keyed content registry used for every data-driven game definition. */
export class ContentRegistry<T extends { id: string }> {
  private readonly items = new Map<string, T>();
  readonly label: string;

  constructor(label: string, initial: T[] = []) {
    this.label = label;
    for (const item of initial) this.register(item);
  }

  register(item: T): this {
    if (this.items.has(item.id)) {
      throw new Error(`${this.label}: duplicate id "${item.id}"`);
    }
    this.items.set(item.id, item);
    return this;
  }

  get(id: string): T {
    const item = this.items.get(id);
    if (!item) throw new Error(`${this.label}: unknown id "${id}"`);
    return item;
  }

  find(id: string): T | undefined {
    return this.items.get(id);
  }

  has(id: string): boolean {
    return this.items.has(id);
  }

  list(): T[] {
    return [...this.items.values()];
  }
}
