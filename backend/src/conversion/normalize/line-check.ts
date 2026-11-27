import { load } from 'cheerio';
import type { FidelityWarning } from '../../contracts/document.js';
import type { SourceLine } from '../coda/content-provider.js';
import { compactText } from './html-normalizer.js';
import type { ListItemDetail, ParsedBlock } from './model.js';

const EXPECTED: Record<string, string> = {
  checkboxList: 'CHECKLIST',
  code: 'CODE',
  blockQuote: 'QUOTE',
  pullQuote: 'QUOTE',
  h1: 'HEADING',
  h2: 'HEADING',
  h3: 'HEADING',
};

function blockTypes(blocks: ParsedBlock[], found = new Set<string>()): Set<string> {
  const items = (list: ListItemDetail[]) =>
    list.forEach((item) => {
      if (item.checked !== undefined) found.add('CHECKLIST');
      blockTypes(item.blocks ?? [], found);
      items(item.children ?? []);
    });
  for (const block of blocks) {
    found.add(block.type);
    if (block.type === 'LIST' || block.type === 'CHECKLIST') items(block.items);
    if (block.type === 'QUOTE' || block.type === 'CALLOUT') blockTypes(block.blocks, found);
  }
  return found;
}

/**
 * Compares the export with Coda's line view of the same page. The line view
 * leaves out link text, so a line may match the export with links removed.
 */
export function checkAgainstLines(html: string, blocks: ParsedBlock[], lines: SourceLine[]): FidelityWarning[] {
  const $ = load(html);
  const full = compactText($('body').text());
  $('a').remove();
  const withoutLinks = compactText($('body').text());

  const missing = lines.filter((line) => {
    const text = compactText(line.text.replace(/```/g, ''));
    return text !== '' && !full.includes(text) && !withoutLinks.includes(text);
  }).length;

  const warnings: FidelityWarning[] = [];
  if (missing > 0) {
    warnings.push({
      code: 'LINES_NOT_IN_EXPORT',
      message: `${missing} line(s) Coda lists for this page were not found in its export. Compare the page with the source.`,
      severity: 'WARNING',
    });
  }
  const found = blockTypes(blocks);
  const absent = new Set(
    lines.filter((l) => l.text.trim() && EXPECTED[l.style] && !found.has(EXPECTED[l.style])).map((l) => l.style),
  );
  for (const style of absent) {
    warnings.push({
      code: 'LINE_STYLE_NOT_KEPT',
      message: `Coda lists ${style} lines on this page, but the export did not yield that formatting.`,
      sourceFeature: style,
      severity: 'WARNING',
    });
  }
  return warnings;
}
