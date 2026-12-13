/**
 * Character-offset conversion between stored unit plain text and `.unit-text` DOM nodes,
 * skipping footnote markers (`sup.fn-mark`) so offsets remain 100% invariant.
 */

export function collectUnitTextNodes(root: Element): Text[] {
  const out: Text[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      const parent = node.parentElement;
      if (parent?.closest('sup.fn-mark, .para-note-badge')) return NodeFilter.FILTER_REJECT;
      return (node.nodeValue?.length ?? 0) > 0
        ? NodeFilter.FILTER_ACCEPT
        : NodeFilter.FILTER_SKIP;
    },
  });
  let cur: Node | null;
  while ((cur = walker.nextNode())) out.push(cur as Text);
  return out;
}

export function storedOffset(root: Element, container: Node, offset: number): number | null {
  const nodes = collectUnitTextNodes(root);
  let total = 0;

  // Handle element-level container (e.g. triple-click selecting the paragraph element)
  if (container.nodeType === Node.ELEMENT_NODE) {
    const child = container.childNodes[offset];
    if (!child) {
      return nodes.reduce((sum, n) => sum + (n.nodeValue?.length ?? 0), 0);
    }
    for (const n of nodes) {
      const pos = child.compareDocumentPosition(n);
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) {
        total += n.nodeValue?.length ?? 0;
      } else {
        break;
      }
    }
    return total;
  }

  for (const n of nodes) {
    if (n === container) {
      return total + Math.max(0, Math.min(offset, n.nodeValue?.length ?? 0));
    }
    total += n.nodeValue?.length ?? 0;
  }
  return null;
}

export function caretOffsetFromPoint(root: Element, x: number, y: number): number | null {
  const doc = document as any;
  let node: Node | null = null;
  let offset = 0;

  if (typeof doc.caretPositionFromPoint === 'function') {
    const pos = doc.caretPositionFromPoint(x, y);
    if (pos) {
      node = pos.offsetNode;
      offset = pos.offset;
    }
  } else if (typeof doc.caretRangeFromPoint === 'function') {
    const range = doc.caretRangeFromPoint(x, y) as Range | null;
    if (range) {
      node = range.startContainer;
      offset = range.startOffset;
    }
  }

  if (!node || !root.contains(node)) return null;
  return storedOffset(root, node, offset);
}
