import type { Fragment, Mark, Node as PmNode, Slice } from '@tiptap/pm/model';

const INDENT = '  ';

function formatInlineMarks(text: string, marks: readonly Mark[]): string {
    if (!text || marks.length === 0) {
        return text;
    }

    let result = text;

    // Apply code innermost so other marks wrap cleanly around it.
    const ordered = [...marks].sort((a, b) => {
        if (a.type.name === 'code') {
            return -1;
        }

        if (b.type.name === 'code') {
            return 1;
        }

        return 0;
    });

    for (const mark of ordered) {
        switch (mark.type.name) {
            case 'code': {
                const tickRun = result.match(/`+/g);
                const fence = tickRun
                    ? '`'.repeat(Math.max(...tickRun.map((m) => m.length)) + 1)
                    : '`';
                const needsPad = result.startsWith('`') || result.endsWith('`');
                result = needsPad
                    ? `${fence} ${result} ${fence}`
                    : `${fence}${result}${fence}`;
                break;
            }
            case 'bold':
                result = `**${result}**`;
                break;
            case 'italic':
                result = `*${result}*`;
                break;
            case 'strike':
                result = `~~${result}~~`;
                break;
            case 'highlight':
                result = `==${result}==`;
                break;
        }
    }

    return result;
}

function serializeInline(fragment: Fragment): string {
    const parts: string[] = [];

    fragment.forEach((node) => {
        if (node.isText) {
            parts.push(formatInlineMarks(node.text ?? '', node.marks));

            return;
        }

        switch (node.type.name) {
            case 'hardBreak':
                parts.push('\n');
                break;
            case 'mention': {
                const label = String(node.attrs.label ?? node.attrs.id ?? '');
                parts.push(`[[${label}]]`);
                break;
            }
            case 'webLink': {
                const href = String(node.attrs.href ?? '');
                const label = String(node.attrs.label ?? '').trim();
                parts.push(
                    label && label !== href ? `[${label}](${href})` : href,
                );
                break;
            }
            case 'blockReference': {
                const target = String(
                    node.attrs.fallback ?? node.attrs.targetUid ?? '',
                );
                parts.push(`((${target}))`);
                break;
            }
            default:
                if (node.content.size > 0) {
                    parts.push(serializeInline(node.content));
                }
        }
    });

    return parts.join('');
}

function indentContinuation(text: string, continuationIndent: string): string {
    return text.replace(/\n/g, `\n${continuationIndent}`);
}

function serializeBlock(node: PmNode, continuationIndent: string): string {
    switch (node.type.name) {
        case 'paragraph':
            return indentContinuation(
                serializeInline(node.content),
                continuationIndent,
            );
        case 'heading': {
            const level = Math.min(
                6,
                Math.max(1, Number(node.attrs.level) || 1),
            );
            const prefix = '#'.repeat(level);

            return `${prefix} ${indentContinuation(serializeInline(node.content), continuationIndent)}`;
        }
        case 'codeBlock': {
            const language = String(node.attrs.language ?? '').trim();
            const code = node.textContent;
            const lines = [`\`\`\`${language}`, ...code.split('\n'), '```'];

            return lines.join(`\n${continuationIndent}`);
        }
        case 'blockquote': {
            const innerLines: string[] = [];
            node.content.forEach((child) => {
                const text = serializeBlock(child, '');
                for (const line of text.split('\n')) {
                    innerLines.push(`> ${line}`);
                }
            });

            return innerLines.join(`\n${continuationIndent}`);
        }
        case 'horizontalRule':
            return '---';
        case 'fileNode': {
            const name = String(node.attrs.originalName ?? 'File');

            return `[${name}]`;
        }
        case 'blockEmbed': {
            const target = String(
                node.attrs.fallback ?? node.attrs.targetUid ?? '',
            );

            return `{{embed: ((${target}))}}`;
        }
        default:
            return indentContinuation(node.textContent, continuationIndent);
    }
}

function serializeListItem(item: PmNode, depth: number): string[] {
    const contentBlocks: PmNode[] = [];
    const childLists: PmNode[] = [];

    item.content.forEach((child) => {
        if (child.type.name === 'bulletList') {
            childLists.push(child);
        } else {
            contentBlocks.push(child);
        }
    });

    // ProseMirror wraps open slices starting inside a nested bullet in a
    // shell listItem whose only child is a bulletList. Unwrap it so we don't
    // emit a bogus empty "- " bullet.
    if (contentBlocks.length === 0 && childLists.length > 0) {
        const lines: string[] = [];

        for (const list of childLists) {
            lines.push(...serializeBulletList(list, depth));
        }

        return lines;
    }

    const prefixIndent = INDENT.repeat(depth);
    const checkbox =
        item.attrs.checked === true
            ? '[x] '
            : item.attrs.checked === false
              ? '[ ] '
              : '';
    const bulletPrefix = `${prefixIndent}- ${checkbox}`;
    const continuationIndent = `${prefixIndent}${INDENT}`;

    const blockStrings = contentBlocks.map((block) =>
        serializeBlock(block, continuationIndent),
    );
    const firstBlock = blockStrings[0] ?? '';
    const restBlocks = blockStrings.slice(1);

    const lines: string[] = [`${bulletPrefix}${firstBlock}`];

    for (const extra of restBlocks) {
        lines.push(`${continuationIndent}${extra}`);
    }

    for (const list of childLists) {
        lines.push(...serializeBulletList(list, depth + 1));
    }

    return lines;
}

function serializeBulletList(list: PmNode, depth: number): string[] {
    const lines: string[] = [];

    list.content.forEach((child) => {
        if (child.type.name === 'listItem') {
            lines.push(...serializeListItem(child, depth));
        } else if (child.type.name === 'bulletList') {
            lines.push(...serializeBulletList(child, depth));
        } else {
            lines.push(serializeBlock(child, INDENT.repeat(depth)));
        }
    });

    return lines;
}

/**
 * Unwrap a single inline selection inside one paragraph (no multiple list items,
 * no nested bullets, no checkbox) so copying a few words doesn't add "- ".
 */
function singleInlineParagraph(slice: Slice): PmNode | null {
    if (slice.content.childCount !== 1) {
        return null;
    }

    let node: PmNode = slice.content.firstChild!;

    // Drill through single-child bulletList -> listItem wrappers
    while (node.type.name === 'bulletList' && node.childCount === 1) {
        const child = node.firstChild!;

        if (child.type.name === 'listItem' && child.childCount === 1) {
            if (typeof child.attrs.checked === 'boolean') {
                return null;
            }

            node = child.firstChild!;
        } else {
            return null;
        }
    }

    if (node.type.name === 'paragraph') {
        return node;
    }

    return null;
}

/**
 * Serialize a ProseMirror clipboard slice into compact, indented Markdown
 * matching Yeidle's outliner view (no ProseMirror double-newline bloat).
 */
export function serializeSliceToMarkdown(slice: Slice): string {
    if (slice.content.size === 0) {
        return '';
    }

    // Inline partial selection inside a single paragraph (e.g. copying a phrase)
    const inlinePara = singleInlineParagraph(slice);

    if (inlinePara) {
        return serializeInline(inlinePara.content);
    }

    const lines: string[] = [];

    slice.content.forEach((child) => {
        if (child.type.name === 'bulletList') {
            lines.push(...serializeBulletList(child, 0));
        } else if (child.type.name === 'listItem') {
            lines.push(...serializeListItem(child, 0));
        } else {
            lines.push(serializeBlock(child, ''));
        }
    });

    return lines.join('\n');
}
