import type { BlockPresentation, FontStyle, TextAlign, TextIndent } from '../../shared/types.ts';

export const NO_PRESENTATION: BlockPresentation = {
  textAlign: null,
  textIndent: null,
  fontStyle: null,
};

export interface StyleRule {
  readonly tag: string | null;
  readonly classes: readonly string[];
  readonly specificity: number;
  readonly order: number;
  readonly declarations: Readonly<Record<string, string>>;
}

const ALIGNMENTS = new Set<TextAlign>(['left', 'right', 'center', 'justify']);
const SIMPLE_SELECTOR = /^([a-zA-Z][\w-]*)?((?:\.[\w-]+)*)$/;

function parseDeclarations(body: string): Record<string, string> {
  const declarations: Record<string, string> = {};
  for (const part of body.split(';')) {
    const colon = part.indexOf(':');
    if (colon === -1) continue;
    const property = part.slice(0, colon).trim().toLowerCase();
    const value = part.slice(colon + 1).trim().toLowerCase();
    if (property.length > 0 && value.length > 0) declarations[property] = value;
  }
  return declarations;
}

function parseSelector(selector: string): { tag: string | null; classes: string[] } | null {
  const trimmed = selector.trim();
  if (trimmed === '*') return { tag: null, classes: [] };
  const match = SIMPLE_SELECTOR.exec(trimmed);
  if (!match) return null;
  const tag = match[1] ? match[1].toLowerCase() : null;
  const classes = (match[2] ?? '').split('.').filter((name) => name.length > 0);
  if (tag === null && classes.length === 0) return null;
  return { tag, classes };
}

export function parseStylesheet(css: string, firstOrder = 0): StyleRule[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: StyleRule[] = [];
  let order = firstOrder;

  for (const match of source.matchAll(/([^{}@]+)\{([^{}]*)\}/g)) {
    const declarations = parseDeclarations(match[2] ?? '');
    if (Object.keys(declarations).length === 0) continue;

    for (const selector of (match[1] ?? '').split(',')) {
      const parsed = parseSelector(selector);
      if (!parsed) continue;
      rules.push({
        tag: parsed.tag,
        classes: parsed.classes,
        specificity: parsed.classes.length * 10 + (parsed.tag ? 1 : 0),
        order,
        declarations,
      });
      order += 1;
    }
  }
  return rules;
}

export interface StyledElement {
  readonly tag: string;
  readonly classes: readonly string[];
  readonly inlineStyle: string | null;
}

function matches(rule: StyleRule, element: StyledElement): boolean {
  if (rule.tag !== null && rule.tag !== element.tag.toLowerCase()) return false;
  return rule.classes.every((name) => element.classes.includes(name));
}

function toIndent(value: string): TextIndent | null {
  const amount = Number.parseFloat(value);
  if (Number.isNaN(amount) || amount === 0) return null;
  return amount > 0 ? 'first-line' : 'hanging';
}

export function resolvePresentation(
  rules: readonly StyleRule[],
  element: StyledElement,
): BlockPresentation {
  const winning = rules
    .filter((rule) => matches(rule, element))
    .sort((a, b) => a.specificity - b.specificity || a.order - b.order);

  const declarations: Record<string, string> = {};
  for (const rule of winning) Object.assign(declarations, rule.declarations);
  if (element.inlineStyle) {
    Object.assign(declarations, parseDeclarations(element.inlineStyle));
  }

  const align = declarations['text-align'];
  const indent = declarations['text-indent'];
  const style = declarations['font-style'];

  return {
    textAlign: align && ALIGNMENTS.has(align as TextAlign) ? (align as TextAlign) : null,
    textIndent: indent ? toIndent(indent) : null,
    fontStyle: (style === 'italic' || style === 'oblique' ? 'italic' : null) as FontStyle | null,
  };
}
