// Reads what a component returned, without a browser. Child components are left
// as they are, by name, so a test looks at one component at a time.
import type { VNode } from 'preact';

export interface Node { type: string; key: unknown; props: Record<string, unknown>; text: string }

export function nodes(tree: unknown): Node[] {
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (!tree || typeof tree !== 'object') return [];
  const v = tree as VNode<Record<string, unknown>>;
  const type = typeof v.type === 'function' ? v.type.name : String(v.type);
  return [{ type, key: v.key, props: v.props, text: text(v) }, ...nodes(v.props.children)];
}

export function text(tree: unknown): string {
  if (Array.isArray(tree)) return tree.map(text).join('');
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  return tree && typeof tree === 'object' ? text((tree as VNode<Record<string, unknown>>).props.children) : '';
}
