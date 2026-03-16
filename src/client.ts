export class ApiClient {
  constructor(private readonly baseUrl: string) {}

  private async request(path: string, init?: RequestInit): Promise<unknown> {
    const response = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        "content-type": "application/json",
        ...(init?.headers ?? {})
      }
    });
    if (!response.ok) {
      throw new Error(await response.text());
    }
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  }

  async get(path: string): Promise<unknown> {
    return await this.request(path);
  }

  async post(path: string, body?: unknown): Promise<unknown> {
    return await this.request(
      path,
      body
        ? {
            method: "POST",
            body: JSON.stringify(body)
          }
        : {
            method: "POST"
          }
    );
  }
}
