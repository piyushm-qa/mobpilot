interface FigmaImagesResponse {
  err: string | null;
  images: Record<string, string | null>;
}

/**
 * A minimal Figma REST client. Fetches the rendered PNG for one node from a
 * Figma file using a personal access token sent as the `X-Figma-Token` header.
 */
export class FigmaClient {
  constructor(
    private readonly token: string,
    private readonly baseUrl: string = 'https://api.figma.com/v1',
  ) {}

  async getImage(fileKey: string, nodeId: string, scale = 1): Promise<Buffer> {
    const url = `${this.baseUrl}/images/${encodeURIComponent(fileKey)}`
      + `?ids=${encodeURIComponent(nodeId)}&format=png&scale=${scale}`;
    const meta = await this.req<FigmaImagesResponse>(url);
    if (meta.err) throw new Error(`Figma API: ${meta.err}`);
    const imageUrl = meta.images[nodeId];
    if (!imageUrl) throw new Error(`Figma did not render node ${nodeId}`);
    const res = await fetch(imageUrl);
    if (!res.ok) throw new Error(`Figma image fetch failed: HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  }

  private async req<T>(url: string): Promise<T> {
    const res = await fetch(url, { headers: { 'X-Figma-Token': this.token } });
    if (!res.ok) {
      throw new Error(`Figma API ${res.status}: ${(await res.text()).slice(0, 500)}`);
    }
    return (await res.json()) as T;
  }
}
