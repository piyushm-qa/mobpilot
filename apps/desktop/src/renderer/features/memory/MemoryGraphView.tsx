import { useEffect, useRef, useState } from 'react';
import Graph from 'graphology';
import Sigma, { DEFAULT_STYLES } from 'sigma';
import FA2Layout from 'graphology-layout-forceatlas2/worker';
import { inferSettings } from 'graphology-layout-forceatlas2';
import type { GraphNode, MemoryGraph } from '@mobpilot/memory';
import { put } from '../../lib/api';

/** What a node stands for, as the tab needs it when one is clicked. */
export interface PickedNode {
  id: string;
  kind: GraphNode['kind'];
  label: string;
  ref?: string;
  projectId?: string;
}

interface NodeAttrs {
  label: string;
  kind: GraphNode['kind'];
  ref?: string;
  projectId?: string;
  status?: string;
  x: number;
  y: number;
  size: number;
  color: string;
  placed: boolean;
}

interface Palette {
  project: string; all: string; rule: string; fact: string; episode: string; session: string; entity: string;
  review: string; closed: string; edge: string; edgeStrong: string; dim: string; label: string; surface: string; shadow: string; font: string;
}

/** The graph's colours, from the theme's tokens, so it follows light and dark. */
function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string): string => css.getPropertyValue(name).trim() || fallback;
  const dark = document.documentElement.dataset.theme === 'dark';
  return {
    project: v('--accent', '#6a00f4'),
    all: v('--fg', '#17132e'),
    rule: v('--mobp-violet-400', '#a876ff'),
    fact: v('--info-solid', '#2e90fa'),
    episode: v('--success-solid', '#12b76a'),
    session: v('--fg-3', '#6e6a83'),
    entity: v('--border-strong', '#cbc8d8'),
    review: v('--warning-solid', '#f79009'),
    closed: v('--fg-disabled', '#a29eb5'),
    edge: v('--border-strong', '#cbc8d8'),
    edgeStrong: v('--accent', '#6a00f4'),
    dim: v('--surface-4', '#e3e1ec'),
    label: v('--fg', '#17132e'),
    surface: v('--surface-1', '#ffffff'),
    shadow: dark ? 'rgba(0, 0, 0, 0.6)' : 'rgba(23, 19, 46, 0.18)',
    font: getComputedStyle(document.body).fontFamily || 'Manrope, sans-serif',
  };
}

/** The legend under the graph, in the order a reader meets them. */
export const LEGEND: { kind: GraphNode['kind'] | 'review'; label: string; token: string }[] = [
  { kind: 'all', label: 'All projects', token: '--fg' },
  { kind: 'project', label: 'Project', token: '--accent' },
  { kind: 'rule', label: 'Rule', token: '--mobp-violet-400' },
  { kind: 'fact', label: 'Fact', token: '--info-solid' },
  { kind: 'episode', label: 'Session note', token: '--success-solid' },
  { kind: 'session', label: 'Session', token: '--fg-3' },
  { kind: 'entity', label: 'Screen, feature or topic', token: '--border-strong' },
  { kind: 'review', label: 'Waiting for review', token: '--warning-solid' },
];

function colorOf(n: GraphNode, p: Palette): string {
  if (n.status === 'review') return p.review;
  if (n.status === 'replaced' || n.status === 'archived') return p.closed;
  return p[n.kind];
}

function sizeOf(n: GraphNode): number {
  const w = Math.log2(1 + Math.max(n.weight, 1));
  switch (n.kind) {
    case 'all': return 12;
    case 'project': return 10;
    case 'session': return 4;
    case 'rule': return 5 + w;
    case 'fact': return 4 + w;
    case 'episode': return 4.5;
    default: return 3 + Math.min(w, 4);
  }
}

function build(data: MemoryGraph, p: Palette): Graph<NodeAttrs> {
  const g = new Graph<NodeAttrs>({ type: 'undirected', multi: false, allowSelfLoops: false });
  const count = Math.max(data.nodes.length, 1);
  const radius = 40 + Math.sqrt(count) * 12;
  data.nodes.forEach((n, i) => {
    const angle = (i / count) * Math.PI * 2;
    const placed = typeof n.x === 'number' && typeof n.y === 'number';
    g.addNode(n.id, {
      label: n.label, kind: n.kind, size: sizeOf(n), color: colorOf(n, p), placed,
      x: placed ? n.x! : Math.cos(angle) * radius * (0.6 + Math.random() * 0.4),
      y: placed ? n.y! : Math.sin(angle) * radius * (0.6 + Math.random() * 0.4),
      ...(n.ref ? { ref: n.ref } : {}), ...(n.projectId ? { projectId: n.projectId } : {}), ...(n.status ? { status: n.status } : {}),
    });
  });
  for (const e of data.edges) {
    if (e.source === e.target || !g.hasNode(e.source) || !g.hasNode(e.target)) continue;
    g.mergeEdge(e.source, e.target, { kind: e.kind, size: e.kind === 'replaces' ? 1.6 : 0.7 });
  }
  // A node added since the layout was saved starts beside a neighbour that has its place, so the rest stays put.
  g.forEachNode((key, a) => {
    if (a.placed) return;
    const near = g.neighbors(key).find((k) => g.getNodeAttribute(k, 'placed'));
    if (!near) return;
    g.mergeNodeAttributes(key, { x: g.getNodeAttribute(near, 'x') + (Math.random() - 0.5) * 8, y: g.getNodeAttribute(near, 'y') + (Math.random() - 0.5) * 8 });
  });
  return g;
}

/** Follows the app's light or dark theme, so the graph redraws in the right colours. */
function useThemeName(): string {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme ?? 'light');
  useEffect(() => {
    const o = new MutationObserver(() => setTheme(document.documentElement.dataset.theme ?? 'light'));
    o.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => o.disconnect();
  }, []);
  return theme;
}

/** ForceAtlas2, spread wide enough for the labels: hubs pushed apart, low gravity. */
const layoutSettings = (g: Graph<NodeAttrs>) => ({
  ...inferSettings(g), slowDown: 4, barnesHutOptimize: g.order > 300, scalingRatio: 12, gravity: 0.3, outboundAttractionDistribution: true,
});

/** Fits the whole graph in view again: the layout spreads it after the first frame was framed. */
const fit = (s: Sigma<NodeAttrs>): void => {
  s.refresh();
  void s.getCamera().reset({ duration: 300 });
};

const savePositions = (g: Graph<NodeAttrs>): void => {
  const positions = g.mapNodes((id, a) => ({ id, x: Math.round(a.x * 100) / 100, y: Math.round(a.y * 100) / 100 }));
  void put('/memory/layout', { positions }).catch(() => { /* placed again next time */ });
};

/**
 * The memory graph: projects, the "All projects" hub, sessions, rules, facts, session notes and what they are about.
 * Drawn with sigma (WebGL); the layout is worked out once in a web worker and saved, so it opens in place next time.
 */
export function MemoryGraphView({ data, selected, onPick, relayout }: {
  data: MemoryGraph;
  /** Node to highlight with its neighbours, e.g. `m:<memory id>`. */
  selected: string | null;
  onPick: (node: PickedNode | null) => void;
  /** Changes when the user asks to lay the graph out again. */
  relayout: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const sigmaRef = useRef<Sigma<NodeAttrs> | null>(null);
  const graphRef = useRef<Graph<NodeAttrs> | null>(null);
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const [laying, setLaying] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const theme = useThemeName();

  // Builds the graph and the renderer: again when the data or the theme changes.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const p = readPalette();
    const g = build(data, p);
    graphRef.current = g;
    let renderer: Sigma<NodeAttrs>;
    try {
      renderer = new Sigma<NodeAttrs>(g, el, {
        // Sizes in screen pixels (sigma 4 scales them with the graph by default, so a small graph drew huge nodes), and room
        // around the edge for the labels under the outer nodes.
        settings: { enableNodeDrag: true, itemSizesReference: 'screen', labelRenderedSizeThreshold: 4, stagePadding: 48, minCameraRatio: 0.05, maxCameraRatio: 4, allowInvalidContainer: true },
        styles: {
          nodes: [
            DEFAULT_STYLES.nodes,
            {
              color: (a, s, gs) => (gs.hasHighlighted && !s.isHighlighted && !s.isHovered ? p.dim : a.color),
              labelColor: p.label,
              labelFont: p.font,
              labelSize: 12,
              // Under the node, centred: a label to the right of a node at the edge ran off the graph.
              labelPosition: 'below',
              // Projects and the hub are named; anything else when it is hovered or highlighted, in full. While a memory is
              // highlighted, only it and its neighbours are named, so no other label lies over theirs.
              labelVisibility: (a, s, gs) => (s.isHovered || s.isHighlighted ? 'visible'
                : gs.hasHighlighted ? 'hidden'
                  : a.kind === 'project' || a.kind === 'all' ? 'visible'
                    : a.kind === 'entity' ? 'auto' : 'hidden'),
              backdropColor: p.surface,
              backdropShadowColor: p.shadow,
              cursor: 'pointer',
            },
          ],
          edges: [
            DEFAULT_STYLES.edges,
            { color: (_a, s, gs) => (gs.hasHighlighted ? (s.isHighlighted ? p.edgeStrong : p.dim) : p.edge) },
          ],
        },
      });
    } catch (e) {
      setFailed((e as Error).message || 'This computer could not draw the graph.');
      return;
    }
    setFailed(null);
    sigmaRef.current = renderer;
    renderer.on('clickNode', ({ node }) => {
      const a = g.getNodeAttributes(node);
      pickRef.current({ id: node, kind: a.kind, label: a.label, ...(a.ref ? { ref: a.ref } : {}), ...(a.projectId ? { projectId: a.projectId } : {}) });
    });
    renderer.on('clickStage', () => pickRef.current(null));
    renderer.on('nodeDragEnd', () => savePositions(g));

    // Lays out what has no saved place: briefly when only a few nodes are new, longer for a fresh graph.
    let layout: FA2Layout | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unplaced = g.filterNodes((_k, a) => !a.placed).length;
    if (unplaced && g.order > 1) {
      layout = new FA2Layout(g, { settings: layoutSettings(g) });
      layout.start();
      setLaying(true);
      const ms = unplaced === g.order ? Math.min(1_500 + g.order * 4, 6_000) : 1_500;
      timer = setTimeout(() => {
        layout?.stop();
        setLaying(false);
        savePositions(g);
        fit(renderer);
      }, ms);
    }
    return () => {
      if (timer) clearTimeout(timer);
      layout?.kill();
      renderer.kill();
      sigmaRef.current = null;
      graphRef.current = null;
      setLaying(false);
    };
  }, [data, theme]);

  // "Lay out again": runs the layout from where the nodes are now, then saves it.
  useEffect(() => {
    const g = graphRef.current;
    if (!relayout || !g || g.order < 2) return;
    const layout = new FA2Layout(g, { settings: layoutSettings(g) });
    layout.start();
    setLaying(true);
    const timer = setTimeout(() => { layout.stop(); setLaying(false); savePositions(g); if (sigmaRef.current) fit(sigmaRef.current); }, Math.min(2_000 + g.order * 3, 6_000));
    return () => { clearTimeout(timer); layout.kill(); setLaying(false); };
  }, [relayout]);

  // The selected node and its neighbours stand out; the camera moves to it.
  useEffect(() => {
    const s = sigmaRef.current;
    const g = graphRef.current;
    if (!s || !g) return;
    s.setNodesState(g.nodes(), { isHighlighted: false });
    s.setEdgesState(g.edges(), { isHighlighted: false });
    if (!selected || !g.hasNode(selected)) return;
    s.setNodesState([selected, ...g.neighbors(selected)], { isHighlighted: true });
    s.setEdgesState(g.edges(selected), { isHighlighted: true });
    // The camera moves only when the node is out of view, and never zooms: zooming in pushed the rest off the edges.
    const at = s.getNodeDisplayData(selected);
    if (!at) return;
    const { width, height } = s.getDimensions();
    const p = s.framedGraphToViewport({ x: at.x, y: at.y });
    const margin = 48;
    if (p.x < margin || p.y < margin || p.x > width - margin || p.y > height - margin) void s.getCamera().animate({ x: at.x, y: at.y }, { duration: 400 });
  }, [selected, data, theme]);

  if (failed) return <p className="p-4 text-label text-fg-3">The graph can't be drawn on this computer ({failed}). The list still works.</p>;
  return (
    <div className="relative h-full min-h-[360px] w-full">
      <div ref={box} className="absolute inset-0" aria-label="Memory graph" role="img" />
      {laying && <p className="pointer-events-none absolute top-3 left-3 rounded-control bg-surface-1/90 px-2 py-1 text-caption text-fg-3">Arranging the graph…</p>}
    </div>
  );
}
