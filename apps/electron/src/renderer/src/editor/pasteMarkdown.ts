import {
    Fragment,
    type Mark,
    type Node as PmNode,
    type Schema,
} from '@tiptap/pm/model';
import { TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

type ParsedItem = {
    block: PmNode;
    checked: boolean | null;
    indent: number;
    isList: boolean;
    children: ParsedItem[];
};

const MARKDOWN_HINT_RE =
    /(^|\n)\s*(#{1,6}\s+|[-*+]\s+|[-*+]\s+\[[ xX]\]\s+|\d+[.)]\s+|>\s*|```|([-*_])\s*\3\s*\3\s*$)|(\*\*[^*\n]+\*\*|__[^_\n]+__|~~[^~\n]+~~|==[^=\n]+==|`[^`\n]+`|\[[^\]\n]+\]\([^)\s\n]+\))/m;

export function looksLikeMarkdown(text: string): boolean {
    const normalized = text.replace(/\r\n?/g, '\n');

    if (normalized.includes('\n')) {
        return true;
    }

    return MARKDOWN_HINT_RE.test(normalized);
}

function parseInlineMarkdown(
    text: string,
    schema: Schema,
    activeMarks: readonly Mark[] = [],
): PmNode[] {
    if (!text) {
        return [];
    }

    const nodes: PmNode[] = [];
    let pos = 0;

    const pushText = (chunk: string, marks: readonly Mark[] = activeMarks) => {
        if (!chunk) {
            return;
        }

        nodes.push(schema.text(chunk, marks));
    };

    const addMark = (markName: string): readonly Mark[] => {
        const type = schema.marks[markName];

        if (!type || activeMarks.some((m) => m.type === type)) {
            return activeMarks;
        }

        return [...activeMarks, type.create()];
    };

    // Match inline code, markdown links, bold, strike, highlight, italic
    const tokenRe =
        /`([^`\n]+)`|\[([^\]\n]+)\]\(([^)\s\n]+)\)|\*\*([^*\n]+?)\*\*|__([^_\n]+?)__|~~([^~\n]+?)~~|==([^=\n]+?)==|(?<![\w*])\*([^*\n]+?)\*(?!\*)|(?<![\w_])_([^_\n]+?)_(?!\w)/g;

    let match: RegExpExecArray | null;

    while ((match = tokenRe.exec(text)) !== null) {
        if (match.index > pos) {
            pushText(text.slice(pos, match.index));
        }

        if (match[1] !== undefined) {
            // Inline code: do not recurse inside backticks
            pushText(match[1], addMark('code'));
        } else if (match[2] !== undefined && match[3] !== undefined) {
            // Markdown link [label](href)
            const label = match[2];
            const href = match[3];
            const webLinkType = schema.nodes.webLink;

            if (webLinkType) {
                nodes.push(webLinkType.create({ href, label }));
            } else {
                pushText(label);
            }
        } else if (match[4] !== undefined) {
            nodes.push(
                ...parseInlineMarkdown(match[4], schema, addMark('bold')),
            );
        } else if (match[5] !== undefined) {
            nodes.push(
                ...parseInlineMarkdown(match[5], schema, addMark('bold')),
            );
        } else if (match[6] !== undefined) {
            nodes.push(
                ...parseInlineMarkdown(match[6], schema, addMark('strike')),
            );
        } else if (match[7] !== undefined) {
            nodes.push(
                ...parseInlineMarkdown(match[7], schema, addMark('highlight')),
            );
        } else if (match[8] !== undefined) {
            nodes.push(
                ...parseInlineMarkdown(match[8], schema, addMark('italic')),
            );
        } else if (match[9] !== undefined) {
            nodes.push(
                ...parseInlineMarkdown(match[9], schema, addMark('italic')),
            );
        }

        pos = match.index + match[0].length;
    }

    if (pos < text.length) {
        pushText(text.slice(pos));
    }

    return nodes;
}

function indentWidth(raw: string): number {
    let width = 0;

    for (const ch of raw) {
        width += ch === '\t' ? 2 : 1;
    }

    return width;
}

function parsedItemToListItem(item: ParsedItem, schema: Schema): PmNode {
    const content: PmNode[] = [item.block];

    if (item.children.length > 0) {
        content.push(
            schema.nodes.bulletList.create(
                null,
                item.children.map((child) =>
                    parsedItemToListItem(child, schema),
                ),
            ),
        );
    }

    return schema.nodes.listItem.create(
        item.checked === null ? null : { checked: item.checked },
        content,
    );
}

function parseMarkdownToTree(text: string, schema: Schema): ParsedItem[] {
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    const flat: ParsedItem[] = [];

    let i = 0;

    while (i < lines.length) {
        const line = lines[i];

        if (line.trim() === '') {
            i += 1;
            continue;
        }

        // Fenced code block ```lang
        const fenceMatch = /^([ \t]*)```(.*)$/.exec(line);

        if (fenceMatch) {
            const indent = indentWidth(fenceMatch[1]);
            const language = fenceMatch[2].trim() || null;
            const codeLines: string[] = [];
            i += 1;

            while (i < lines.length && !/^[ \t]*```\s*$/.test(lines[i])) {
                codeLines.push(lines[i]);
                i += 1;
            }

            if (i < lines.length) {
                i += 1; // consume closing fence
            }

            const codeText = codeLines.join('\n');
            const codeBlock = schema.nodes.codeBlock.create(
                { language },
                codeText ? [schema.text(codeText)] : [],
            );
            flat.push({
                block: codeBlock,
                checked: null,
                indent,
                isList: false,
                children: [],
            });
            continue;
        }

        // Horizontal rule: ---, ***, ___
        if (/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) {
            flat.push({
                block: schema.nodes.horizontalRule.create(),
                checked: null,
                indent: 0,
                isList: false,
                children: [],
            });
            i += 1;
            continue;
        }

        // Heading: # .. ###### (clamped to Yeidle's 1..3 levels)
        const headingMatch = /^[ \t]*(#{1,6})\s+(.+?)\s*#*$/.exec(line);

        if (headingMatch) {
            const level = Math.min(3, headingMatch[1].length);
            const inline = parseInlineMarkdown(headingMatch[2], schema);
            flat.push({
                block: schema.nodes.heading.create({ level }, inline),
                checked: null,
                indent: 0,
                isList: false,
                children: [],
            });
            i += 1;
            continue;
        }

        // Blockquote: > ...
        const quoteMatch = /^([ \t]*)>\s?(.*)$/.exec(line);

        if (quoteMatch) {
            const indent = indentWidth(quoteMatch[1]);
            const quoteParagraphs: PmNode[] = [];

            while (i < lines.length) {
                const qm = /^[ \t]*>\s?(.*)$/.exec(lines[i]);

                if (!qm) {
                    break;
                }

                quoteParagraphs.push(
                    schema.nodes.paragraph.create(
                        null,
                        parseInlineMarkdown(qm[1], schema),
                    ),
                );
                i += 1;
            }

            flat.push({
                block: schema.nodes.blockquote.create(null, quoteParagraphs),
                checked: null,
                indent,
                isList: false,
                children: [],
            });
            continue;
        }

        // Bullet / task list item: - , * , + , with optional [ ] / [x]
        const bulletMatch = /^([ \t]*)[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/.exec(
            line,
        );

        if (bulletMatch) {
            const indent = indentWidth(bulletMatch[1]);
            const checkboxChar = bulletMatch[2];
            const checked =
                checkboxChar === undefined
                    ? null
                    : checkboxChar.toLowerCase() === 'x';
            const content = bulletMatch[3].trim();
            flat.push({
                block: schema.nodes.paragraph.create(
                    null,
                    parseInlineMarkdown(content, schema),
                ),
                checked,
                indent,
                isList: true,
                children: [],
            });
            i += 1;
            continue;
        }

        // Numbered list item: 1. text or 1) text
        const orderedMatch = /^([ \t]*)\d+[.)]\s+(.*)$/.exec(line);

        if (orderedMatch) {
            const indent = indentWidth(orderedMatch[1]);
            const content = orderedMatch[2].trim();
            flat.push({
                block: schema.nodes.paragraph.create(
                    null,
                    parseInlineMarkdown(content, schema),
                ),
                checked: null,
                indent,
                isList: true,
                children: [],
            });
            i += 1;
            continue;
        }

        // Plain paragraph line
        const trimmed = line.trim();
        flat.push({
            block: schema.nodes.paragraph.create(
                null,
                parseInlineMarkdown(trimmed, schema),
            ),
            checked: null,
            indent: 0,
            isList: false,
            children: [],
        });
        i += 1;
    }

    // Build nested tree from indentation levels for list items
    const roots: ParsedItem[] = [];
    const stack: ParsedItem[] = [];

    for (const item of flat) {
        if (!item.isList) {
            stack.length = 0;
            roots.push(item);
            continue;
        }

        while (
            stack.length > 0 &&
            stack[stack.length - 1].indent >= item.indent
        ) {
            stack.pop();
        }

        if (stack.length === 0) {
            roots.push(item);
        } else {
            stack[stack.length - 1].children.push(item);
        }

        stack.push(item);
    }

    return roots;
}

export function parseMarkdownToListItems(
    text: string,
    schema: Schema,
): PmNode[] {
    return parseMarkdownToTree(text, schema).map((item) =>
        parsedItemToListItem(item, schema),
    );
}

function isListItemEmpty(node: PmNode): boolean {
    for (let i = 0; i < node.childCount; i++) {
        const child = node.child(i);

        if (child.type.name !== 'bulletList') {
            if (child.content.size > 0 || !child.isTextblock) {
                return false;
            }
        }
    }

    return true;
}

/**
 * Handles pasting Markdown text into the Yeidle outliner editor.
 * Returns true if the paste was handled, false to fall back to ProseMirror.
 */
export function handleMarkdownPaste(
    view: EditorView,
    event: ClipboardEvent,
): boolean {
    const clipboard = event.clipboardData;

    if (!clipboard) {
        return false;
    }

    // Let FileNode handle image/file pastes
    if (clipboard.files && clipboard.files.length > 0) {
        return false;
    }

    // Let ProseMirror handle internal Yeidle copy/paste (keeps blockIds, mentions, embeds)
    const html = clipboard.getData('text/html');

    if (html && html.includes('data-pm-slice')) {
        return false;
    }

    // Inside a code block, always paste raw plain text
    const { $from } = view.state.selection;

    if ($from.parent.type.name === 'codeBlock') {
        return false;
    }

    const text = clipboard.getData('text/plain');

    if (!text || !looksLikeMarkdown(text)) {
        return false;
    }

    const schema = view.state.schema;
    const tree = parseMarkdownToTree(text, schema);

    if (tree.length === 0) {
        return false;
    }

    // Single inline paragraph pasted into an existing paragraph (no list/heading/hr/checkbox)
    if (
        tree.length === 1 &&
        !tree[0].isList &&
        tree[0].checked === null &&
        tree[0].children.length === 0 &&
        tree[0].block.type.name === 'paragraph' &&
        $from.parent.type.name === 'paragraph'
    ) {
        event.preventDefault();
        const tr = view.state.tr
            .replaceSelectionWith(tree[0].block, false)
            .scrollIntoView();
        // If pasting inline into non-empty paragraph, insert its inline fragment instead
        if ($from.parent.content.size > 0) {
            const inlineTr = view.state.tr
                .replaceWith(
                    view.state.selection.from,
                    view.state.selection.to,
                    tree[0].block.content,
                )
                .scrollIntoView();
            view.dispatch(inlineTr);
        } else {
            view.dispatch(tr);
        }

        return true;
    }

    const listItems = tree.map((item) => parsedItemToListItem(item, schema));

    // Find enclosing listItem
    let listItemDepth = -1;

    for (let d = $from.depth; d >= 0; d--) {
        if ($from.node(d).type.name === 'listItem') {
            listItemDepth = d;
            break;
        }
    }

    if (listItemDepth === -1) {
        return false;
    }

    event.preventDefault();

    const currentItem = $from.node(listItemDepth);
    const itemPos = $from.before(listItemDepth);
    const itemEnd = $from.after(listItemDepth);
    const fragment = Fragment.fromArray(listItems);

    let tr = view.state.tr;
    let endSelectionPos: number;

    if (
        isListItemEmpty(currentItem) &&
        currentItem.lastChild?.type.name !== 'bulletList'
    ) {
        // Replace the empty current listItem with the pasted items
        tr = tr.replaceWith(itemPos, itemEnd, fragment);
        endSelectionPos = itemPos + fragment.size - 1;
    } else {
        // Insert pasted items right after the current listItem
        tr = tr.insert(itemEnd, fragment);
        endSelectionPos = itemEnd + fragment.size - 1;
    }

    const safePos = Math.min(Math.max(1, endSelectionPos), tr.doc.content.size);
    tr = tr
        .setSelection(TextSelection.near(tr.doc.resolve(safePos), -1))
        .scrollIntoView();
    view.dispatch(tr);

    return true;
}
