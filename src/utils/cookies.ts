export class CookieJar {
  private readonly cookies = new Map<string, string>();

  public constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [key, value] of Object.entries(initial)) {
        if (value) {
          this.cookies.set(key, value);
        }
      }
    }
  }

  public set(name: string, value: string): void {
    this.cookies.set(name, value);
  }

  public get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  public updateFromHeader(setCookieHeaders: string[]): void {
    if (!setCookieHeaders.length) {
      return;
    }
    for (const header of setCookieHeaders) {
      const firstPart = header.split(";", 1)[0]?.trim();
      if (!firstPart) {
        continue;
      }
      const eq = firstPart.indexOf("=");
      if (eq <= 0) {
        continue;
      }
      const name = firstPart.slice(0, eq).trim();
      const value = firstPart.slice(eq + 1).trim();
      if (!name) {
        continue;
      }
      this.cookies.set(name, value);
    }
  }

  public toHeader(): string {
    return Array.from(this.cookies.entries())
      .map(([key, value]) => `${key}=${value}`)
      .join("; ");
  }

  public toObject(): Record<string, string> {
    return Object.fromEntries(this.cookies.entries());
  }
}
