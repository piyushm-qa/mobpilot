interface FigmaImagesResponse {
  err: string | null;
  images: Record<string, string | null>;
}

interface FigmaNode {
  id: string;
  name: string;
  type: string;
  children?: FigmaNode[];
}

interface FigmaFileResponse {
  name: string;
  document: FigmaNode;
}

export interface FigmaFrameRef {
  id: string;
  name: string;
  page: string;
  type: string;
}

export interface FigmaFlowRef {
  /** SECTION node id — used as the "flow" identifier. */
  id: string;
  name: string;
  page: string;
  /** Frames inside this section, in document order. */
  frames: FigmaFrameRef[];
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

  /**
   * Lists every top-level FRAME/COMPONENT in the file, grouped by the page (CANVAS)
   * it lives on. Useful so the UI can offer "pick a frame" instead of asking the
   * user to copy a `nodeId` out of Figma manually.
   */
  async listFrames(fileKey: string): Promise<FigmaFrameRef[]> {
    const url = `${this.baseUrl}/files/${encodeURIComponent(fileKey)}?depth=2`;
    const file = await this.req<FigmaFileResponse>(url);
    const out: FigmaFrameRef[] = [];
    for (const page of file.document.children ?? []) {
      if (page.type !== 'CANVAS') continue;
      for (const node of page.children ?? []) {
        if (node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
          out.push({ id: node.id, name: node.name, page: page.name, type: node.type });
        }
      }
    }
    return out;
  }

  /**
   * Lists "flows" — Figma SECTIONs that group multiple frames into a single
   * end-to-end sequence (e.g. "Onboarding Screens" → OB1, OB2, OB3). Walks
   * depth=3 so we can see frames nested under sections. Frames that live
   * directly on a page (no section parent) are returned as a synthetic flow
   * named after their page so the UI never loses them.
   */
  async listFlows(fileKey: string): Promise<FigmaFlowRef[]> {
    const url = `${this.baseUrl}/files/${encodeURIComponent(fileKey)}?depth=3`;
    const file = await this.req<FigmaFileResponse>(url);
    const flows: FigmaFlowRef[] = [];

    for (const page of file.document.children ?? []) {
      if (page.type !== 'CANVAS') continue;
      const looseFrames: FigmaFrameRef[] = [];
      for (const node of page.children ?? []) {
        if (node.type === 'SECTION') {
          const frames: FigmaFrameRef[] = [];
          for (const child of node.children ?? []) {
            if (child.type === 'FRAME' || child.type === 'COMPONENT' || child.type === 'COMPONENT_SET') {
              frames.push({ id: child.id, name: child.name, page: page.name, type: child.type });
            }
          }
          if (frames.length > 0) {
            flows.push({ id: node.id, name: node.name, page: page.name, frames });
          }
        } else if (node.type === 'FRAME' || node.type === 'COMPONENT' || node.type === 'COMPONENT_SET') {
          looseFrames.push({ id: node.id, name: node.name, page: page.name, type: node.type });
        }
      }
      if (looseFrames.length > 0) {
        flows.push({ id: page.id, name: page.name, page: page.name, frames: looseFrames });
      }
    }

    return flows;
  }

  private async req<T>(url: string): Promise<T> {
    const res = await fetch(url, { headers: { 'X-Figma-Token': this.token } });
    if (!res.ok) {
      throw new Error(`Figma API ${res.status}: ${(await res.text()).slice(0, 500)}`);
    }
    return (await res.json()) as T;
  }
}
