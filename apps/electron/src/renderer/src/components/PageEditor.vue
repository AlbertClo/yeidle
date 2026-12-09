<script setup lang="ts">
import { router } from '@inertiajs/vue3';
import { Extension } from '@tiptap/core';
import type { Editor as TiptapEditor } from '@tiptap/core';
import Blockquote from '@tiptap/extension-blockquote';
import Bold from '@tiptap/extension-bold';
import BulletList from '@tiptap/extension-bullet-list';
import Code from '@tiptap/extension-code';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Document from '@tiptap/extension-document';
import Gapcursor from '@tiptap/extension-gapcursor';
import HardBreak from '@tiptap/extension-hard-break';
import Heading from '@tiptap/extension-heading';
import Highlight from '@tiptap/extension-highlight';
import History from '@tiptap/extension-history';
import Italic from '@tiptap/extension-italic';
import ListItem from '@tiptap/extension-list-item';
import Mention from '@tiptap/extension-mention';
import Paragraph from '@tiptap/extension-paragraph';
import Strike from '@tiptap/extension-strike';
import Text from '@tiptap/extension-text';
import { Markdown } from '@tiptap/markdown';
import { isHistoryTransaction } from '@tiptap/pm/history';
import { closeHistory } from '@tiptap/pm/history';
import { Fragment } from '@tiptap/pm/model';
import type { Node as PmNode } from '@tiptap/pm/model';
import type { EditorState } from '@tiptap/pm/state';
import {
    NodeSelection,
    Plugin,
    PluginKey,
    Selection,
    TextSelection,
} from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { EditorView } from '@tiptap/pm/view';
import { useEditor, EditorContent } from '@tiptap/vue-3';
import { generateNKeysBetween } from 'fractional-indexing';
import { common, createLowlight } from 'lowlight';
import {
    Download,
    ExternalLink,
    FolderOpen,
    Pencil,
    RotateCcw,
    Share2,
    Trash2,
} from 'lucide-vue-next';
import { GapCursor } from '@tiptap/pm/gapcursor';
import { uuidv7 } from 'uuidv7';
import { ref, computed, nextTick, onMounted, watch } from 'vue';
import { onBeforeUnmount } from 'vue';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { serializeSliceToMarkdown } from '@/editor/clipboardMarkdown';
import { moveNodeTransaction } from '@/editor/moveNode';
import { splitParentIntoFirstChildTransaction } from '@/editor/splitParentWithChildren';
import { handleMarkdownPaste } from '@/editor/pasteMarkdown';
import { blocksPlainText } from '@/editor/nodeText';
import {
    countNodes,
    takeNodePrefix,
    takeNodeWindow,
} from '@/editor/progressiveNodes';
import { remapNodeSelection } from '@/editor/remapNodeSelection';
import { BlockEmbed } from '@/extensions/blockembed';
import { BlockReference } from '@/extensions/blockreference';
import { CompactHorizontalRule } from '@/extensions/compact-horizontal-rule';
import { FileNode } from '@/extensions/filenode';
import { SlashCommand } from '@/extensions/slashcommand';
import { WebLink } from '@/extensions/weblink';
import { wikiLinkSuggestion } from '@/extensions/wikilink';
import type { EditorSelectionBookmark } from '@/navigation/historyNavigation';
import {
    collapseNode,
    collapseNodes,
    collapsedNodeIds,
    expandNodes,
    isNodeCollapsed,
} from '@/stores/collapsedNodes';
import {
    bindingLabel,
    eventMatchesCommand,
    keyboardShortcutsAvailable,
} from '@/stores/keyBindings';
import type { Node, Page, SearchResult } from '@/types/node';
import { hasOpenModal } from '@/ui/modal';
import { NODE_COMMAND_EVENT } from '@/ui/nodeCommands';
import type { NodeCommand } from '@/ui/nodeCommands';
import { OPEN_RAW_NODE_EDITOR_EVENT } from '@/ui/rawNodeEditor';
import type { LocalSelection, RemoteCursor } from '@/presence/pagePresence';
import { fromBlockPosition, toBlockPosition } from '@/presence/positions';
import {
    RemoteCursors,
    setRemoteCursors as drawRemoteCursors,
} from '@/presence/remoteCursorsExtension';

const lowlight = createLowlight(common);

function openExternal(url: string) {
    fetch('/api/open-external', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
        },
        body: JSON.stringify({ url }),
    });
}

const positionMap = new Map<string, string>();
const childOrderMap = new Map<string | null, string[]>();

function initPositionMap(nodes: Node[], parentId: string | null) {
    const childIds: string[] = [];

    for (const n of nodes) {
        positionMap.set(n.id, n.position);
        childIds.push(n.id);

        if (n.children) {
            initPositionMap(n.children, n.id);
        }
    }

    childOrderMap.set(parentId, childIds);
}

const props = defineProps<{
    nodes: Node[];
    pageId: string;
    // Sync-triggered remounts pass false so the rebuilt editor doesn't
    // steal focus
    autoFocus?: boolean;
    progressiveInitialNodeCount?: number;
    initialFocusBlockId?: string | null;
    initialSelection?: EditorSelectionBookmark | null;
    initialFocusBoundary?: 'start' | 'end' | null;
    navigateAcrossDailyNotes?: boolean;
}>();

initPositionMap(props.nodes, props.pageId);

const sourceParentNodeIds = new Set<string>();

function indexSourceParentNodes(nodes: Node[]): void {
    for (const node of nodes) {
        if ((node.children?.length ?? 0) > 0) {
            sourceParentNodeIds.add(node.id);
            indexSourceParentNodes(node.children ?? []);
        }
    }
}

indexSourceParentNodes(props.nodes);

const emit = defineEmits<{
    update: [nodes: Node[]];
    focusTitle: [];
    focusBacklinks: [];
    initialFocusApplied: [];
    initialSelectionApplied: [];
    selectionChange: [selection: EditorSelectionBookmark];
    navigationDeparture: [selection: EditorSelectionBookmark];
    dailyNoteBoundary: [offset: -1 | 1, focus: 'start' | 'end'];
    /** This window's selection in block terms, for other windows' cursors. */
    presenceSelection: [selection: LocalSelection];
}>();

const RAW_MARKDOWN_NODE_TYPES = new Set([
    'paragraph',
    'heading',
    'blockquote',
    'codeBlock',
    'horizontalRule',
    'text',
    'hardBreak',
]);
const RAW_MARKDOWN_MARK_TYPES = new Set([
    'bold',
    'italic',
    'strike',
    'code',
    'highlight',
]);

interface RawNodeEditorState {
    blockId: string;
    source: string;
    selection: EditorSelectionBookmark;
}

const rawNodeEditorKey = new PluginKey<RawNodeEditorState | null>(
    'rawNodeEditor',
);
let closingRawNodeEditor = false;

function unsupportedRawNodeType(node: PmNode): string | null {
    if (!RAW_MARKDOWN_NODE_TYPES.has(node.type.name)) {
        return node.type.name;
    }

    for (const mark of node.marks) {
        if (!RAW_MARKDOWN_MARK_TYPES.has(mark.type.name)) {
            return mark.type.name;
        }
    }

    for (let index = 0; index < node.childCount; index++) {
        const unsupported = unsupportedRawNodeType(node.child(index));

        if (unsupported) {
            return unsupported;
        }
    }

    return null;
}

function rawNodeContentBlocks(listItem: PmNode): PmNode[] {
    const blocks: PmNode[] = [];

    for (let index = 0; index < listItem.childCount; index++) {
        const child = listItem.child(index);

        if (child.type.name === 'bulletList') {
            break;
        }

        blocks.push(child);
    }

    return blocks;
}

function findRawNodeInDocument(
    document: PmNode,
    blockId: string,
): { node: PmNode; pos: number } | null {
    let found: { node: PmNode; pos: number } | null = null;

    document.descendants((node, pos) => {
        if (node.type.name === 'listItem' && node.attrs.blockId === blockId) {
            found = { node, pos };

            return false;
        }

        return found === null;
    });

    return found;
}

function resizeRawNodeTextarea(textarea: HTMLTextAreaElement): void {
    textarea.style.height = 'auto';
    textarea.style.height = `${textarea.scrollHeight}px`;
}

function openCurrentNodeAsRawText(): void {
    const currentEditor = editor.value;

    if (!currentEditor) {
        toast.error('Select a node before opening the raw text editor.');

        return;
    }

    const activeRawEditor = rawNodeEditorKey.getState(currentEditor.state);

    if (activeRawEditor) {
        const textarea =
            currentEditor.view.dom.querySelector<HTMLTextAreaElement>(
                '.raw-node-editor-source',
            );

        if (
            saveRawNode(
                activeRawEditor.blockId,
                textarea?.value ?? activeRawEditor.source,
                activeRawEditor.selection,
            )
        ) {
            requestAnimationFrame(() => currentEditor.view.focus());
        }

        return;
    }

    const manager = currentEditor.markdown;
    const bookmark = selectionBookmark(currentEditor, false);

    if (!manager || !bookmark) {
        toast.error('Select a node before opening the raw text editor.');

        return;
    }

    const found = findListItem(bookmark.blockId, currentEditor);

    if (!found) {
        toast.error('Could not find the selected node.');

        return;
    }

    const blocks = rawNodeContentBlocks(found.node);
    const unsupported = blocks
        .map(unsupportedRawNodeType)
        .find((type): type is string => type !== null);

    if (unsupported) {
        toast.error(
            'Raw editing is not available for nodes containing links, references, embeds, or files yet.',
        );

        return;
    }

    currentEditor.view.dispatch(
        currentEditor.state.tr.setMeta(rawNodeEditorKey, {
            blockId: bookmark.blockId,
            source: manager.serialize({
                type: 'doc',
                content: blocks.map((block) => block.toJSON()),
            }),
            selection: bookmark,
        }),
    );
}

function rawJsonContainsUnsupportedContent(
    node: Record<string, unknown>,
): boolean {
    if (
        typeof node.type !== 'string' ||
        !RAW_MARKDOWN_NODE_TYPES.has(node.type)
    ) {
        return true;
    }

    const marks = (node.marks as Record<string, unknown>[] | undefined) ?? [];

    if (
        marks.some(
            (mark) =>
                typeof mark.type !== 'string' ||
                !RAW_MARKDOWN_MARK_TYPES.has(mark.type),
        )
    ) {
        return true;
    }

    const children =
        (node.content as Record<string, unknown>[] | undefined) ?? [];

    return children.some(rawJsonContainsUnsupportedContent);
}

function saveRawNode(
    blockId: string,
    source: string,
    bookmark: EditorSelectionBookmark,
): boolean {
    const currentEditor = editor.value;
    const manager = currentEditor?.markdown;

    if (!currentEditor || !manager || !blockId) {
        return false;
    }

    try {
        const parsed = manager.parse(source);
        const content =
            (parsed.content as Record<string, unknown>[] | undefined) ?? [];

        if (content.some(rawJsonContainsUnsupportedContent)) {
            toast.error(
                'This Markdown cannot be represented safely inside one Yeidle node.',
            );

            return false;
        }

        const parsedBlocks =
            content.length > 0
                ? content.map((block) =>
                      currentEditor.schema.nodeFromJSON(block),
                  )
                : [currentEditor.schema.nodes.paragraph.create()];
        const found = findListItem(blockId, currentEditor);

        if (!found) {
            toast.error('The node is no longer available.');

            return false;
        }

        const existingBlocks = rawNodeContentBlocks(found.node);
        const contentStart = found.pos + 1;
        const contentEnd =
            contentStart +
            existingBlocks.reduce((size, block) => size + block.nodeSize, 0);
        const nestedList =
            found.node.lastChild?.type.name === 'bulletList'
                ? found.node.lastChild
                : null;
        const completeContent = Fragment.fromArray([
            ...parsedBlocks,
            ...(nestedList ? [nestedList] : []),
        ]);

        if (!found.node.type.validContent(completeContent)) {
            toast.error(
                'This Markdown cannot be represented safely inside one Yeidle node.',
            );

            return false;
        }

        const transaction = currentEditor.state.tr.replaceWith(
            contentStart,
            contentEnd,
            Fragment.fromArray(parsedBlocks),
        );
        const updated = findRawNodeInDocument(transaction.doc, blockId);

        if (updated) {
            const position = Math.min(
                updated.pos + updated.node.nodeSize - 1,
                Math.max(updated.pos + 1, updated.pos + bookmark.offset),
            );
            const resolved = transaction.doc.resolve(position);
            const selection =
                bookmark.selectionType === 'node' &&
                resolved.nodeAfter &&
                NodeSelection.isSelectable(resolved.nodeAfter)
                    ? NodeSelection.create(transaction.doc, position)
                    : TextSelection.near(resolved, 1);

            transaction.setSelection(selection);
        }

        transaction.setMeta(rawNodeEditorKey, null);

        closingRawNodeEditor = true;
        currentEditor.view.dispatch(transaction);
        queueMicrotask(() => {
            closingRawNodeEditor = false;
        });

        return true;
    } catch {
        toast.error('Could not parse this Markdown.');

        return false;
    }
}

function createRawNodeEditorWidget(rawEditor: RawNodeEditorState): HTMLElement {
    const wrapper = document.createElement('div');
    const textarea = document.createElement('textarea');

    wrapper.className = 'raw-node-editor-widget';
    wrapper.contentEditable = 'false';
    textarea.className = 'raw-node-editor-source';
    textarea.value = rawEditor.source;
    textarea.spellcheck = false;
    textarea.setAttribute('aria-label', 'Raw Markdown');

    const saveAndFocusEditor = (): void => {
        if (
            saveRawNode(rawEditor.blockId, textarea.value, rawEditor.selection)
        ) {
            requestAnimationFrame(() => editor.value?.view.focus());
        }
    };

    textarea.addEventListener('input', () => {
        resizeRawNodeTextarea(textarea);
    });
    textarea.addEventListener('keydown', (event) => {
        event.stopPropagation();

        if (eventMatchesCommand(event, 'edit-node-raw')) {
            event.preventDefault();
            saveAndFocusEditor();

            return;
        }

        if (event.key === 'Escape') {
            event.preventDefault();
            saveAndFocusEditor();

            return;
        }

        if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
            event.preventDefault();
            saveAndFocusEditor();
        }
    });
    textarea.addEventListener('blur', () => {
        if (closingRawNodeEditor) {
            return;
        }

        if (
            !saveRawNode(rawEditor.blockId, textarea.value, rawEditor.selection)
        ) {
            requestAnimationFrame(() => {
                if (textarea.isConnected) {
                    textarea.focus();
                }
            });
        }
    });
    wrapper.append(textarea);

    requestAnimationFrame(() => {
        if (!textarea.isConnected) {
            return;
        }

        resizeRawNodeTextarea(textarea);
        textarea.focus();
        textarea.setSelectionRange(
            textarea.value.length,
            textarea.value.length,
        );
    });

    return wrapper;
}

function focusBoundaryInEditor(
    e: TiptapEditor,
    boundary: 'start' | 'end',
): void {
    const doc = e.state.doc;

    if (boundary === 'end') {
        e.view.focus();
        e.view.dispatch(
            e.state.tr.setSelection(Selection.atEnd(doc)).scrollIntoView(),
        );

        return;
    }

    let firstItemPos = -1;
    let firstItemNode: any = null;
    doc.descendants((node, pos) => {
        if (firstItemPos >= 0) {
            return false;
        }

        if (node.type.name === 'listItem') {
            firstItemPos = pos;
            firstItemNode = node;

            return false;
        }
    });

    if (
        firstItemNode?.firstChild?.type.name === 'fileNode' ||
        firstItemNode?.firstChild?.type.name === 'blockEmbed'
    ) {
        const gapPos = firstItemPos + 1;
        e.view.focus();
        e.view.dispatch(
            e.state.tr
                .setSelection(new GapCursor(doc.resolve(gapPos)))
                .scrollIntoView(),
        );

        return;
    }

    e.commands.focus('start');
}

function focusStart() {
    const e = editor.value;

    if (e) {
        focusBoundaryInEditor(e, 'start');
    }
}

function treePathToNode(
    nodes: Node[],
    targetId: string,
    ancestors: Node[] = [],
): Node[] | null {
    for (const node of nodes) {
        if (node.id === targetId) {
            return ancestors;
        }

        const path = treePathToNode(node.children ?? [], targetId, [
            ...ancestors,
            node,
        ]);

        if (path) {
            return path;
        }
    }

    return null;
}

function treeNodeById(nodes: Node[], targetId: string): Node | null {
    for (const node of nodes) {
        if (node.id === targetId) {
            return node;
        }

        const child = treeNodeById(node.children ?? [], targetId);

        if (child) {
            return child;
        }
    }

    return null;
}

function editorAncestorIds(
    targetEditor: TiptapEditor,
    blockId: string,
): string[] | null {
    const found = findListItem(blockId, targetEditor);

    if (!found) {
        return null;
    }

    const $position = targetEditor.state.doc.resolve(found.pos + 1);
    const ids: string[] = [];

    for (let depth = 1; depth <= $position.depth; depth++) {
        const node = $position.node(depth);

        if (
            node.type.name === 'listItem' &&
            node.attrs.blockId &&
            node.attrs.blockId !== blockId
        ) {
            ids.push(node.attrs.blockId as string);
        }
    }

    return ids;
}

function refreshCollapseDecorations(targetEditor: TiptapEditor): void {
    const transaction = targetEditor.state.tr
        .setMeta(collapseDecorationsKey, {
            nodeIds: [...collapsedNodeIds.value],
        })
        .setMeta('addToHistory', false);
    targetEditor.view.dispatch(transaction);
}

function revealBlockAncestors(
    blockId: string,
    targetEditor?: TiptapEditor,
): void {
    const ancestorIds =
        (targetEditor && editorAncestorIds(targetEditor, blockId)) ??
        treePathToNode(props.nodes, blockId)?.map((node) => node.id) ??
        [];
    const collapsedAncestors = ancestorIds.filter(isNodeCollapsed);

    if (collapsedAncestors.length === 0) {
        return;
    }

    const persistence = expandNodes(collapsedAncestors);

    if (targetEditor) {
        refreshCollapseDecorations(targetEditor);
    }

    void persistence.catch(() => {
        if (targetEditor) {
            refreshCollapseDecorations(targetEditor);
        }

        toast.error('Could not expand the node.');
    });
}

// --- Remote sync support (sync design §7) ---

function findListItem(
    blockId: string,
    targetEditor?: TiptapEditor,
): { pos: number; node: PmNode } | null {
    const e = targetEditor ?? editor.value;

    if (!e) {
        return null;
    }

    let found: { pos: number; node: PmNode } | null = null;
    e.state.doc.descendants((node, pos) => {
        if (found) {
            return false;
        }

        if (node.type.name === 'listItem' && node.attrs.blockId === blockId) {
            found = { pos, node };

            return false;
        }
    });

    return found;
}

/** blockId of the list item containing the current selection, if any. */
function selectionBlockId(): string | null {
    const e = editor.value;

    if (!e || !e.isFocused) {
        return null;
    }

    const $from = e.state.selection.$from;

    for (let depth = $from.depth; depth > 0; depth--) {
        const node = $from.node(depth);

        if (node.type.name === 'listItem') {
            return (node.attrs.blockId as string) ?? null;
        }
    }

    return null;
}

function selectionBookmark(
    targetEditor: TiptapEditor,
    requireFocus = true,
): EditorSelectionBookmark | null {
    if (requireFocus && !targetEditor.isFocused) {
        return null;
    }

    return selectionBookmarkFromState(targetEditor.state);
}

function selectionBookmarkFromState(
    state: EditorState,
): EditorSelectionBookmark | null {
    const selection = state.selection;
    const position =
        selection instanceof NodeSelection ? selection.from : selection.head;
    const $position = state.doc.resolve(position);

    for (let depth = $position.depth; depth > 0; depth--) {
        const node = $position.node(depth);

        if (node.type.name === 'listItem' && node.attrs.blockId) {
            return {
                blockId: node.attrs.blockId as string,
                offset: position - $position.before(depth),
                selectionType:
                    selection instanceof NodeSelection ? 'node' : 'text',
            };
        }
    }

    return null;
}

function emitSelectionBookmark(
    targetEditor: TiptapEditor,
    requireFocus = true,
): void {
    const bookmark = selectionBookmark(targetEditor, requireFocus);

    if (bookmark) {
        emit('selectionChange', bookmark);
    }
}

function restoreSelectionBookmark(
    targetEditor: TiptapEditor,
    bookmark: EditorSelectionBookmark,
): boolean {
    revealBlockAncestors(bookmark.blockId, targetEditor);
    const found = findListItem(bookmark.blockId, targetEditor);

    if (!found) {
        return false;
    }

    const position = Math.min(
        found.pos + found.node.nodeSize - 1,
        Math.max(found.pos + 1, found.pos + bookmark.offset),
    );
    const resolved = targetEditor.state.doc.resolve(position);
    const selection =
        bookmark.selectionType === 'node' &&
        resolved.nodeAfter &&
        NodeSelection.isSelectable(resolved.nodeAfter)
            ? NodeSelection.create(targetEditor.state.doc, position)
            : TextSelection.near(resolved, 1);

    targetEditor.view.dispatch(targetEditor.state.tr.setSelection(selection));

    if (keyboardShortcutsAvailable) {
        targetEditor.view.focus();
    }

    return true;
}

/**
 * Targeted update of one list item's content blocks and checkbox state from
 * remote node data. Only the range that actually differs is replaced, so a
 * cursor elsewhere in the item (even in the same block) maps through the
 * change; undo history and IME state are untouched. Returns false when it
 * can't apply (item missing, schema mismatch); the caller then remounts.
 */
function applyRemoteContent(nodeData: Node): boolean {
    const e = editor.value;

    if (!e) {
        return false;
    }

    const found = findListItem(nodeData.id);

    if (!found) {
        return false;
    }

    const { pos, node } = found;

    try {
        const itemJson = nodeToListItem({ ...nodeData, children: [] });
        const blocks = (itemJson.content as Record<string, unknown>[]).filter(
            (b) => b.type !== 'bulletList',
        );
        const newNodes = blocks.map((b) => e.state.schema.nodeFromJSON(b));

        // Content blocks are the contiguous non-bulletList children at the
        // start of the item
        const oldNodes: PmNode[] = [];
        node.forEach((child) => {
            if (child.type.name !== 'bulletList') {
                oldNodes.push(child);
            }
        });

        const oldContent = Fragment.from(oldNodes);
        const newContent = Fragment.from(newNodes);
        const tr = e.state.tr;
        const start = oldContent.findDiffStart(newContent);

        if (start !== null) {
            let { a: endOld, b: endNew } = oldContent.findDiffEnd(newContent)!;
            const overlap = start - Math.min(endOld, endNew);

            if (overlap > 0) {
                endOld += overlap;
                endNew += overlap;
            }

            // Slicing a whole item gives the slice the right open depths
            // when the change starts or ends inside a block
            const newItem = node.type.create(node.attrs, newContent);
            tr.replace(
                pos + 1 + start,
                pos + 1 + endOld,
                newItem.slice(start, endNew),
            );
        }

        const checked = nodeData.is_checked ?? null;

        if (node.attrs.checked !== checked) {
            tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked });
        }

        if (!tr.docChanged) {
            return true;
        }

        tr.setMeta('remoteSync', true);
        tr.setMeta('addToHistory', false);
        e.view.dispatch(tr);

        return true;
    } catch (err) {
        console.warn('sync: targeted remote update failed', err);

        return false;
    }
}

/** Restore focus to a block after a structural refresh remount. */
function focusBlockInEditor(e: TiptapEditor, blockId: string): boolean {
    revealBlockAncestors(blockId, e);
    const found = findListItem(blockId, e);

    if (!found) {
        return false;
    }

    e.view.focus();
    e.view.dispatch(
        e.state.tr
            .setSelection(
                TextSelection.near(e.state.doc.resolve(found.pos + 1), 1),
            )
            .scrollIntoView(),
    );

    return true;
}

function focusBlock(blockId: string) {
    revealBlockAncestors(blockId, editor.value ?? undefined);
    const e = editor.value;

    if (!e) {
        pendingProgressiveFocusBlockId = blockId;

        return;
    }

    if (!focusBlockInEditor(e, blockId) && !progressiveHydrationComplete) {
        pendingProgressiveFocusBlockId = blockId;
    }
}

function emitPresenceSelection(targetEditor: TiptapEditor): void {
    if (!targetEditor.isFocused) {
        return;
    }

    const { doc, selection } = targetEditor.state;
    const anchor = toBlockPosition(doc, selection.anchor);
    const head = toBlockPosition(doc, selection.head);

    if (anchor && head) {
        emit('presenceSelection', { anchor, head });
    }
}

/** Shows other windows' cursors (in block terms) in this editor. */
function setRemoteCursors(cursors: RemoteCursor[]): void {
    const e = editor.value;

    if (!e || e.isDestroyed) {
        return;
    }

    const doc = e.state.doc;
    drawRemoteCursors(
        e.view,
        cursors.flatMap((cursor) => {
            const anchor = fromBlockPosition(doc, cursor.anchor);
            const head = fromBlockPosition(doc, cursor.head);

            return anchor === null || head === null
                ? []
                : [
                      {
                          key: cursor.key,
                          label: cursor.label,
                          color: cursor.color,
                          anchor,
                          head,
                      },
                  ];
        }),
    );
}

defineExpose({
    setRemoteCursors,
    focusStart,
    applyRemoteContent,
    selectionBlockId,
    focusBlock,
    expandAllPageNodes,
});

// Custom document schema: doc must contain a bulletList
const CustomDocument = Document.extend({
    content: 'bulletList',
});

// Extend ListItem to carry our block ID, with auto-assignment via appendTransaction
const CustomListItem = ListItem.extend({
    content: 'block+',
    addAttributes() {
        return {
            blockId: {
                default: null,
                rendered: false,
                parseHTML: (element: HTMLElement) =>
                    element.getAttribute('data-block-id'),
                renderHTML: (attributes: Record<string, unknown>) => {
                    if (!attributes.blockId) {
                        return {};
                    }

                    return { 'data-block-id': attributes.blockId };
                },
            },
            checked: {
                default: null,
                parseHTML: (element: HTMLElement) => {
                    const val = element.getAttribute('data-checked');

                    if (val === 'true') {
                        return true;
                    }

                    if (val === 'false') {
                        return false;
                    }

                    return null;
                },
                renderHTML: (attributes: Record<string, unknown>) => {
                    if (attributes.checked === null) {
                        return {};
                    }

                    return {
                        'data-checked': String(attributes.checked),
                        class: attributes.checked
                            ? 'is-checked'
                            : 'is-unchecked',
                    };
                },
            },
        };
    },
    addProseMirrorPlugins() {
        return [
            new Plugin({
                appendTransaction: (_transactions, _oldState, newState) => {
                    const seen = new Set<string>();
                    const tr = newState.tr;
                    let modified = false;
                    newState.doc.descendants((node, pos) => {
                        if (node.type.name === 'listItem') {
                            const id = node.attrs.blockId;

                            if (!id || seen.has(id)) {
                                tr.setNodeMarkup(pos, undefined, {
                                    ...node.attrs,
                                    blockId: uuidv7(),
                                });
                                modified = true;
                            } else {
                                seen.add(id);
                            }
                        }
                    });

                    if (modified) {
                        tr.setMeta('blockIdAssignment', true);

                        return tr;
                    }

                    return null;
                },
            }),
        ];
    },
});

function isInCodeBlock(editor: {
    state: { selection: { $head: { parent: { type: { name: string } } } } };
}) {
    return editor.state.selection.$head.parent.type.name === 'codeBlock';
}

function startCodeBlockFromFence(editor: TiptapEditor): boolean {
    const { selection } = editor.state;
    const { $head } = selection;

    if (
        !selection.empty ||
        $head.parent.type.name !== 'paragraph' ||
        $head.parentOffset !== $head.parent.content.size
    ) {
        return false;
    }

    let lineStart = 0;
    let precedingBreakOffset: number | null = null;

    $head.parent.forEach((child, offset) => {
        if (child.type.name === 'hardBreak') {
            precedingBreakOffset = offset;
            lineStart = offset + child.nodeSize;
        }
    });

    const fenceText = $head.parent.textBetween(
        lineStart,
        $head.parent.content.size,
        '',
        '\ufffc',
    );
    const match = /^```([^`\s]*)$/.exec(fenceText);

    if (!match) {
        return false;
    }

    const blockPosition = $head.before($head.depth);
    const beforeContent = $head.parent.content.cut(
        0,
        precedingBreakOffset ?? 0,
    );
    const beforeBlock =
        beforeContent.size > 0
            ? $head.parent.type.create(
                  $head.parent.attrs,
                  beforeContent,
                  $head.parent.marks,
              )
            : null;
    const codeBlock = editor.schema.nodes.codeBlock.create({
        language: match[1] || null,
    });
    const replacement = beforeBlock
        ? Fragment.fromArray([beforeBlock, codeBlock])
        : codeBlock;
    const codeBlockPosition = blockPosition + (beforeBlock?.nodeSize ?? 0);
    const transaction = editor.state.tr.replaceWith(
        blockPosition,
        blockPosition + $head.parent.nodeSize,
        replacement,
    );
    transaction.setSelection(
        TextSelection.create(transaction.doc, codeBlockPosition + 1),
    );
    transaction.scrollIntoView();

    editor.view.dispatch(transaction);

    return true;
}

function closeCodeBlockFence(editor: TiptapEditor): boolean {
    const { selection } = editor.state;
    const { $head } = selection;

    if (
        !selection.empty ||
        $head.parent.type.name !== 'codeBlock' ||
        $head.parentOffset !== $head.parent.content.size
    ) {
        return false;
    }

    const match = /(?:^|\n)```$/.exec($head.parent.textContent);

    if (!match) {
        return false;
    }

    const codeText = $head.parent.textContent.slice(0, match.index);
    const codeBlockPosition = $head.before($head.depth);
    const codeBlock = $head.parent.type.create(
        $head.parent.attrs,
        codeText ? editor.schema.text(codeText) : null,
    );
    const paragraph = editor.schema.nodes.paragraph.create();
    const paragraphPosition = codeBlockPosition + codeBlock.nodeSize;
    const transaction = editor.state.tr.replaceWith(
        codeBlockPosition,
        codeBlockPosition + $head.parent.nodeSize,
        Fragment.fromArray([codeBlock, paragraph]),
    );
    transaction.setSelection(
        TextSelection.create(transaction.doc, paragraphPosition + 1),
    );
    transaction.scrollIntoView();

    editor.view.dispatch(transaction);

    return true;
}

function isListItemEmpty(node: {
    childCount: number;
    child: (i: number) => {
        type: { name: string };
        content: { size: number };
        isTextblock: boolean;
    };
}) {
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

function handleRangeDeleteAcrossListItems(editor: {
    state: any;
    view: any;
}): boolean {
    const { from, to } = editor.state.selection;
    const $from = editor.state.doc.resolve(from);
    const $to = editor.state.doc.resolve(to);

    let fromItemDepth = -1;

    for (let d = $from.depth; d >= 0; d--) {
        if ($from.node(d).type.name === 'listItem') {
            fromItemDepth = d;
            break;
        }
    }

    let toItemDepth = -1;

    for (let d = $to.depth; d >= 0; d--) {
        if ($to.node(d).type.name === 'listItem') {
            toItemDepth = d;
            break;
        }
    }

    if (fromItemDepth < 0 || toItemDepth < 0) {
        return false;
    }

    if ($from.before(fromItemDepth) === $to.before(toItemDepth)) {
        return false;
    }

    const keepBlockId = $from.node(fromItemDepth).attrs.blockId;

    // Track nodes that currently have content — if they become empty after
    // the delete, they're artifacts that need cleanup
    const hadContent = new Set<string>();
    editor.state.doc.descendants((node: any) => {
        if (
            node.type.name === 'listItem' &&
            node.attrs.blockId &&
            !isListItemEmpty(node)
        ) {
            hadContent.add(node.attrs.blockId);
        }
    });

    const tr = editor.state.tr;
    tr.deleteSelection();

    // Remove newly-emptied listItems (artifacts of the range delete).
    // Process one at a time and re-scan, since each removal shifts positions.
    for (;;) {
        let emptyPos = -1;
        let emptyNode: any = null;
        tr.doc.descendants((node: any, pos: number) => {
            if (emptyNode) {
                return false;
            }

            if (
                node.type.name === 'listItem' &&
                hadContent.has(node.attrs.blockId) &&
                isListItemEmpty(node)
            ) {
                emptyPos = pos;
                emptyNode = node;

                return false;
            }
        });

        if (!emptyNode) {
            break;
        }

        const nestedList =
            emptyNode.lastChild?.type.name === 'bulletList'
                ? emptyNode.lastChild
                : null;

        if (nestedList) {
            tr.replaceWith(
                emptyPos,
                emptyPos + emptyNode.nodeSize,
                nestedList.content,
            );
        } else {
            const $p = tr.doc.resolve(emptyPos);

            if (
                $p.parent.type.name === 'bulletList' &&
                $p.parent.childCount === 1
            ) {
                tr.delete($p.before($p.depth), $p.after($p.depth));
            } else {
                tr.delete(emptyPos, emptyPos + emptyNode.nodeSize);
            }
        }
    }

    // Restore blockId on the merged listItem
    const cursorPos = tr.mapping.map(from);
    const $cursor = tr.doc.resolve(cursorPos);

    for (let d = $cursor.depth; d >= 0; d--) {
        if ($cursor.node(d).type.name === 'listItem') {
            const itemPos = $cursor.before(d);
            const item = $cursor.node(d);

            if (item.attrs.blockId !== keepBlockId) {
                tr.setNodeMarkup(itemPos, undefined, {
                    ...item.attrs,
                    blockId: keepBlockId,
                });
            }

            break;
        }
    }

    tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)));
    editor.view.dispatch(tr);

    return true;
}

// Highlight active line and selected lines
const ActiveLineHighlight = Extension.create({
    name: 'activeLineHighlight',
    addProseMirrorPlugins() {
        return [
            new Plugin({
                key: new PluginKey('activeLineHighlight'),
                props: {
                    decorations: (state) => {
                        const { from, to } = state.selection;
                        const decorations: Decoration[] = [];

                        if (from === to) {
                            // Cursor — find the deepest listItem containing it
                            const $pos = state.doc.resolve(from);

                            for (let d = $pos.depth; d >= 0; d--) {
                                if ($pos.node(d).type.name === 'listItem') {
                                    const pos = $pos.before(d);
                                    decorations.push(
                                        Decoration.node(
                                            pos,
                                            pos + $pos.node(d).nodeSize,
                                            { class: 'active-line' },
                                        ),
                                    );
                                    break;
                                }
                            }
                        } else {
                            // Selection — highlight only listItems whose direct text content overlaps
                            state.doc.descendants((node, pos) => {
                                if (node.type.name === 'listItem') {
                                    // Get the range of the first child (the text block, not nested lists)
                                    const firstChild = node.firstChild;

                                    if (firstChild) {
                                        const textStart = pos + 1;
                                        const textEnd =
                                            textStart + firstChild.nodeSize;

                                        if (from < textEnd && to > textStart) {
                                            decorations.push(
                                                Decoration.node(
                                                    pos,
                                                    pos + node.nodeSize,
                                                    { class: 'selected-line' },
                                                ),
                                            );
                                        }
                                    }
                                }
                            });
                        }

                        return DecorationSet.create(state.doc, decorations);
                    },
                },
            }),
        ];
    },
});

const RawNodeEditor = Extension.create({
    name: 'rawNodeEditor',
    addProseMirrorPlugins() {
        return [
            new Plugin<RawNodeEditorState | null>({
                key: rawNodeEditorKey,
                state: {
                    init: () => null,
                    apply: (transaction, previous) => {
                        const meta = transaction.getMeta(rawNodeEditorKey) as
                            RawNodeEditorState | null | undefined;

                        if (meta !== undefined) {
                            return meta;
                        }

                        if (
                            previous &&
                            !findRawNodeInDocument(
                                transaction.doc,
                                previous.blockId,
                            )
                        ) {
                            return null;
                        }

                        return previous;
                    },
                },
                props: {
                    decorations: (state) => {
                        const rawEditor = rawNodeEditorKey.getState(state);

                        if (!rawEditor) {
                            return DecorationSet.create(state.doc, []);
                        }

                        const found = findRawNodeInDocument(
                            state.doc,
                            rawEditor.blockId,
                        );

                        if (!found) {
                            return DecorationSet.create(state.doc, []);
                        }

                        return DecorationSet.create(state.doc, [
                            Decoration.node(
                                found.pos,
                                found.pos + found.node.nodeSize,
                                { class: 'raw-node-editing' },
                            ),
                            Decoration.widget(
                                found.pos + 1,
                                () => createRawNodeEditorWidget(rawEditor),
                                {
                                    key: `raw-node-editor-${rawEditor.blockId}`,
                                    side: -1,
                                },
                            ),
                        ]);
                    },
                },
            }),
        ];
    },
});

const historySelectionScrollKey = new PluginKey<number>(
    'historySelectionScroll',
);

function scrollHistorySelectionIntoView(view: EditorView): void {
    const targetEditor = viewEditor(view);
    const bookmark = selectionBookmarkFromState(view.state);

    if (bookmark) {
        revealBlockAncestors(bookmark.blockId, targetEditor);

        const listItem = view.dom.querySelector<HTMLElement>(
            `li[data-block-id="${CSS.escape(bookmark.blockId)}"]`,
        );

        if (listItem) {
            listItem.scrollIntoView({ block: 'nearest', inline: 'nearest' });

            return;
        }
    }

    const domAtSelection = view.domAtPos(view.state.selection.head).node;
    const element =
        domAtSelection instanceof HTMLElement
            ? domAtSelection
            : domAtSelection.parentElement;
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

const HistorySelectionScroll = Extension.create({
    name: 'historySelectionScroll',
    addProseMirrorPlugins() {
        return [
            new Plugin<number>({
                key: historySelectionScrollKey,
                state: {
                    init: () => 0,
                    apply: (transaction, revision) =>
                        isHistoryTransaction(transaction)
                            ? revision + 1
                            : revision,
                },
                view: (view) => {
                    let revision =
                        historySelectionScrollKey.getState(view.state) ?? 0;

                    return {
                        update: (updatedView) => {
                            const nextRevision =
                                historySelectionScrollKey.getState(
                                    updatedView.state,
                                ) ?? 0;

                            if (nextRevision === revision) {
                                return;
                            }

                            revision = nextRevision;
                            requestAnimationFrame(() => {
                                if (updatedView.dom.isConnected) {
                                    scrollHistorySelectionIntoView(updatedView);
                                }
                            });
                        },
                    };
                },
            }),
        ];
    },
});

interface CollapseDecorationState {
    nodeIds: Set<string>;
}

interface CollapseDecorationMeta {
    nodeIds?: string[];
}

const collapseDecorationsKey = new PluginKey<CollapseDecorationState>(
    'collapsedNodeDecorations',
);

const CollapsedNodeDecorations = Extension.create({
    name: 'collapsedNodeDecorations',
    addProseMirrorPlugins() {
        return [
            new Plugin<CollapseDecorationState>({
                key: collapseDecorationsKey,
                state: {
                    init: () => ({
                        nodeIds: new Set(collapsedNodeIds.value),
                    }),
                    apply: (transaction, previous) => {
                        const meta = transaction.getMeta(
                            collapseDecorationsKey,
                        ) as CollapseDecorationMeta | undefined;

                        if (!meta) {
                            return previous;
                        }

                        return {
                            nodeIds: meta.nodeIds
                                ? new Set(meta.nodeIds)
                                : previous.nodeIds,
                        };
                    },
                },
                props: {
                    decorations: (state) => {
                        const collapseState =
                            collapseDecorationsKey.getState(state);
                        const decorations: Decoration[] = [];

                        state.doc.descendants((node, pos) => {
                            if (node.type.name !== 'listItem') {
                                return;
                            }

                            const blockId =
                                typeof node.attrs.blockId === 'string'
                                    ? node.attrs.blockId
                                    : `position-${pos}`;
                            const hasRenderedChildren =
                                node.lastChild?.type.name === 'bulletList' &&
                                (node.lastChild?.childCount ?? 0) > 0;
                            const hasChildren =
                                hasRenderedChildren ||
                                (!progressiveHydrationComplete &&
                                    sourceParentNodeIds.has(blockId));
                            const collapsed =
                                hasChildren &&
                                Boolean(
                                    collapseState?.nodeIds.has(
                                        node.attrs.blockId as string,
                                    ),
                                );

                            if (hasChildren) {
                                const attributes: Record<string, string> = {
                                    'data-has-children': 'true',
                                    'aria-expanded': collapsed
                                        ? 'false'
                                        : 'true',
                                };

                                if (collapsed) {
                                    attributes.class = 'is-collapsed';
                                    attributes['data-collapsed'] = 'true';
                                }

                                decorations.push(
                                    Decoration.node(
                                        pos,
                                        pos + node.nodeSize,
                                        attributes,
                                    ),
                                );
                            }

                            decorations.push(
                                Decoration.widget(
                                    pos + 1,
                                    () => {
                                        const marker =
                                            document.createElement('span');
                                        marker.className = [
                                            'node-collapse-marker',
                                            hasChildren ? 'is-collapsible' : '',
                                            collapsed ? 'is-collapsed' : '',
                                        ]
                                            .filter(Boolean)
                                            .join(' ');
                                        marker.dataset.blockId = blockId;
                                        marker.contentEditable = 'false';
                                        marker.setAttribute(
                                            'aria-hidden',
                                            hasChildren ? 'false' : 'true',
                                        );

                                        if (hasChildren) {
                                            marker.dataset.collapsible = 'true';
                                            marker.setAttribute(
                                                'role',
                                                'button',
                                            );
                                            marker.setAttribute(
                                                'aria-label',
                                                collapsed
                                                    ? 'Expand node'
                                                    : 'Collapse node',
                                            );
                                            marker.setAttribute(
                                                'aria-expanded',
                                                collapsed ? 'false' : 'true',
                                            );
                                        }

                                        return marker;
                                    },
                                    {
                                        key: `node-collapse-marker:${blockId}:${hasChildren ? 'parent' : 'leaf'}:${collapsed ? 'collapsed' : 'expanded'}`,
                                        side: -1,
                                    },
                                ),
                            );

                            if (typeof node.attrs.checked === 'boolean') {
                                const checked = node.attrs.checked;

                                decorations.push(
                                    Decoration.widget(
                                        pos + 1,
                                        () => {
                                            const checkbox =
                                                document.createElement('span');
                                            checkbox.className = [
                                                'node-checkbox',
                                                checked ? 'is-checked' : '',
                                            ]
                                                .filter(Boolean)
                                                .join(' ');
                                            checkbox.dataset.nodeCheckbox =
                                                'true';
                                            checkbox.dataset.blockId = blockId;
                                            checkbox.contentEditable = 'false';
                                            checkbox.setAttribute(
                                                'role',
                                                'checkbox',
                                            );
                                            checkbox.setAttribute(
                                                'aria-checked',
                                                checked ? 'true' : 'false',
                                            );
                                            checkbox.setAttribute(
                                                'aria-label',
                                                checked
                                                    ? 'Mark node incomplete'
                                                    : 'Mark node complete',
                                            );

                                            return checkbox;
                                        },
                                        {
                                            key: `node-checkbox:${blockId}:${checked ? 'checked' : 'unchecked'}`,
                                            side: -1,
                                        },
                                    ),
                                );
                            }
                        });

                        return DecorationSet.create(state.doc, decorations);
                    },
                },
            }),
        ];
    },
});

// Override Enter to always split list items (never lift/exit the list)
const AlwaysSplitListItem = Extension.create({
    name: 'alwaysSplitListItem',
    addKeyboardShortcuts() {
        return {
            Tab: ({ editor }) => {
                if (isInCodeBlock(editor)) {
                    return false;
                }

                editor.commands.sinkListItem('listItem');

                return true;
            },
            'Shift-Tab': ({ editor }) => {
                if (isInCodeBlock(editor)) {
                    return false;
                }

                editor.commands.liftListItem('listItem');

                return true;
            },
            Backspace: ({ editor }) => {
                if (isInCodeBlock(editor)) {
                    return false;
                }

                if (!editor.state.selection.empty) {
                    return handleRangeDeleteAcrossListItems(editor);
                }

                const { $head } = editor.state.selection;

                if ($head.parentOffset === 0) {
                    // If in a non-paragraph textblock (heading, etc.), convert to paragraph first
                    if ($head.parent.type.name !== 'paragraph') {
                        const pos = $head.before($head.depth);
                        const tr = editor.state.tr.setNodeMarkup(
                            pos,
                            editor.schema.nodes.paragraph,
                        );
                        editor.view.dispatch(tr);

                        return true;
                    }

                    // Find the current list item
                    for (let d = $head.depth; d >= 0; d--) {
                        if ($head.node(d).type.name === 'listItem') {
                            const indexInParent = $head.index(d - 1);

                            // First item in the top-level list — nothing to merge with
                            if (
                                indexInParent === 0 &&
                                $head.node(d - 1) ===
                                    editor.state.doc.firstChild
                            ) {
                                break;
                            }

                            const currentItemStart = $head.start(d) - 1;
                            const currentItemEnd = $head.end(d) + 1;
                            const currentContent = $head.parent.content;

                            // Find the end of the previous visible text block
                            let targetEnd = currentItemStart;
                            editor.state.doc.nodesBetween(
                                0,
                                currentItemStart,
                                (node, pos) => {
                                    if (node.isTextblock) {
                                        targetEnd = pos + node.nodeSize - 1;
                                    }
                                },
                            );

                            if (targetEnd === currentItemStart) {
                                break;
                            }

                            const currentItem = $head.node(d);
                            const nestedList =
                                currentItem.lastChild?.type.name ===
                                'bulletList'
                                    ? currentItem.lastChild
                                    : null;

                            let tr = editor.state.tr;

                            // Insert current block's content at end of target text block
                            if (currentContent.size > 0) {
                                tr = tr.insert(targetEnd, currentContent);
                            }

                            const offset = currentContent.size;

                            // If the current item has children, merge them into the parent's children
                            if (nestedList) {
                                // If this is the first child in a nested list (indexInParent === 0),
                                // insert children's items at the start of the parent's nested list
                                // (before any siblings). Otherwise insert at end of target listItem.
                                if (indexInParent === 0) {
                                    // Insert child items at the position of the current item
                                    // (which is at currentItemStart), so they appear before siblings
                                    tr = tr.insert(
                                        currentItemStart + offset,
                                        nestedList.content,
                                    );
                                } else {
                                    // Find the target listItem that contains targetEnd
                                    let targetListItemEnd = 0;
                                    const $target =
                                        editor.state.doc.resolve(targetEnd);

                                    for (
                                        let td = $target.depth;
                                        td >= 0;
                                        td--
                                    ) {
                                        if (
                                            $target.node(td).type.name ===
                                            'listItem'
                                        ) {
                                            targetListItemEnd = $target.end(td);
                                            break;
                                        }
                                    }

                                    tr = tr.insert(
                                        targetListItemEnd + offset,
                                        nestedList,
                                    );
                                }
                            }

                            const nestedOffset = nestedList
                                ? indexInParent === 0
                                    ? nestedList.content.size
                                    : nestedList.nodeSize
                                : 0;

                            // Determine delete range
                            let delFrom =
                                currentItemStart + offset + nestedOffset;
                            let delTo = currentItemEnd + offset + nestedOffset;
                            const parentList = $head.node(d - 1);

                            if (
                                parentList.type.name === 'bulletList' &&
                                parentList.childCount === 1
                            ) {
                                delFrom =
                                    $head.start(d - 1) -
                                    1 +
                                    offset +
                                    nestedOffset;
                                delTo =
                                    $head.end(d - 1) +
                                    1 +
                                    offset +
                                    nestedOffset;
                            }

                            tr = tr.delete(delFrom, delTo);
                            // Place cursor at join point
                            tr = tr.setSelection(
                                TextSelection.near(tr.doc.resolve(targetEnd)),
                            );
                            editor.view.dispatch(tr);

                            return true;
                        }
                    }
                }

                return false;
            },
            Delete: ({ editor }) => {
                if (isInCodeBlock(editor)) {
                    return false;
                }

                if (!editor.state.selection.empty) {
                    return handleRangeDeleteAcrossListItems(editor);
                }

                const { $head } = editor.state.selection;

                if ($head.parentOffset === $head.parent.content.size) {
                    for (let d = $head.depth; d >= 0; d--) {
                        if ($head.node(d).type.name === 'listItem') {
                            const listItem = $head.node(d);
                            const parent = $head.node(d - 1);
                            const indexInParent = $head.index(d - 1);

                            // Check if the next thing is a nested bulletList (child nodes)
                            // The listItem's content is: [paragraph, ...otherBlocks, bulletList?]
                            const lastChild = listItem.lastChild;

                            if (
                                lastChild?.type.name === 'bulletList' &&
                                $head.parent.type.name !== 'bulletList'
                            ) {
                                // Merge first child's text into current text block
                                const firstChildItem = lastChild.firstChild;

                                if (firstChildItem) {
                                    const firstChildParagraph =
                                        firstChildItem.firstChild;
                                    const childContent =
                                        firstChildParagraph?.content;
                                    const cursorPos = $head.pos;

                                    // Check if the first child has its own nested list (grandchildren)
                                    const firstChildNestedList =
                                        firstChildItem.lastChild?.type.name ===
                                        'bulletList'
                                            ? firstChildItem.lastChild
                                            : null;

                                    // Find the first child listItem's position
                                    const listItemStart = $head.start(d) - 1;
                                    let nestedListPos = 0;
                                    let childItemPos = 0;
                                    editor.state.doc.nodesBetween(
                                        listItemStart,
                                        listItemStart + listItem.nodeSize,
                                        (node, pos) => {
                                            if (node === lastChild) {
                                                nestedListPos = pos;
                                            }

                                            if (node === firstChildItem) {
                                                childItemPos = pos;
                                            }
                                        },
                                    );

                                    let tr = editor.state.tr;

                                    // Insert child's content at cursor
                                    if (childContent && childContent.size > 0) {
                                        tr = tr.insert(cursorPos, childContent);
                                    }

                                    let offset = childContent?.size ?? 0;

                                    // If the first child had grandchildren, insert them into the parent's nested list
                                    if (firstChildNestedList) {
                                        // Insert grandchildren's items into the parent's nested list, before the remaining siblings
                                        const grandchildrenInsertPos =
                                            nestedListPos + offset + 1; // inside the bulletList, at the start
                                        tr = tr.insert(
                                            grandchildrenInsertPos,
                                            firstChildNestedList.content,
                                        );
                                        offset +=
                                            firstChildNestedList.content.size;
                                    }

                                    // Delete the child listItem (or the whole bulletList if it's the only child)
                                    if (
                                        lastChild.childCount === 1 &&
                                        !firstChildNestedList
                                    ) {
                                        tr = tr.delete(
                                            nestedListPos + offset,
                                            nestedListPos +
                                                offset +
                                                lastChild.nodeSize,
                                        );
                                    } else {
                                        tr = tr.delete(
                                            childItemPos + offset,
                                            childItemPos +
                                                offset +
                                                firstChildItem.nodeSize,
                                        );
                                    }

                                    tr = tr.setSelection(
                                        TextSelection.near(
                                            tr.doc.resolve(cursorPos),
                                        ),
                                    );
                                    editor.view.dispatch(tr);

                                    return true;
                                }
                            }

                            if (indexInParent < parent.childCount - 1) {
                                const endOfItem = $head.end(d) + 1;
                                let tr = editor.state.tr.join(endOfItem);
                                // After joining list items, join the text blocks inside
                                const $joinPos = tr.doc.resolve(endOfItem - 1);

                                if (
                                    $joinPos.nodeBefore?.isTextblock &&
                                    $joinPos.nodeAfter?.isTextblock
                                ) {
                                    tr = tr.join(endOfItem - 1);
                                }

                                editor.view.dispatch(tr);

                                return true;
                            }

                            break;
                        }
                    }
                }

                return false;
            },
            Enter: ({ editor }) => {
                if (isInCodeBlock(editor)) {
                    if (closeCodeBlockFence(editor)) {
                        return true;
                    }

                    return editor.commands.command(({ tr, dispatch }) => {
                        if (dispatch) {
                            tr.insertText('\n');
                        }

                        return true;
                    });
                }

                if (startCodeBlockFromFence(editor)) {
                    return true;
                }

                const splitChildTr = splitParentIntoFirstChildTransaction(
                    editor.state,
                    (blockId) => blockId !== null && isNodeCollapsed(blockId),
                );

                if (splitChildTr) {
                    editor.view.dispatch(splitChildTr);

                    return true;
                }

                const { $head: $enterHead } = editor.state.selection;
                const isEmptyBlock = $enterHead.parent.content.size === 0;

                let isLastBlockInItem = false;

                if (isEmptyBlock) {
                    for (let d = $enterHead.depth; d >= 0; d--) {
                        if ($enterHead.node(d).type.name === 'listItem') {
                            isLastBlockInItem =
                                $enterHead.indexAfter(d) ===
                                $enterHead.node(d).childCount;
                            break;
                        }
                    }
                }

                if (
                    !(isEmptyBlock && isLastBlockInItem) &&
                    editor.commands.splitListItem('listItem')
                ) {
                    editor.view.dispatch(editor.state.tr.scrollIntoView());

                    return true;
                }

                // Empty node or splitListItem failed — manually insert a new list item after current
                const { $head } = editor.state.selection;
                const listItemType = editor.schema.nodes.listItem;
                const paragraphType = editor.schema.nodes.paragraph;

                // Find the end of the current list item
                for (let d = $head.depth; d >= 0; d--) {
                    if ($head.node(d).type === listItemType) {
                        const endPos = $head.end(d) + 1;
                        const newItem = listItemType.create(null, [
                            paragraphType.create(),
                        ]);
                        const tr = editor.state.tr.insert(endPos, newItem);
                        tr.setSelection(
                            TextSelection.near(tr.doc.resolve(endPos + 1)),
                        );
                        tr.scrollIntoView();
                        editor.view.dispatch(tr);

                        return true;
                    }
                }

                return false;
            },
        };
    },
});

// Convert our Node tree to TipTap JSON
function nodesToTiptap(nodes: Node[]): Record<string, unknown> {
    return {
        type: 'doc',
        content: [
            {
                type: 'bulletList',
                content:
                    nodes.length > 0
                        ? nodes.map(nodeToListItem)
                        : [
                              {
                                  type: 'listItem',
                                  attrs: { blockId: uuidv7() },
                                  content: [{ type: 'paragraph' }],
                              },
                          ],
            },
        ],
    };
}

function sanitizeTiptapContent(
    node: Record<string, unknown>,
): Record<string, unknown> {
    if (node.content && Array.isArray(node.content)) {
        node.content = (node.content as Record<string, unknown>[])
            .filter((child) => {
                // Remove text nodes with null/undefined text
                if (child.type === 'text' && !child.text) {
                    return false;
                }

                return true;
            })
            .map(sanitizeTiptapContent);
    }

    return node;
}

function nodeToListItem(node: Node): Record<string, unknown> {
    // Use stored TipTap JSON if available, otherwise fall back to plain text paragraph
    let contentBlocks: Record<string, unknown>[];

    if (node.tiptap_content) {
        if (Array.isArray(node.tiptap_content)) {
            contentBlocks = node.tiptap_content.map(
                (b: Record<string, unknown>) =>
                    sanitizeTiptapContent(JSON.parse(JSON.stringify(b))),
            );
        } else {
            contentBlocks = [
                sanitizeTiptapContent(
                    JSON.parse(JSON.stringify(node.tiptap_content)),
                ),
            ];
        }
    } else {
        contentBlocks = [
            {
                type: 'paragraph',
                content: node.content
                    ? [{ type: 'text', text: node.content }]
                    : undefined,
            },
        ];
    }

    const content: Record<string, unknown>[] = [...contentBlocks];

    if (node.children && node.children.length > 0) {
        content.push({
            type: 'bulletList',
            content: node.children.map(nodeToListItem),
        });
    }

    return {
        type: 'listItem',
        attrs: { blockId: node.id, checked: node.is_checked ?? null },
        content,
    };
}

// Convert TipTap JSON back to our Node tree
function tiptapToNodes(
    doc: Record<string, unknown>,
    parentId: string | null,
): Node[] {
    const bulletList = (doc.content as Record<string, unknown>[])?.[0];

    if (!bulletList || bulletList.type !== 'bulletList') {
        return [];
    }

    return listToNodes(bulletList, parentId);
}

function assignPositions(
    items: Record<string, unknown>[],
    parentId: string | null,
): string[] {
    const blockIds = items.map(
        (item) =>
            ((item.attrs as Record<string, unknown>)?.blockId as string) ?? '',
    );
    const oldOrder = childOrderMap.get(parentId) ?? [];

    const orderChanged =
        blockIds.length !== oldOrder.length ||
        blockIds.some((id, i) => id !== oldOrder[i]);

    if (!orderChanged) {
        return blockIds.map((id) => positionMap.get(id) ?? 'a0');
    }

    const positions = generateNKeysBetween(null, null, blockIds.length);
    blockIds.forEach((id, i) => {
        if (id) {
            positionMap.set(id, positions[i]);
        }
    });
    childOrderMap.set(parentId, blockIds);

    return positions;
}

function listToNodes(
    bulletList: Record<string, unknown>,
    parentId: string | null,
): Node[] {
    const items = (bulletList.content as Record<string, unknown>[]) ?? [];
    const positions = assignPositions(items, parentId);

    return items.map((item, index) =>
        listItemToNode(item, parentId, positions[index]),
    );
}

function listItemToNode(
    item: Record<string, unknown>,
    parentId: string | null,
    position: string,
): Node {
    const attrs = (item.attrs as Record<string, unknown>) ?? {};
    const content = (item.content as Record<string, unknown>[]) ?? [];

    // Extract all content blocks (everything except nested bulletList)
    const contentBlocks = content.filter((c) => c.type !== 'bulletList');
    const textContent = blocksPlainText(contentBlocks);

    const nestedList = content.find((c) => c.type === 'bulletList');
    const blockId = attrs.blockId as string;
    const children = nestedList ? listToNodes(nestedList, blockId) : [];

    // Store tiptap_content: single block as object, multiple as array
    let tiptapContent:
        Record<string, unknown> | Record<string, unknown>[] | null = null;

    if (contentBlocks.length === 1) {
        tiptapContent = sanitizeTiptapContent(
            JSON.parse(JSON.stringify(contentBlocks[0])),
        );
    } else if (contentBlocks.length > 1) {
        tiptapContent = contentBlocks.map((b) =>
            sanitizeTiptapContent(JSON.parse(JSON.stringify(b))),
        );
    }

    return {
        id: blockId,
        parent_id: parentId,
        position,
        content: textContent,
        tiptap_content: tiptapContent,
        is_checked: typeof attrs.checked === 'boolean' ? attrs.checked : null,
        modified_at: '',
        created_at: '',
        updated_at: '',
        children,
    };
}

let userHasInteracted = false;
let lastArrowDirection = 0; // -1 for up, 1 for down, 0 for none
const progressiveNodeLimit = props.progressiveInitialNodeCount ?? 0;
const initialCollapsedNodeIds = new Set(collapsedNodeIds.value);
const initialEditorNodes =
    progressiveNodeLimit > 0
        ? props.initialFocusBlockId
            ? takeNodeWindow(
                  props.nodes,
                  props.initialFocusBlockId,
                  progressiveNodeLimit,
                  initialCollapsedNodeIds,
              )
            : takeNodePrefix(
                  props.nodes,
                  progressiveNodeLimit,
                  initialCollapsedNodeIds,
              )
        : props.nodes;
const progressiveHydrationRequired =
    progressiveNodeLimit > 0 &&
    countNodes(initialEditorNodes) < countNodes(props.nodes);
let progressiveHydrationComplete = !progressiveHydrationRequired;
let progressiveHydrationFrame: number | null = null;
let progressiveHydrationPaintFrame: number | null = null;
let hydratingProgressiveContent = false;
let pendingProgressiveFocusBlockId: string | null =
    props.initialFocusBlockId ?? null;

// Media menu popover
const mediaMenu = ref<{
    visible: boolean;
    top: number;
    right: number;
    mediaId: string;
    src: string;
    originalName: string;
    selectedIndex: number;
}>({
    visible: false,
    top: 0,
    right: 0,
    mediaId: '',
    src: '',
    originalName: '',
    selectedIndex: 0,
});
const mediaMenuRef = ref<HTMLElement>();

function showMediaMenu(btn: HTMLElement, mediaId: string) {
    const rect = btn.getBoundingClientRect();
    const editorEl = document
        .querySelector('.ProseMirror')
        ?.closest('.relative')
        ?.getBoundingClientRect();

    if (!editorEl) {
        return;
    }

    const fileNode = btn.closest('.file-node') as HTMLElement;
    const src =
        fileNode?.querySelector('img')?.src ||
        fileNode?.querySelector('video')?.src ||
        '';
    const originalName = fileNode?.getAttribute('data-original-name') || 'file';
    mediaMenu.value = {
        visible: true,
        top: rect.bottom - editorEl.top + 4,
        right: Math.max(0, editorEl.right - rect.right),
        mediaId,
        src,
        originalName,
        selectedIndex: 0,
    };
    nextTick(() => mediaMenuRef.value?.focus());
}

function hideMediaMenu() {
    // Removing the menu blurs it, which calls this again
    if (!mediaMenu.value.visible) {
        return;
    }

    mediaMenu.value.visible = false;
    // Synchronously, with the editor's own selection (the file the menu was
    // opened on): the focus command waits a frame, and keys pressed in that
    // gap were lost or landed at the top of the page
    editor.value?.view.focus();
}

const canShareMedia = computed(
    () =>
        typeof window !== 'undefined' &&
        typeof window.Native?.shareMedia === 'function',
);

function mediaShare() {
    const { mediaId, originalName } = mediaMenu.value;
    hideMediaMenu();

    void window.Native?.shareMedia?.(mediaId, originalName).catch(() => {
        toast.error('Could not share this file.');
    });
}

function mediaDownload() {
    const { src, originalName } = mediaMenu.value;
    const a = document.createElement('a');
    a.href = src;
    a.download = originalName;
    a.click();
    hideMediaMenu();
}

function mediaOpen() {
    const { mediaId, originalName } = mediaMenu.value;
    hideMediaMenu();

    if (window.Native?.openMedia) {
        void window.Native.openMedia(mediaId, originalName).catch(() => {
            toast.error('Could not open this file.');
        });

        return;
    }

    fetch(`/api/media/${mediaId}/open`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
    });
}

function mediaOpenFolder() {
    fetch(`/api/media/${mediaMenu.value.mediaId}/open-folder`, {
        method: 'POST',
        headers: { Accept: 'application/json' },
    });
    hideMediaMenu();
}

function mediaDelete() {
    if (!editor.value) {
        return;
    }

    // Find and delete the fileNode from the editor
    const { state } = editor.value;
    let nodePos: number | null = null;
    state.doc.descendants((node, pos) => {
        if (
            node.type.name === 'fileNode' &&
            node.attrs.mediaId === mediaMenu.value.mediaId
        ) {
            nodePos = pos;

            return false;
        }
    });

    if (nodePos !== null) {
        editor.value
            .chain()
            .focus()
            .deleteRange({ from: nodePos, to: nodePos + 1 })
            .run();
    }

    hideMediaMenu();
}

const mediaMenuActions = computed(() =>
    canShareMedia.value
        ? [mediaOpen, mediaShare, mediaDelete]
        : [mediaDownload, mediaOpen, mediaOpenFolder, mediaDelete],
);

function handleMediaMenuKeydown(e: KeyboardEvent) {
    const actions = mediaMenuActions.value;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        mediaMenu.value.selectedIndex = Math.min(
            mediaMenu.value.selectedIndex + 1,
            actions.length - 1,
        );
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        mediaMenu.value.selectedIndex = Math.max(
            mediaMenu.value.selectedIndex - 1,
            0,
        );
    } else if (e.key === 'Enter') {
        e.preventDefault();
        actions[mediaMenu.value.selectedIndex]?.();
    } else if (e.key === 'Escape') {
        hideMediaMenu();
    }
}

// Link popover state (shared for wikilinks and web links)
const linkPopover = ref<{
    visible: boolean;
    top: number;
    left: number;
    type: 'mention' | 'webLink';
    pageId: string;
    label: string;
    href: string;
    pos: number;
    selectedIndex: number;
}>({
    visible: false,
    top: 0,
    left: 0,
    type: 'mention',
    pageId: '',
    label: '',
    href: '',
    pos: 0,
    selectedIndex: 0,
});
const popoverRef = ref<HTMLElement>();
let linkPopoverBookmark: EditorSelectionBookmark | null = null;

function showLinkPopover(view: EditorView) {
    const sel = view.state.selection;

    if (!(sel instanceof NodeSelection)) {
        return;
    }

    const node = sel.node;
    const coords = view.coordsAtPos(sel.from);
    const editorEl = document
        .querySelector('.ProseMirror')
        ?.getBoundingClientRect();

    if (!editorEl) {
        return;
    }

    linkPopoverBookmark = selectionBookmarkFromState(view.state);

    if (linkPopoverBookmark) {
        emit('selectionChange', linkPopoverBookmark);
    }

    linkPopover.value = {
        visible: true,
        top: coords.bottom - editorEl.top + 4,
        left: Math.max(
            0,
            Math.min(coords.left - editorEl.left, editorEl.width - 180),
        ),
        type: node.type.name as 'mention' | 'webLink',
        pageId: node.attrs.id ?? '',
        label: node.attrs.label ?? '',
        href: node.attrs.href ?? '',
        pos: sel.from,
        selectedIndex: 0,
    };
    nextTick(() => {
        popoverRef.value?.focus();
    });
}

function hideLinkPopover() {
    if (Date.now() < ignorePopoverBlurUntil) {
        popoverRef.value?.focus();

        return;
    }

    linkPopover.value.visible = false;
    linkPopoverBookmark = null;
}

function followLink() {
    const { type, pageId, href } = linkPopover.value;
    const bookmark = linkPopoverBookmark;
    const activeEditor = editor.value;
    const followsPage = type === 'mention' && pageId;

    if (bookmark) {
        emit('selectionChange', bookmark);

        if (followsPage) {
            emit('navigationDeparture', bookmark);
        }
    } else if (activeEditor) {
        const selection = selectionBookmark(activeEditor, false);

        if (selection) {
            emit('selectionChange', selection);

            if (followsPage) {
                emit('navigationDeparture', selection);
            }
        }
    }

    hideLinkPopover();

    if (type === 'mention' && pageId) {
        router.visit(`/pages/${pageId}`);
    } else if (type === 'webLink' && href) {
        openExternal(href);
    }
}

function handlePopoverKeydown(e: KeyboardEvent) {
    const actions =
        linkPopover.value.type === 'mention'
            ? [followLink, updateLink]
            : [followLink, updateWebLink];

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        linkPopover.value.selectedIndex = Math.min(
            linkPopover.value.selectedIndex + 1,
            actions.length - 1,
        );
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        linkPopover.value.selectedIndex = Math.max(
            linkPopover.value.selectedIndex - 1,
            0,
        );
    } else if (e.key === 'Enter') {
        e.preventDefault();
        actions[linkPopover.value.selectedIndex]();
    } else if (eventMatchesCommand(e, 'follow-link')) {
        e.preventDefault();
        followLink();
    } else if (e.key === 'Escape') {
        hideLinkPopover();
        editor.value?.commands.focus();
    }
}

// Update link modal state
const updateLinkModal = ref({
    visible: false,
    pageQuery: '',
    label: '',
    selectedPageId: '',
    selectedPageTitle: '',
    pos: 0,
    searchResults: [] as SearchResult[],
    searchSelectedIndex: 0,
});

function updateLink() {
    const pageId = linkPopover.value.pageId;
    const label = linkPopover.value.label;
    const pos = linkPopover.value.pos;
    hideLinkPopover();

    updateLinkModal.value = {
        visible: true,
        pageQuery: '',
        label: label,
        selectedPageId: pageId,
        selectedPageTitle: label,
        pos: pos,
        searchResults: [],
        searchSelectedIndex: 0,
    };

    // Load initial page title
    fetch(`/api/pages/${pageId}`, { headers: { Accept: 'application/json' } })
        .then((res) => res.json())
        .then((page: Page) => {
            updateLinkModal.value.pageQuery = page.title || '';
            updateLinkModal.value.selectedPageTitle = page.title || '';
        });
}

function searchPagesForUpdate(query: string) {
    updateLinkModal.value.pageQuery = query;
    updateLinkModal.value.selectedPageId = '';
    updateLinkModal.value.searchSelectedIndex = 0;

    if (query.length === 0) {
        updateLinkModal.value.searchResults = [];

        return;
    }

    fetch(`/api/search?q=${encodeURIComponent(query)}`, {
        headers: { Accept: 'application/json' },
    })
        .then((res) => res.json())
        .then((data: SearchResult[]) => {
            updateLinkModal.value.searchResults = data
                .filter((result) => result.kind === 'page')
                .slice(0, 10);
        });
}

function handlePageInputKeydown(e: KeyboardEvent) {
    const results = updateLinkModal.value.searchResults;

    if (e.key === 'ArrowDown' && results.length > 0) {
        e.preventDefault();
        updateLinkModal.value.searchSelectedIndex = Math.min(
            updateLinkModal.value.searchSelectedIndex + 1,
            results.length - 1,
        );
    } else if (e.key === 'ArrowUp' && results.length > 0) {
        e.preventDefault();
        updateLinkModal.value.searchSelectedIndex = Math.max(
            updateLinkModal.value.searchSelectedIndex - 1,
            0,
        );
    } else if (e.key === 'Enter') {
        e.preventDefault();

        if (results.length > 0) {
            selectPageForUpdate(
                results[updateLinkModal.value.searchSelectedIndex],
            );
        } else if (updateLinkModal.value.selectedPageId) {
            saveUpdatedLink();
        }
    }
}

function handleLabelInputKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
        e.preventDefault();

        if (updateLinkModal.value.selectedPageId) {
            saveUpdatedLink();
        }
    }
}

function selectPageForUpdate(page: SearchResult) {
    updateLinkModal.value.selectedPageId = page.id;
    updateLinkModal.value.selectedPageTitle = page.text;
    updateLinkModal.value.pageQuery = page.text;
    updateLinkModal.value.searchResults = [];
}

function saveUpdatedLink() {
    const { selectedPageId, label, pos } = updateLinkModal.value;

    if (!selectedPageId) {
        return;
    }

    const editorInstance = editor.value;

    if (!editorInstance) {
        return;
    }

    const node = editorInstance.state.doc.nodeAt(pos);

    if (!node) {
        return;
    }

    editorInstance
        .chain()
        .focus()
        .deleteRange({ from: pos, to: pos + node.nodeSize })
        .insertContent({
            type: 'mention',
            attrs: {
                id: selectedPageId,
                label: label || updateLinkModal.value.selectedPageTitle,
            },
        })
        .run();

    updateLinkModal.value.visible = false;
}

// Web link update modal
const updateWebLinkModal = ref({
    visible: false,
    href: '',
    label: '',
    pos: 0,
});

function updateWebLink() {
    const href = linkPopover.value.href;
    const label = linkPopover.value.label;
    const pos = linkPopover.value.pos;
    hideLinkPopover();
    updateWebLinkModal.value = { visible: true, href, label, pos };
}

const isValidUrl = computed(() => {
    try {
        const url = new URL(updateWebLinkModal.value.href);

        return url.protocol === 'http:' || url.protocol === 'https:';
    } catch {
        return false;
    }
});

function saveUpdatedWebLink() {
    if (!isValidUrl.value) {
        return;
    }

    const { href, label, pos } = updateWebLinkModal.value;

    if (!href) {
        return;
    }

    const editorInstance = editor.value;

    if (!editorInstance) {
        return;
    }

    const node = editorInstance.state.doc.nodeAt(pos);

    if (!node) {
        return;
    }

    editorInstance
        .chain()
        .focus()
        .deleteRange({ from: pos, to: pos + node.nodeSize })
        .insertContent({
            type: 'webLink',
            attrs: { href, label: label || null },
        })
        .run();
    updateWebLinkModal.value.visible = false;
}

function handleWebLinkKeydown(e: KeyboardEvent) {
    if (e.key === 'Enter') {
        e.preventDefault();
        saveUpdatedWebLink();
    }
}

function isAtomOnlyTextblock(node: PmNode): boolean {
    if (!node.isTextblock || node.childCount === 0) {
        return false;
    }

    for (let index = 0; index < node.childCount; index++) {
        const child = node.child(index);

        if (!child.isInline || !child.isAtom) {
            return false;
        }
    }

    return true;
}

function adjacentTextblock(
    doc: PmNode,
    currentPos: number,
    direction: -1 | 1,
): { node: PmNode; pos: number } | null {
    let adjacent: { node: PmNode; pos: number } | null = null;

    doc.descendants((node, pos) => {
        if (!node.isTextblock) {
            return true;
        }

        if (direction === -1 && pos < currentPos) {
            adjacent = { node, pos };
        } else if (direction === 1 && pos > currentPos && adjacent === null) {
            adjacent = { node, pos };
        }

        return false;
    });

    return adjacent;
}

function caretIsOnBoundaryLine(
    view: EditorView,
    cursorPos: number,
    boundaryPos: number,
): boolean {
    const cursor = view.coordsAtPos(cursorPos);
    const boundary = view.coordsAtPos(boundaryPos);

    return Math.abs(cursor.top - boundary.top) <= 2;
}

function moveWithinCurrentVisualLine(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        document.querySelector('.tippy-box') ||
        !(view.state.selection instanceof TextSelection) ||
        !view.state.selection.empty ||
        !view.state.selection.$head.parent.isTextblock ||
        // Only inline objects (e.g. one long link): no text lines to move
        // within; moveAcrossAtomOnlyTextblock takes the caret to the next block
        isAtomOnlyTextblock(view.state.selection.$head.parent)
    ) {
        return false;
    }

    const direction = event.key === 'ArrowUp' ? 'up' : 'down';

    if (view.endOfTextblock(direction)) {
        return false;
    }

    const selection = view.dom.ownerDocument.getSelection();

    if (!selection || typeof selection.modify !== 'function') {
        return false;
    }

    const textblock = view.domAtPos(view.state.selection.$head.start()).node;
    const before =
        selection.rangeCount > 0 ? selection.getRangeAt(0).cloneRange() : null;

    selection.modify(
        'move',
        direction === 'up' ? 'backward' : 'forward',
        'line',
    );

    // The browser can throw the caret far outside the block (around
    // non-editable inline nodes); undo that and let the block-to-block
    // handlers take over
    if (!selection.anchorNode || !textblock.contains(selection.anchorNode)) {
        selection.removeAllRanges();

        if (before) {
            selection.addRange(before);
        }

        return false;
    }

    event.preventDefault();

    return true;
}

/**
 * Arrowing toward a block that holds only a file stops beside the file with a
 * gap cursor (the next arrow selects the file). The block has no text for the
 * caret to land in, so without this the browser skips over it.
 */
function moveBesideAdjacentFile(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        document.querySelector('.tippy-box')
    ) {
        return false;
    }

    const direction = event.key === 'ArrowUp' ? -1 : 1;
    const current = view.state.selection;

    if (
        !(current instanceof TextSelection) ||
        !current.empty ||
        !current.$head.parent.isTextblock ||
        !view.endOfTextblock(direction === -1 ? 'up' : 'down')
    ) {
        return false;
    }

    const boundary =
        direction === -1
            ? current.$head.before(current.$head.depth)
            : current.$head.after(current.$head.depth);
    const adjacent = Selection.findFrom(
        view.state.doc.resolve(boundary),
        direction,
    );

    if (
        !(adjacent instanceof NodeSelection) ||
        adjacent.node.type.name !== 'fileNode'
    ) {
        return false;
    }

    // The near side of the file: after it coming from below, before it
    // coming from above
    const gap = view.state.doc.resolve(
        direction === -1 ? adjacent.to : adjacent.from,
    );

    event.preventDefault();
    view.dispatch(
        view.state.tr.setSelection(new GapCursor(gap)).scrollIntoView(),
    );

    return true;
}

function moveOntoOrPastHorizontalRule(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        document.querySelector('.tippy-box')
    ) {
        return false;
    }

    const direction = event.key === 'ArrowUp' ? -1 : 1;
    const current = view.state.selection;
    let target: Selection | null = null;

    if (
        current instanceof NodeSelection &&
        current.node.type.name === 'horizontalRule'
    ) {
        target = Selection.findFrom(
            view.state.doc.resolve(
                direction === -1 ? current.from : current.to,
            ),
            direction,
        );
    } else if (
        current instanceof TextSelection &&
        current.empty &&
        current.$head.parent.isTextblock &&
        view.endOfTextblock(direction === -1 ? 'up' : 'down')
    ) {
        const boundary =
            direction === -1
                ? current.$head.before(current.$head.depth)
                : current.$head.after(current.$head.depth);
        const adjacent = Selection.findFrom(
            view.state.doc.resolve(boundary),
            direction,
        );

        if (
            adjacent instanceof NodeSelection &&
            adjacent.node.type.name === 'horizontalRule'
        ) {
            target = adjacent;
        }
    }

    if (!target || target.eq(current)) {
        return false;
    }

    event.preventDefault();
    view.dispatch(view.state.tr.setSelection(target).scrollIntoView());

    return true;
}

function moveAcrossAtomOnlyTextblock(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        document.querySelector('.tippy-box') ||
        !(view.state.selection instanceof TextSelection) ||
        !view.state.selection.empty
    ) {
        return false;
    }

    const { $head } = view.state.selection;

    if (!$head.parent.isTextblock) {
        return false;
    }

    const direction = event.key === 'ArrowUp' ? -1 : 1;
    const currentPos = $head.before($head.depth);
    const adjacent = adjacentTextblock(view.state.doc, currentPos, direction);

    if (
        adjacent === null ||
        (!isAtomOnlyTextblock($head.parent) &&
            !isAtomOnlyTextblock(adjacent.node))
    ) {
        return false;
    }

    const boundaryPos =
        direction === -1 ? $head.start($head.depth) : $head.end($head.depth);

    if (
        !isAtomOnlyTextblock($head.parent) &&
        !caretIsOnBoundaryLine(view, $head.pos, boundaryPos)
    ) {
        return false;
    }

    const targetPos =
        adjacent.pos + 1 + (direction === -1 ? adjacent.node.content.size : 0);
    const transaction = view.state.tr
        .setSelection(TextSelection.create(view.state.doc, targetPos))
        .scrollIntoView();

    event.preventDefault();
    view.dispatch(transaction);

    return true;
}

function navigateAcrossDailyNoteBoundary(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        !props.navigateAcrossDailyNotes ||
        (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        document.querySelector('.tippy-box') ||
        !(view.state.selection instanceof TextSelection) ||
        !view.state.selection.empty
    ) {
        return false;
    }

    const boundarySelection =
        event.key === 'ArrowUp'
            ? Selection.atStart(view.state.doc)
            : Selection.atEnd(view.state.doc);

    if (view.state.selection.head !== boundarySelection.head) {
        return false;
    }

    event.preventDefault();

    if (event.key === 'ArrowDown') {
        emit('dailyNoteBoundary', -1, 'start');
    } else {
        emit('dailyNoteBoundary', 1, 'end');
    }

    return true;
}

function toggleCheckboxElement(
    view: EditorView,
    checkbox: HTMLElement,
): boolean {
    if (!view.dom.contains(checkbox)) {
        return false;
    }

    const blockId = checkbox.dataset.blockId;
    const found = blockId ? findListItem(blockId, viewEditor(view)) : null;

    if (
        !found ||
        found.node.type.name !== 'listItem' ||
        typeof found.node.attrs.checked !== 'boolean'
    ) {
        return false;
    }

    userHasInteracted = true;

    if (keyboardShortcutsAvailable) {
        view.focus();
    }

    view.dispatch(
        view.state.tr.setNodeMarkup(found.pos, undefined, {
            ...found.node.attrs,
            checked: !found.node.attrs.checked,
        }),
    );

    return true;
}

function handleCheckboxMouseDown(view: EditorView, event: MouseEvent): boolean {
    if (event.button !== 0 || !(event.target instanceof Element)) {
        return false;
    }

    const checkbox = event.target.closest<HTMLElement>(
        '.node-checkbox[data-node-checkbox="true"]',
    );

    if (!checkbox || !view.dom.contains(checkbox)) {
        return false;
    }

    event.preventDefault();
    event.stopPropagation();

    return toggleCheckboxElement(view, checkbox);
}

function setListItemCollapsed(
    view: EditorView,
    itemNode: PmNode,
    itemPos: number,
    collapsed: boolean,
): boolean {
    const blockId = itemNode.attrs.blockId as string | null;
    const nestedList =
        itemNode.lastChild?.type.name === 'bulletList'
            ? itemNode.lastChild
            : null;

    if (!blockId || !nestedList || nestedList.childCount === 0) {
        return false;
    }

    const currentlyCollapsed = isNodeCollapsed(blockId);

    if (collapsed && !currentlyCollapsed) {
        let nestedListOffset = 0;

        for (let index = 0; index < itemNode.childCount - 1; index++) {
            nestedListOffset += itemNode.child(index).nodeSize;
        }

        const nestedListStart = itemPos + 1 + nestedListOffset;

        if (view.state.selection.from >= nestedListStart) {
            view.dispatch(
                view.state.tr.setSelection(
                    TextSelection.near(
                        view.state.doc.resolve(nestedListStart),
                        -1,
                    ),
                ),
            );
        }
    }

    if (collapsed === currentlyCollapsed) {
        return true;
    }

    const persistence = collapsed
        ? collapseNode(blockId)
        : expandNodes([blockId]);
    refreshCollapseDecorations(viewEditor(view));

    void persistence.catch(() => {
        refreshCollapseDecorations(viewEditor(view));
        toast.error(
            collapsed
                ? 'Could not collapse the node.'
                : 'Could not expand the node.',
        );
    });

    return true;
}

function viewEditor(view: EditorView): TiptapEditor {
    const current = editor.value;

    if (!current || current.view !== view) {
        throw new Error('The page editor is not available.');
    }

    return current;
}

function collapseMarkerAtPointer(
    view: EditorView,
    event: MouseEvent,
): HTMLLIElement | null {
    if (!(event.target instanceof Element)) {
        return null;
    }

    const marker = event.target.closest<HTMLElement>(
        '.node-collapse-marker[data-collapsible="true"]',
    );
    const listItem = marker?.closest<HTMLLIElement>('.page-editor-list li');

    if (!marker || !listItem || !view.dom.contains(marker)) {
        return null;
    }

    return listItem;
}

function toggleCollapseListItem(
    view: EditorView,
    listItem: HTMLLIElement,
): boolean {
    const itemPos = view.posAtDOM(listItem, 0) - 1;
    const itemNode = view.state.doc.nodeAt(itemPos);

    if (itemNode?.type.name !== 'listItem') {
        return false;
    }

    if (keyboardShortcutsAvailable) {
        view.focus();
    }

    return setListItemCollapsed(
        view,
        itemNode,
        itemPos,
        !isNodeCollapsed(itemNode.attrs.blockId as string),
    );
}

function handleCollapseMouseDown(view: EditorView, event: MouseEvent): boolean {
    if (event.button !== 0) {
        return false;
    }

    const listItem = collapseMarkerAtPointer(view, event);

    if (!listItem) {
        return false;
    }

    event.preventDefault();
    event.stopPropagation();

    return toggleCollapseListItem(view, listItem);
}

type PendingControlTap =
    | {
          kind: 'checkbox';
          element: HTMLElement;
          startX: number;
          startY: number;
      }
    | {
          kind: 'collapse';
          listItem: HTMLLIElement;
          startX: number;
          startY: number;
      };

let pendingControlTap: PendingControlTap | null = null;
const CONTROL_TAP_SLOP_PX = 10;

function handleControlTouchStart(view: EditorView, event: TouchEvent): boolean {
    if (event.touches.length !== 1 || !(event.target instanceof Element)) {
        pendingControlTap = null;

        return false;
    }

    const touch = event.touches[0];
    const checkbox = event.target.closest<HTMLElement>(
        '.node-checkbox[data-node-checkbox="true"]',
    );

    if (checkbox && view.dom.contains(checkbox)) {
        pendingControlTap = {
            kind: 'checkbox',
            element: checkbox,
            startX: touch.clientX,
            startY: touch.clientY,
        };

        return false;
    }

    const marker = event.target.closest<HTMLElement>(
        '.node-collapse-marker[data-collapsible="true"]',
    );
    const listItem = marker?.closest<HTMLLIElement>('.page-editor-list li');

    if (marker && listItem && view.dom.contains(marker)) {
        pendingControlTap = {
            kind: 'collapse',
            listItem,
            startX: touch.clientX,
            startY: touch.clientY,
        };

        return false;
    }

    pendingControlTap = null;

    return false;
}

function handleControlTouchMove(_view: EditorView, event: TouchEvent): boolean {
    if (!pendingControlTap || event.touches.length !== 1) {
        return false;
    }

    const touch = event.touches[0];

    if (
        Math.hypot(
            touch.clientX - pendingControlTap.startX,
            touch.clientY - pendingControlTap.startY,
        ) > CONTROL_TAP_SLOP_PX
    ) {
        pendingControlTap = null;
    }

    return false;
}

function handleControlTouchEnd(view: EditorView, event: TouchEvent): boolean {
    const tap = pendingControlTap;
    pendingControlTap = null;

    if (!tap || event.changedTouches.length !== 1) {
        return false;
    }

    const touch = event.changedTouches[0];

    if (
        Math.hypot(touch.clientX - tap.startX, touch.clientY - tap.startY) >
        CONTROL_TAP_SLOP_PX
    ) {
        return false;
    }

    // Prevent the browser from focusing contenteditable / opening the soft
    // keyboard or firing a follow-up synthetic mousedown.
    event.preventDefault();
    event.stopPropagation();

    if (tap.kind === 'checkbox') {
        return toggleCheckboxElement(view, tap.element);
    }

    return toggleCollapseListItem(view, tap.listItem);
}

function handleControlTouchCancel(): boolean {
    pendingControlTap = null;

    return false;
}

function handleEditorMouseDown(view: EditorView, event: MouseEvent): boolean {
    const target = event.target as HTMLElement | null;

    if (target?.closest('video')) {
        // Let the browser's native <video controls> handle play/pause/scrub taps
        // instead of ProseMirror capturing mousedown for atom NodeSelection.
        return true;
    }

    if (!keyboardShortcutsAvailable && target?.closest('.file-node')) {
        // Prevent tapping an image, file, or its 3-dot button on touchscreens
        // from focusing the editor and popping up the soft keyboard.
        event.preventDefault();

        return true;
    }

    return (
        handleCheckboxMouseDown(view, event) ||
        handleCollapseMouseDown(view, event)
    );
}

function setCurrentNodeCollapsed(
    view: EditorView,
    collapsed: boolean,
): boolean {
    const $position = view.state.selection.$head;

    for (let depth = $position.depth; depth > 0; depth--) {
        const node = $position.node(depth);

        if (node.type.name === 'listItem') {
            return setListItemCollapsed(
                view,
                node,
                $position.before(depth),
                collapsed,
            );
        }
    }

    return false;
}

function moveCurrentNode(direction: -1 | 1): boolean {
    const current = editor.value;

    if (!current || rawNodeEditorKey.getState(current.state)) {
        return false;
    }

    if (!progressiveHydrationComplete) {
        completeProgressiveHydration(current);
    }

    const transaction = moveNodeTransaction(current.state, direction);

    if (transaction) {
        userHasInteracted = true;
        current.view.dispatch(transaction);
        // The next typed character should not join this move's undo entry.
        current.view.dispatch(closeHistory(current.state.tr));
        current.view.focus();
    }

    // Consume the shortcut at a sibling boundary as well.
    return true;
}

function handleNodeCommand(event: Event): void {
    if (hasOpenModal()) {
        return;
    }

    const command = (event as CustomEvent<NodeCommand>).detail;
    const current = editor.value;

    if (command === 'move-node-up' || command === 'move-node-down') {
        moveCurrentNode(command === 'move-node-up' ? -1 : 1);

        return;
    }

    if (!current || isInCodeBlock(current)) {
        return;
    }

    // As Tab, Shift+Tab, Ctrl+Enter and undo/redo do from the keyboard
    switch (command) {
        case 'indent':
            current.chain().focus().sinkListItem('listItem').run();
            break;
        case 'outdent':
            current.chain().focus().liftListItem('listItem').run();
            break;
        case 'toggle-checkbox':
            cycleChecklistState(current.view);
            current.commands.focus();
            break;
        case 'insert-wikilink':
            current.chain().focus().insertContent('[[').run();
            break;
        case 'insert-slash': {
            const { $from } = current.state.selection;
            const prevChar =
                $from.parentOffset > 0
                    ? $from.parent.textBetween(
                          $from.parentOffset - 1,
                          $from.parentOffset,
                      )
                    : '';
            const prefix = prevChar && !/\s/.test(prevChar) ? ' ' : '';
            current.chain().focus().insertContent(`${prefix}/`).run();
            break;
        }
        case 'undo':
            current.chain().focus().undo().run();
            break;
        case 'redo':
            current.chain().focus().redo().run();
            break;
    }
}

function pmListItemIds(node: PmNode, onlyWithChildren: boolean): string[] {
    const nodeIds: string[] = [];
    const collect = (candidate: PmNode): void => {
        const nestedList = candidate.lastChild;

        if (
            candidate.type.name === 'listItem' &&
            typeof candidate.attrs.blockId === 'string' &&
            (!onlyWithChildren ||
                (nestedList?.type.name === 'bulletList' &&
                    nestedList.childCount > 0))
        ) {
            nodeIds.push(candidate.attrs.blockId);
        }
    };

    collect(node);
    node.descendants((descendant) => collect(descendant));

    return nodeIds;
}

function subtreeListItemIds(
    blockId: string,
    itemNode: PmNode,
    onlyWithChildren: boolean,
): string[] {
    const nodeIds = new Set(pmListItemIds(itemNode, onlyWithChildren));
    const treeNode = treeNodeById(props.nodes, blockId);

    if (treeNode) {
        for (const nodeId of treeListItemIds([treeNode], onlyWithChildren)) {
            nodeIds.add(nodeId);
        }
    }

    return [...nodeIds];
}

function setCurrentNodeSubtreeCollapsed(
    view: EditorView,
    collapsed: boolean,
): boolean {
    const $position = view.state.selection.$head;

    for (let depth = $position.depth; depth > 0; depth--) {
        const node = $position.node(depth);
        const blockId = node.attrs.blockId as string | null;

        if (node.type.name !== 'listItem' || !blockId) {
            continue;
        }

        const nodeIds = subtreeListItemIds(blockId, node, collapsed).filter(
            (nodeId) =>
                collapsed ? !isNodeCollapsed(nodeId) : isNodeCollapsed(nodeId),
        );

        if (nodeIds.length === 0) {
            return true;
        }

        const persistence = collapsed
            ? collapseNodes(nodeIds)
            : expandNodes(nodeIds);
        refreshCollapseDecorations(viewEditor(view));

        void persistence.catch(() => {
            refreshCollapseDecorations(viewEditor(view));
            toast.error(
                collapsed
                    ? 'Could not collapse the node subtree.'
                    : 'Could not expand the node subtree.',
            );
        });

        return true;
    }

    return false;
}

function treeListItemIds(nodes: Node[], onlyWithChildren: boolean): string[] {
    const nodeIds: string[] = [];

    for (const node of nodes) {
        if (!onlyWithChildren || (node.children?.length ?? 0) > 0) {
            nodeIds.push(node.id);
        }

        nodeIds.push(...treeListItemIds(node.children ?? [], onlyWithChildren));
    }

    return nodeIds;
}

function pageListItemIds(onlyWithChildren: boolean): string[] {
    const nodeIds = new Set(treeListItemIds(props.nodes, onlyWithChildren));
    const current = editor.value;

    current?.state.doc.descendants((node) => {
        const nestedList = node.lastChild;

        if (
            node.type.name === 'listItem' &&
            typeof node.attrs.blockId === 'string' &&
            (!onlyWithChildren ||
                (nestedList?.type.name === 'bulletList' &&
                    nestedList.childCount > 0))
        ) {
            nodeIds.add(node.attrs.blockId);
        }
    });

    return [...nodeIds];
}

function setPageNodesCollapsed(collapsed: boolean): boolean {
    const current = editor.value;

    if (!current) {
        return false;
    }

    const nodeIds = pageListItemIds(collapsed).filter((nodeId) =>
        collapsed ? !isNodeCollapsed(nodeId) : isNodeCollapsed(nodeId),
    );

    if (nodeIds.length === 0) {
        return true;
    }

    if (collapsed) {
        current.view.dispatch(
            current.state.tr.setSelection(Selection.atStart(current.state.doc)),
        );
    }

    const persistence = collapsed
        ? collapseNodes(nodeIds)
        : expandNodes(nodeIds);
    refreshCollapseDecorations(current);

    void persistence.catch(() => {
        refreshCollapseDecorations(current);
        toast.error(
            collapsed
                ? 'Could not collapse all nodes.'
                : 'Could not expand all nodes.',
        );
    });

    return true;
}

function expandAllPageNodes(): boolean {
    return setPageNodesCollapsed(false);
}

interface VisibleListItem {
    node: PmNode;
    pos: number;
}

function visibleListItems(doc: PmNode): VisibleListItem[] {
    const items: VisibleListItem[] = [];

    doc.descendants((node, pos) => {
        if (node.type.name !== 'listItem') {
            return;
        }

        items.push({ node, pos });

        if (isNodeCollapsed(node.attrs.blockId as string)) {
            return false;
        }
    });

    return items;
}

function directContentSize(item: PmNode): number {
    let size = 0;

    for (let index = 0; index < item.childCount; index++) {
        const child = item.child(index);

        if (child.type.name === 'bulletList') {
            break;
        }

        size += child.nodeSize;
    }

    return size;
}

function boundarySelectionHead(
    view: EditorView,
    item: VisibleListItem,
    boundary: 'start' | 'end',
): number {
    const position =
        boundary === 'start'
            ? item.pos + 1
            : item.pos + 1 + directContentSize(item.node);

    return TextSelection.near(
        view.state.doc.resolve(position),
        boundary === 'start' ? 1 : -1,
    ).head;
}

function moveAcrossCollapsedBoundary(
    view: EditorView,
    event: KeyboardEvent,
): boolean {
    if (
        (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') ||
        event.shiftKey ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        !view.state.selection.empty ||
        document.querySelector('.tippy-box')
    ) {
        return false;
    }

    const blockId = selectionBookmarkFromState(view.state)?.blockId;

    if (!blockId) {
        return false;
    }

    const items = visibleListItems(view.state.doc);
    const index = items.findIndex(
        (item) => item.node.attrs.blockId === blockId,
    );

    if (index < 0) {
        return false;
    }

    const current = items[index];
    let target: VisibleListItem | undefined;
    let targetBoundary: 'start' | 'end';

    if (
        event.key === 'ArrowDown' &&
        isNodeCollapsed(blockId) &&
        caretIsOnBoundaryLine(
            view,
            view.state.selection.head,
            boundarySelectionHead(view, current, 'end'),
        )
    ) {
        target = items[index + 1];
        targetBoundary = 'start';
    } else if (
        event.key === 'ArrowUp' &&
        index > 0 &&
        isNodeCollapsed(items[index - 1].node.attrs.blockId as string) &&
        caretIsOnBoundaryLine(
            view,
            view.state.selection.head,
            boundarySelectionHead(view, current, 'start'),
        )
    ) {
        target = items[index - 1];
        targetBoundary = 'end';
    } else {
        return false;
    }

    if (!target) {
        return false;
    }

    event.preventDefault();
    view.dispatch(
        view.state.tr
            .setSelection(
                TextSelection.near(
                    view.state.doc.resolve(
                        targetBoundary === 'start'
                            ? target.pos + 1
                            : target.pos + 1 + directContentSize(target.node),
                    ),
                    targetBoundary === 'start' ? 1 : -1,
                ),
            )
            .scrollIntoView(),
    );

    return true;
}

function cycleChecklistState(view: EditorView): boolean {
    const { from, to } = view.state.selection;
    const listItems: { node: PmNode; pos: number }[] = [];

    if (from === to) {
        const $pos = view.state.doc.resolve(from);

        for (let depth = $pos.depth; depth >= 0; depth--) {
            if ($pos.node(depth).type.name === 'listItem') {
                listItems.push({
                    node: $pos.node(depth),
                    pos: $pos.before(depth),
                });
                break;
            }
        }
    } else {
        view.state.doc.descendants((node, pos) => {
            if (node.type.name !== 'listItem') {
                return;
            }

            const firstChild = node.firstChild;

            if (firstChild) {
                const textStart = pos + 1;
                const textEnd = textStart + firstChild.nodeSize;

                if (from < textEnd && to > textStart) {
                    listItems.push({ node, pos });
                }
            }
        });
    }

    if (listItems.length === 0) {
        return false;
    }

    const currentChecked = listItems[0].node.attrs.checked;
    const nextChecked =
        currentChecked === null
            ? false
            : currentChecked === false
              ? true
              : null;
    const transaction = view.state.tr;

    listItems.forEach(({ node, pos }) => {
        transaction.setNodeMarkup(pos, undefined, {
            ...node.attrs,
            checked: nextChecked,
        });
    });
    view.dispatch(transaction);

    return true;
}

const editor = useEditor({
    content: nodesToTiptap(initialEditorNodes),
    extensions: [
        CustomDocument,
        Text,
        Paragraph,
        BulletList.configure({
            HTMLAttributes: {
                class: 'page-editor-list',
            },
        }),
        CustomListItem,
        AlwaysSplitListItem,
        ActiveLineHighlight,
        RawNodeEditor,
        CollapsedNodeDecorations,
        RemoteCursors,
        History,
        HistorySelectionScroll,
        Bold,
        Italic,
        Strike,
        Code,
        CodeBlockLowlight.configure({
            lowlight,
            exitOnTripleEnter: false,
            exitOnArrowDown: false,
        }),
        Heading.configure({ levels: [1, 2, 3] }),
        CompactHorizontalRule,
        Blockquote,
        Highlight,
        Markdown,
        Gapcursor,
        // Convert NodeSelection on fileNodes from arrow keys to GapCursor,
        // and always scroll GapCursor into view
        Extension.create({
            name: 'fileNodeGapCursor',
            addProseMirrorPlugins() {
                return [
                    new Plugin({
                        appendTransaction: (_trs, oldState, newState) => {
                            // Scroll into view whenever selection becomes a GapCursor
                            const sel = newState.selection;
                            const isGapCursor =
                                sel.empty && !sel.$head.parent.isTextblock;

                            if (isGapCursor && !oldState.selection.eq(sel)) {
                                if (lastArrowDirection !== 0) {
                                    lastArrowDirection = 0;
                                }

                                return newState.tr.scrollIntoView();
                            }

                            if (lastArrowDirection === 0) {
                                return null;
                            }

                            const dir = lastArrowDirection;
                            lastArrowDirection = 0;

                            if (oldState.selection.eq(sel)) {
                                return null;
                            }

                            // Convert NodeSelection on fileNode to GapCursor
                            if (
                                sel instanceof NodeSelection &&
                                sel.node.type.name === 'fileNode'
                            ) {
                                const pos = dir === -1 ? sel.to : sel.from;
                                const tr = newState.tr.setSelection(
                                    new GapCursor(newState.doc.resolve(pos)),
                                );
                                tr.scrollIntoView();

                                return tr;
                            }

                            // When navigating to a new listItem, create GapCursor
                            // if the boundary content is a fileNode
                            if (sel instanceof TextSelection) {
                                let curDepth = -1;

                                for (let d = sel.$head.depth; d >= 0; d--) {
                                    if (
                                        sel.$head.node(d).type.name ===
                                        'listItem'
                                    ) {
                                        curDepth = d;
                                        break;
                                    }
                                }

                                let oldDepth = -1;

                                for (
                                    let d = oldState.selection.$head.depth;
                                    d >= 0;
                                    d--
                                ) {
                                    if (
                                        oldState.selection.$head.node(d).type
                                            .name === 'listItem'
                                    ) {
                                        oldDepth = d;
                                        break;
                                    }
                                }

                                if (curDepth < 0 || oldDepth < 0) {
                                    return null;
                                }

                                if (
                                    sel.$head.before(curDepth) ===
                                    oldState.selection.$head.before(oldDepth)
                                ) {
                                    return null;
                                }

                                const listItem = sel.$head.node(curDepth);
                                const listItemStart = sel.$head.start(curDepth);

                                if (dir === 1) {
                                    if (
                                        listItem.firstChild?.type.name ===
                                        'fileNode'
                                    ) {
                                        const tr = newState.tr.setSelection(
                                            new GapCursor(
                                                newState.doc.resolve(
                                                    listItemStart,
                                                ),
                                            ),
                                        );
                                        tr.scrollIntoView();

                                        return tr;
                                    }
                                } else {
                                    let lastContentOffset = 0;

                                    for (
                                        let i = 0;
                                        i < listItem.childCount;
                                        i++
                                    ) {
                                        const child = listItem.child(i);

                                        if (child.type.name === 'bulletList') {
                                            break;
                                        }

                                        lastContentOffset += child.nodeSize;

                                        if (
                                            i === listItem.childCount - 1 ||
                                            listItem.child(i + 1).type.name ===
                                                'bulletList'
                                        ) {
                                            if (
                                                child.type.name === 'fileNode'
                                            ) {
                                                const tr =
                                                    newState.tr.setSelection(
                                                        new GapCursor(
                                                            newState.doc.resolve(
                                                                listItemStart +
                                                                    lastContentOffset,
                                                            ),
                                                        ),
                                                    );
                                                tr.scrollIntoView();

                                                return tr;
                                            }
                                        }
                                    }
                                }
                            }

                            return null;
                        },
                    }),
                ];
            },
        }),
        HardBreak.configure({
            keepMarks: false,
        }).extend({
            addKeyboardShortcuts() {
                return {
                    'Shift-Enter': () => this.editor.commands.setHardBreak(),
                };
            },
        }),
        Mention.configure({
            HTMLAttributes: { class: 'wiki-link' },
            suggestion: wikiLinkSuggestion(),
            renderText: ({ node }) =>
                `[[${node.attrs.label ?? node.attrs.id}]]`,
            renderHTML: ({ node }) => [
                'span',
                { class: 'wiki-link', 'data-page-id': node.attrs.id },
                ['span', { class: 'wiki-link-bracket' }, '[['],
                [
                    'span',
                    { class: 'wiki-link-label' },
                    node.attrs.label ?? node.attrs.id,
                ],
                ['span', { class: 'wiki-link-bracket' }, ']]'],
            ],
        }),
        WebLink,
        BlockReference,
        BlockEmbed,
        FileNode,
        SlashCommand,
    ],
    editorProps: {
        attributes: {
            class: 'outline-none',
        },
        clipboardTextSerializer: (slice) => serializeSliceToMarkdown(slice),
        handlePaste: (view, event) => {
            if (handleMarkdownPaste(view, event)) {
                userHasInteracted = true;

                return true;
            }

            return false;
        },
        handleDOMEvents: {
            mousedown: (view, event) => handleEditorMouseDown(view, event),
            touchstart: (view, event) => handleControlTouchStart(view, event),
            touchmove: (view, event) => handleControlTouchMove(view, event),
            touchend: (view, event) => handleControlTouchEnd(view, event),
            touchcancel: () => handleControlTouchCancel(),
        },
        handleKeyDown: (view, event) => {
            if (event.isComposing || hasOpenModal()) {
                return false;
            }

            if (
                eventMatchesCommand(event, 'move-node-up') ||
                eventMatchesCommand(event, 'move-node-down')
            ) {
                event.preventDefault();

                return moveCurrentNode(
                    eventMatchesCommand(event, 'move-node-up') ? -1 : 1,
                );
            }

            if (eventMatchesCommand(event, 'edit-node-raw')) {
                event.preventDefault();
                openCurrentNodeAsRawText();

                return true;
            }

            if (eventMatchesCommand(event, 'toggle-checkbox')) {
                event.preventDefault();

                return cycleChecklistState(view);
            }

            if (eventMatchesCommand(event, 'collapse-all-nodes')) {
                event.preventDefault();

                return setCurrentNodeSubtreeCollapsed(view, true);
            }

            if (eventMatchesCommand(event, 'expand-all-nodes')) {
                event.preventDefault();

                return setCurrentNodeSubtreeCollapsed(view, false);
            }

            if (eventMatchesCommand(event, 'collapse-node')) {
                event.preventDefault();

                return setCurrentNodeCollapsed(view, true);
            }

            if (eventMatchesCommand(event, 'expand-node')) {
                event.preventDefault();

                return setCurrentNodeCollapsed(view, false);
            }

            if (moveWithinCurrentVisualLine(view, event)) {
                return true;
            }

            if (moveBesideAdjacentFile(view, event)) {
                return true;
            }

            if (moveOntoOrPastHorizontalRule(view, event)) {
                return true;
            }

            if (moveAcrossCollapsedBoundary(view, event)) {
                return true;
            }

            if (navigateAcrossDailyNoteBoundary(view, event)) {
                return true;
            }

            if (moveAcrossAtomOnlyTextblock(view, event)) {
                return true;
            }

            // Enter at GapCursor: split listItem at the gap position
            if (
                event.key === 'Enter' &&
                view.state.selection.empty &&
                !view.state.selection.$head.parent.isTextblock
            ) {
                event.preventDefault();
                const pos = view.state.selection.head;
                const $pos = view.state.doc.resolve(pos);

                // Find the containing listItem
                for (let d = $pos.depth; d >= 0; d--) {
                    if ($pos.node(d).type.name === 'listItem') {
                        const listItem = $pos.node(d);
                        const listItemStart = $pos.start(d);
                        const listItemEnd = $pos.end(d);

                        // Content before and after the gap
                        const beforeContent = listItem.content.cut(
                            0,
                            pos - listItemStart,
                        );
                        const afterContent = listItem.content.cut(
                            pos - listItemStart,
                        );

                        if (afterContent.size === 0) {
                            // Gap is at the end — just insert a new empty node after
                            const newItem =
                                view.state.schema.nodes.listItem.create(null, [
                                    view.state.schema.nodes.paragraph.create(),
                                ]);
                            const insertPos = listItemEnd + 1;
                            const tr = view.state.tr.insert(insertPos, newItem);
                            tr.setSelection(
                                TextSelection.create(tr.doc, insertPos + 2),
                            );
                            tr.scrollIntoView();
                            view.dispatch(tr);
                        } else {
                            // Split: replace current listItem with before, insert new listItem with after
                            const paragraphType =
                                view.state.schema.nodes.paragraph;
                            const firstAfter = afterContent.firstChild;
                            const needsParagraph =
                                firstAfter && !firstAfter.isTextblock;
                            const newContent = needsParagraph
                                ? Fragment.from(paragraphType.create()).append(
                                      afterContent,
                                  )
                                : afterContent;
                            const newItem =
                                view.state.schema.nodes.listItem.create(
                                    { ...listItem.attrs, blockId: null },
                                    newContent,
                                );
                            let tr = view.state.tr;
                            // Replace current listItem content with just the before part
                            tr = tr.replaceWith(
                                listItemStart,
                                listItemEnd,
                                beforeContent,
                            );
                            // Insert new listItem after the current one
                            const insertPos = tr.mapping.map(listItemEnd + 1);
                            tr = tr.insert(insertPos, newItem);
                            // Place cursor in the new listItem's first paragraph
                            tr.setSelection(
                                TextSelection.create(tr.doc, insertPos + 2),
                            );
                            tr.scrollIntoView();
                            view.dispatch(tr);
                        }

                        return true;
                    }
                }
            }

            // Down/Right at GapCursor: select node after gap
            if (
                (event.key === 'ArrowDown' || event.key === 'ArrowRight') &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.shiftKey &&
                view.state.selection instanceof GapCursor
            ) {
                const $gap = view.state.selection.$head;
                const targetNode = $gap.nodeAfter;

                if (targetNode && !targetNode.isTextblock) {
                    const tr = view.state.tr.setSelection(
                        NodeSelection.create(view.state.doc, $gap.pos),
                    );
                    tr.scrollIntoView();
                    view.dispatch(tr);

                    return true;
                }
            }

            // Up/Left at GapCursor: select node before gap
            if (
                (event.key === 'ArrowUp' || event.key === 'ArrowLeft') &&
                !event.ctrlKey &&
                !event.metaKey &&
                !event.altKey &&
                !event.shiftKey &&
                view.state.selection instanceof GapCursor
            ) {
                const $gap = view.state.selection.$head;
                const targetNode = $gap.nodeBefore;

                if (targetNode && !targetNode.isTextblock) {
                    const tr = view.state.tr.setSelection(
                        NodeSelection.create(
                            view.state.doc,
                            $gap.pos - targetNode.nodeSize,
                        ),
                    );
                    tr.scrollIntoView();
                    view.dispatch(tr);

                    return true;
                }
            }

            // Follow the selected page mention or web link.
            if (
                eventMatchesCommand(event, 'follow-link') &&
                view.state.selection instanceof NodeSelection
            ) {
                const node = view.state.selection.node;

                if (node.type.name === 'mention' && node.attrs.id) {
                    event.preventDefault();
                    const activeEditor = editor.value;

                    if (activeEditor) {
                        const selection = selectionBookmark(
                            activeEditor,
                            false,
                        );

                        if (selection) {
                            emit('selectionChange', selection);
                            emit('navigationDeparture', selection);
                        }
                    }

                    router.visit(`/pages/${node.attrs.id}`);

                    return true;
                }

                if (node.type.name === 'webLink' && node.attrs.href) {
                    event.preventDefault();
                    openExternal(node.attrs.href);

                    return true;
                }
            }

            // Enter on selected link shows popover
            if (
                event.key === 'Enter' &&
                view.state.selection instanceof NodeSelection &&
                ['mention', 'webLink'].includes(
                    view.state.selection.node.type.name,
                )
            ) {
                event.preventDefault();
                showLinkPopover(view);

                return true;
            }

            // Enter on selected file node shows media menu
            if (
                event.key === 'Enter' &&
                view.state.selection instanceof NodeSelection &&
                view.state.selection.node.type.name === 'fileNode'
            ) {
                event.preventDefault();
                const dom = view.nodeDOM(
                    view.state.selection.from,
                ) as HTMLElement;
                const btn = dom?.querySelector(
                    '.file-node-menu-btn',
                ) as HTMLElement;

                if (btn) {
                    const mediaId = btn.getAttribute('data-media-menu')!;
                    showMediaMenu(btn, mediaId);
                }

                return true;
            }

            // Escape closes link popover or media menu
            if (event.key === 'Escape' && mediaMenu.value.visible) {
                hideMediaMenu();

                return true;
            }

            if (event.key === 'Escape' && linkPopover.value.visible) {
                hideLinkPopover();

                return true;
            }

            if (
                event.key === 'Escape' &&
                !document.querySelector('.tippy-box')
            ) {
                if (
                    view.state.selection instanceof TextSelection &&
                    !view.state.selection.empty
                ) {
                    view.dispatch(
                        view.state.tr.setSelection(
                            TextSelection.create(
                                view.state.doc,
                                view.state.selection.head,
                            ),
                        ),
                    );
                } else {
                    view.dom.blur();
                }

                return true;
            }

            // Unbound modified arrows belong to native cursor movement and
            // selection, not the outline's plain-arrow navigation.
            if (
                event.key.startsWith('Arrow') &&
                (event.ctrlKey ||
                    event.metaKey ||
                    event.altKey ||
                    event.shiftKey)
            ) {
                return false;
            }

            // Select atom inline nodes (mentions, web links) with arrow keys
            const atomTypes = ['mention', 'webLink', 'blockReference'];

            if (event.key === 'ArrowRight') {
                const { $head } = view.state.selection;
                const nodeAfter = $head.nodeAfter;

                if (nodeAfter && atomTypes.includes(nodeAfter.type.name)) {
                    const tr = view.state.tr.setSelection(
                        NodeSelection.create(view.state.doc, $head.pos),
                    );
                    view.dispatch(tr);

                    return true;
                }

                if (
                    view.state.selection instanceof NodeSelection &&
                    atomTypes.includes(view.state.selection.node.type.name)
                ) {
                    const pos = view.state.selection.to;
                    const tr = view.state.tr.setSelection(
                        TextSelection.near(view.state.doc.resolve(pos)),
                    );
                    view.dispatch(tr);

                    return true;
                }
            }

            if (event.key === 'ArrowLeft') {
                if (
                    view.state.selection instanceof NodeSelection &&
                    atomTypes.includes(view.state.selection.node.type.name)
                ) {
                    const pos = view.state.selection.from;
                    const tr = view.state.tr.setSelection(
                        TextSelection.near(view.state.doc.resolve(pos), -1),
                    );
                    view.dispatch(tr);

                    return true;
                }

                const { $head } = view.state.selection;
                const nodeBefore = $head.nodeBefore;

                if (nodeBefore && atomTypes.includes(nodeBefore.type.name)) {
                    const tr = view.state.tr.setSelection(
                        NodeSelection.create(
                            view.state.doc,
                            $head.pos - nodeBefore.nodeSize,
                        ),
                    );
                    view.dispatch(tr);

                    return true;
                }
            }

            if (event.key === 'ArrowDown') {
                const { $head } = view.state.selection;

                // If in a code block at the end of the last list item, create a new item below
                if ($head.parent.type.name === 'codeBlock') {
                    // Check if cursor is at the end of the code block
                    if ($head.parentOffset === $head.parent.content.size) {
                        // Find the list item containing this code block
                        for (let d = $head.depth; d >= 0; d--) {
                            if ($head.node(d).type.name === 'listItem') {
                                const parent = $head.node(d - 1);
                                const indexInParent = $head.index(d - 1);

                                // If this is the last list item, create a new one
                                if (indexInParent === parent.childCount - 1) {
                                    const listItemType =
                                        view.state.schema.nodes.listItem;
                                    const paragraphType =
                                        view.state.schema.nodes.paragraph;
                                    const endPos = $head.end(d) + 1;
                                    const newItem = listItemType.create(null, [
                                        paragraphType.create(),
                                    ]);
                                    const tr = view.state.tr.insert(
                                        endPos,
                                        newItem,
                                    );
                                    tr.setSelection(
                                        TextSelection.near(
                                            tr.doc.resolve(endPos + 1),
                                        ),
                                    );
                                    view.dispatch(tr);

                                    return true;
                                }

                                break;
                            }
                        }
                    }
                }
            }

            // ArrowDown from selected block node (file, etc.) at end of last list item — create new node
            if (
                event.key === 'ArrowDown' &&
                view.state.selection instanceof NodeSelection
            ) {
                const sel = view.state.selection;
                // Check if there's any content after the selected node
                let hasContentAfter = false;
                view.state.doc.nodesBetween(
                    sel.to,
                    view.state.doc.content.size,
                    (node) => {
                        if (node.isTextblock || node.isAtom) {
                            hasContentAfter = true;
                        }
                    },
                );

                if (hasContentAfter) {
                    // Let ProseMirror handle navigation to next block
                    return false;
                }

                const $pos = view.state.doc.resolve(sel.from);

                for (let d = $pos.depth; d >= 0; d--) {
                    if ($pos.node(d).type.name === 'listItem') {
                        const parent = $pos.node(d - 1);
                        const indexInParent = $pos.index(d - 1);

                        if (indexInParent === parent.childCount - 1) {
                            const listItemType =
                                view.state.schema.nodes.listItem;
                            const paragraphType =
                                view.state.schema.nodes.paragraph;
                            const endPos = $pos.end(d) + 1;
                            const newItem = listItemType.create(null, [
                                paragraphType.create(),
                            ]);
                            const tr = view.state.tr.insert(endPos, newItem);
                            tr.setSelection(
                                TextSelection.near(tr.doc.resolve(endPos + 1)),
                            );
                            view.dispatch(tr);

                            return true;
                        }

                        break;
                    }
                }
            }

            // ArrowDown from end of last block focuses backlinks (skip if shift held or suggestion popup open)
            if (
                event.key === 'ArrowDown' &&
                !event.shiftKey &&
                !document.querySelector('.tippy-box')
            ) {
                const { $head } = view.state.selection;

                // Check if at the end of the last block in the doc
                if ($head.parentOffset === $head.parent.content.size) {
                    let isLastBlock = true;
                    // Check there are no more blocks (text or atom) after this position
                    view.state.doc.nodesBetween(
                        $head.pos,
                        view.state.doc.content.size,
                        (node) => {
                            if (
                                node !== $head.parent &&
                                (node.isTextblock || node.isAtom)
                            ) {
                                isLastBlock = false;
                            }
                        },
                    );

                    if (isLastBlock) {
                        emit('focusBacklinks');

                        return true;
                    }
                }
            }

            if (event.key === 'ArrowUp' && !event.shiftKey) {
                const sel = view.state.selection;
                const { $head } = sel;

                // Check if we're in the first top-level list item
                const isFirstListItem = (() => {
                    for (let d = $head.depth; d >= 0; d--) {
                        if ($head.node(d).type.name === 'listItem') {
                            return $head.index(d - 1) === 0 && d === 2;
                        }
                    }

                    return false;
                })();

                if (isFirstListItem) {
                    // Text cursor at position 0
                    if (
                        $head.parentOffset === 0 &&
                        !(sel instanceof NodeSelection)
                    ) {
                        emit('focusTitle');

                        return true;
                    }

                    // NodeSelection on the first block node in the first list item
                    if (sel instanceof NodeSelection) {
                        const $sel = view.state.doc.resolve(sel.from);

                        // Check nothing comes before this node in its parent
                        if ($sel.index($sel.depth) === 0) {
                            emit('focusTitle');

                            return true;
                        }
                    }
                }
            }

            // Track arrow direction for fileNode selection conversion
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                lastArrowDirection = event.key === 'ArrowUp' ? -1 : 1;
            }

            return false;
        },
    },
    onCreate: ({ editor }) => {
        const initialFocusBlockId = pendingProgressiveFocusBlockId;
        const focusedRequestedBlock = initialFocusBlockId
            ? focusBlockInEditor(editor, initialFocusBlockId)
            : false;
        const restoredInitialSelection =
            !focusedRequestedBlock && props.initialSelection
                ? restoreSelectionBookmark(editor, props.initialSelection)
                : false;
        let focusedRequestedBoundary = false;

        const shouldAutoFocus = props.autoFocus !== false;

        if (
            !focusedRequestedBlock &&
            !restoredInitialSelection &&
            shouldAutoFocus &&
            props.initialFocusBoundary
        ) {
            focusBoundaryInEditor(editor, props.initialFocusBoundary);
            focusedRequestedBoundary = true;
        }

        if (
            !focusedRequestedBlock &&
            !restoredInitialSelection &&
            !focusedRequestedBoundary &&
            shouldAutoFocus
        ) {
            editor.commands.focus('start');
        }

        if (restoredInitialSelection) {
            emit('initialSelectionApplied');
        }

        if (focusedRequestedBlock && !progressiveHydrationRequired) {
            pendingProgressiveFocusBlockId = null;
            emit('initialFocusApplied');
        }

        scheduleProgressiveHydration(editor);
    },
    onFocus: ({ editor }) => {
        userHasInteracted = true;
        emitSelectionBookmark(editor);
        emitPresenceSelection(editor);
    },
    onSelectionUpdate: ({ editor }) => {
        emitSelectionBookmark(editor);
        emitPresenceSelection(editor);
    },
    onTransaction: ({ transaction, editor }) => {
        if (!transaction.docChanged) {
            return;
        }

        if (hydratingProgressiveContent) {
            return;
        }

        if (!userHasInteracted) {
            return;
        }

        if (transaction.getMeta('blockIdAssignment')) {
            return;
        }

        // Remote ops applied into the editor must not re-enter the local
        // diff pipeline
        if (transaction.getMeta('remoteSync')) {
            return;
        }

        const json = editor.getJSON();
        const nodes = tiptapToNodes(json, props.pageId);
        emit('update', nodes);
    },
});

watch(collapsedNodeIds, () => {
    const current = editor.value;

    if (current) {
        refreshCollapseDecorations(current);
    }
});

function activateLinkElement(linkEl: HTMLElement): boolean {
    const pageId = linkEl.getAttribute('data-page-id');

    if (pageId) {
        const activeEditor = editor.value;

        if (activeEditor) {
            const selection = selectionBookmark(activeEditor, false);

            if (selection) {
                emit('selectionChange', selection);
                emit('navigationDeparture', selection);
            }
        }

        router.visit(`/pages/${pageId}`);

        return true;
    }

    if (linkEl.hasAttribute('data-web-link')) {
        const href = linkEl.getAttribute('href');

        if (href) {
            openExternal(href);

            return true;
        }
    }

    return false;
}

function openLinkPopoverForElement(linkEl: HTMLElement): boolean {
    const view = editor.value?.view;

    if (!view) {
        return false;
    }

    try {
        const rawPos = view.posAtDOM(linkEl, 0);
        const $pos = view.state.doc.resolve(rawPos);
        const nodePos =
            $pos.nodeAfter &&
            ['mention', 'webLink'].includes($pos.nodeAfter.type.name)
                ? rawPos
                : $pos.nodeBefore &&
                    ['mention', 'webLink'].includes($pos.nodeBefore.type.name)
                  ? rawPos - $pos.nodeBefore.nodeSize
                  : null;

        if (nodePos === null) {
            return false;
        }

        window.getSelection()?.removeAllRanges();
        view.dispatch(
            view.state.tr.setSelection(
                NodeSelection.create(view.state.doc, nodePos),
            ),
        );
        ignorePopoverBlurUntil = Date.now() + 600;
        showLinkPopover(view);

        return true;
    } catch {
        return false;
    }
}

const LINK_LONG_PRESS_MS = 400;
const LINK_TAP_MOVE_THRESHOLD_PX = 10;
let ignorePopoverBlurUntil = 0;
let activeLinkTouch: {
    el: HTMLElement;
    startX: number;
    startY: number;
    longPressed: boolean;
    timer: ReturnType<typeof setTimeout> | null;
} | null = null;
let suppressLinkContextMenuUntil = 0;

function clearActiveLinkTouch(): void {
    if (
        activeLinkTouch?.timer !== null &&
        activeLinkTouch?.timer !== undefined
    ) {
        clearTimeout(activeLinkTouch.timer);
    }

    activeLinkTouch = null;
}

function handleEditorTouchStart(e: TouchEvent) {
    clearActiveLinkTouch();

    if (e.touches.length !== 1) {
        return;
    }

    const target = e.target as HTMLElement | null;
    const linkEl = target?.closest(
        '[data-page-id], [data-web-link]',
    ) as HTMLElement | null;

    if (!linkEl) {
        return;
    }

    const touch = e.touches[0];
    const state: NonNullable<typeof activeLinkTouch> = {
        el: linkEl,
        startX: touch.clientX,
        startY: touch.clientY,
        longPressed: false,
        timer: setTimeout(() => {
            if (activeLinkTouch !== state) {
                return;
            }

            state.timer = null;

            if (openLinkPopoverForElement(state.el)) {
                state.longPressed = true;
                suppressLinkContextMenuUntil = Date.now() + 1000;
            }
        }, LINK_LONG_PRESS_MS),
    };
    activeLinkTouch = state;
}

function handleEditorTouchMove(e: TouchEvent) {
    if (!activeLinkTouch || e.touches.length !== 1) {
        clearActiveLinkTouch();

        return;
    }

    const touch = e.touches[0];
    const dx = touch.clientX - activeLinkTouch.startX;
    const dy = touch.clientY - activeLinkTouch.startY;

    if (Math.hypot(dx, dy) > LINK_TAP_MOVE_THRESHOLD_PX) {
        clearActiveLinkTouch();
    }
}

function handleEditorTouchEnd(e: TouchEvent) {
    if (!activeLinkTouch) {
        return;
    }

    const state = activeLinkTouch;
    clearActiveLinkTouch();

    if (state.longPressed) {
        e.preventDefault();
        ignorePopoverBlurUntil = Date.now() + 200;
        nextTick(() => {
            popoverRef.value?.focus();
        });

        return;
    }

    if (activateLinkElement(state.el)) {
        e.preventDefault();
    }
}

function handleEditorTouchCancel() {
    clearActiveLinkTouch();
}

function handleEditorContextMenu(e: MouseEvent) {
    if (
        activeLinkTouch?.longPressed ||
        Date.now() < suppressLinkContextMenuUntil
    ) {
        e.preventDefault();
    }
}

function handleEditorClick(e: MouseEvent) {
    const target = e.target as HTMLElement;

    // Click on media menu button
    const menuBtn = target.closest('[data-media-menu]') as HTMLElement;

    if (menuBtn) {
        e.preventDefault();
        e.stopPropagation();
        const mediaId = menuBtn.getAttribute('data-media-menu')!;
        showMediaMenu(menuBtn, mediaId);

        return;
    }

    // Click on file node (non-image, non-video) opens in OS (or native share sheet on mobile)
    const fileNode = target.closest('.file-node-file') as HTMLElement;

    if (fileNode) {
        const mediaId = fileNode.getAttribute('data-media-id');

        if (mediaId) {
            e.preventDefault();

            if (window.Native?.openMedia) {
                const originalName =
                    fileNode.getAttribute('data-original-name') || 'file';
                void window.Native.openMedia(mediaId, originalName).catch(
                    () => {
                        toast.error('Could not open this file.');
                    },
                );
            } else {
                fetch(`/api/media/${mediaId}/open`, {
                    method: 'POST',
                    headers: { Accept: 'application/json' },
                });
            }
        }

        return;
    }

    const linkEl = target.closest(
        '[data-page-id], [data-web-link]',
    ) as HTMLElement | null;

    if (linkEl && activateLinkElement(linkEl)) {
        e.preventDefault();
    }
}

function scheduleProgressiveHydration(editor: TiptapEditor) {
    if (!progressiveHydrationRequired) {
        return;
    }

    // Two animation frames guarantee the initial visible node window reaches
    // the screen before the complete document is constructed.
    progressiveHydrationFrame = requestAnimationFrame(() => {
        progressiveHydrationPaintFrame = requestAnimationFrame(() => {
            completeProgressiveHydration(editor);
        });
    });
}

function completeProgressiveHydration(editor: TiptapEditor): void {
    if (progressiveHydrationComplete) {
        return;
    }

    if (progressiveHydrationFrame !== null) {
        cancelAnimationFrame(progressiveHydrationFrame);
    }

    if (progressiveHydrationPaintFrame !== null) {
        cancelAnimationFrame(progressiveHydrationPaintFrame);
    }

    progressiveHydrationFrame = null;
    progressiveHydrationPaintFrame = null;
    const wasFocused = editor.isFocused;
    const selection = editor.state.selection;

    hydratingProgressiveContent = true;

    try {
        editor.commands.setContent(nodesToTiptap(props.nodes), {
            emitUpdate: false,
        });
    } finally {
        hydratingProgressiveContent = false;
        progressiveHydrationComplete = true;
    }

    if (pendingProgressiveFocusBlockId) {
        const blockId = pendingProgressiveFocusBlockId;
        pendingProgressiveFocusBlockId = null;

        if (focusBlockInEditor(editor, blockId)) {
            emit('initialFocusApplied');
        }
    } else {
        const restored = remapNodeSelection(selection, editor.state.doc);

        if (restored) {
            editor.view.dispatch(editor.state.tr.setSelection(restored));
        }

        if (wasFocused) {
            editor.view.focus();
        }
    }
}

onMounted(() => {
    window.addEventListener(NODE_COMMAND_EVENT, handleNodeCommand);
    window.addEventListener(
        OPEN_RAW_NODE_EDITOR_EVENT,
        openCurrentNodeAsRawText,
    );
});

onBeforeUnmount(() => {
    window.removeEventListener(NODE_COMMAND_EVENT, handleNodeCommand);
    window.removeEventListener(
        OPEN_RAW_NODE_EDITOR_EVENT,
        openCurrentNodeAsRawText,
    );

    if (progressiveHydrationFrame !== null) {
        cancelAnimationFrame(progressiveHydrationFrame);
    }

    if (progressiveHydrationPaintFrame !== null) {
        cancelAnimationFrame(progressiveHydrationPaintFrame);
    }

    clearActiveLinkTouch();
    editor.value?.destroy();
});
</script>

<template>
    <div
        class="relative"
        @click="handleEditorClick"
        @touchstart="handleEditorTouchStart"
        @touchmove="handleEditorTouchMove"
        @touchend="handleEditorTouchEnd"
        @touchcancel="handleEditorTouchCancel"
        @contextmenu="handleEditorContextMenu"
    >
        <EditorContent v-if="editor" :editor="editor" />

        <div
            v-if="linkPopover.visible"
            ref="popoverRef"
            tabindex="-1"
            class="absolute z-50 overflow-hidden rounded-md border border-border bg-popover shadow-md outline-none"
            :style="{
                top: `${linkPopover.top}px`,
                left: `${linkPopover.left}px`,
            }"
            @keydown="handlePopoverKeydown"
            @blur="hideLinkPopover"
        >
            <button
                class="flex w-full items-center gap-2 px-3 py-2 text-sm"
                :class="
                    linkPopover.selectedIndex === 0
                        ? 'bg-accent'
                        : 'hover:bg-accent'
                "
                @mousedown.prevent="followLink"
                @mouseenter="linkPopover.selectedIndex = 0"
            >
                <ExternalLink class="h-4 w-4" />
                <span class="flex-1">Follow link</span>
                <kbd
                    v-if="keyboardShortcutsAvailable"
                    class="ml-4 text-xs text-muted-foreground"
                >
                    {{ bindingLabel('follow-link') }}
                </kbd>
            </button>
            <button
                class="flex w-full items-center gap-2 px-3 py-2 text-sm"
                :class="
                    linkPopover.selectedIndex === 1
                        ? 'bg-accent'
                        : 'hover:bg-accent'
                "
                @mousedown.prevent="
                    linkPopover.type === 'mention'
                        ? updateLink()
                        : updateWebLink()
                "
                @mouseenter="linkPopover.selectedIndex = 1"
            >
                <Pencil class="h-4 w-4" />
                Update link
            </button>
        </div>

        <div
            v-if="mediaMenu.visible"
            ref="mediaMenuRef"
            tabindex="-1"
            class="absolute z-50 overflow-hidden rounded-md border border-border bg-popover whitespace-nowrap shadow-md outline-none"
            :style="{
                top: `${mediaMenu.top}px`,
                right: `${mediaMenu.right}px`,
            }"
            @keydown="handleMediaMenuKeydown"
            @blur="hideMediaMenu"
        >
            <template v-if="canShareMedia">
                <button
                    class="flex w-full items-center gap-2 px-3 py-2 text-sm"
                    :class="
                        mediaMenu.selectedIndex === 0
                            ? 'bg-accent'
                            : 'hover:bg-accent'
                    "
                    @mousedown.prevent="mediaOpen"
                    @mouseenter="mediaMenu.selectedIndex = 0"
                >
                    <ExternalLink class="h-4 w-4" />
                    Open
                </button>
                <button
                    class="flex w-full items-center gap-2 px-3 py-2 text-sm"
                    :class="
                        mediaMenu.selectedIndex === 1
                            ? 'bg-accent'
                            : 'hover:bg-accent'
                    "
                    @mousedown.prevent="mediaShare"
                    @mouseenter="mediaMenu.selectedIndex = 1"
                >
                    <Share2 class="h-4 w-4" />
                    Share
                </button>
                <button
                    class="flex w-full items-center gap-2 px-3 py-2 text-sm text-destructive"
                    :class="
                        mediaMenu.selectedIndex === 2
                            ? 'bg-accent'
                            : 'hover:bg-accent'
                    "
                    @mousedown.prevent="mediaDelete"
                    @mouseenter="mediaMenu.selectedIndex = 2"
                >
                    <Trash2 class="h-4 w-4" />
                    Delete
                </button>
            </template>
            <template v-else>
                <button
                    class="flex w-full items-center gap-2 px-3 py-2 text-sm"
                    :class="
                        mediaMenu.selectedIndex === 0
                            ? 'bg-accent'
                            : 'hover:bg-accent'
                    "
                    @mousedown.prevent="mediaDownload"
                    @mouseenter="mediaMenu.selectedIndex = 0"
                >
                    <Download class="h-4 w-4" />
                    Download
                </button>
                <button
                    class="flex w-full items-center gap-2 px-3 py-2 text-sm"
                    :class="
                        mediaMenu.selectedIndex === 1
                            ? 'bg-accent'
                            : 'hover:bg-accent'
                    "
                    @mousedown.prevent="mediaOpen"
                    @mouseenter="mediaMenu.selectedIndex = 1"
                >
                    <ExternalLink class="h-4 w-4" />
                    Open
                </button>
                <button
                    class="flex w-full items-center gap-2 px-3 py-2 text-sm"
                    :class="
                        mediaMenu.selectedIndex === 2
                            ? 'bg-accent'
                            : 'hover:bg-accent'
                    "
                    @mousedown.prevent="mediaOpenFolder"
                    @mouseenter="mediaMenu.selectedIndex = 2"
                >
                    <FolderOpen class="h-4 w-4" />
                    Open folder
                </button>
                <button
                    class="flex w-full items-center gap-2 px-3 py-2 text-sm text-destructive"
                    :class="
                        mediaMenu.selectedIndex === 3
                            ? 'bg-accent'
                            : 'hover:bg-accent'
                    "
                    @mousedown.prevent="mediaDelete"
                    @mouseenter="mediaMenu.selectedIndex = 3"
                >
                    <Trash2 class="h-4 w-4" />
                    Delete
                </button>
            </template>
        </div>
    </div>

    <Dialog v-model:open="updateLinkModal.visible">
        <DialogContent>
            <DialogHeader>
                <DialogTitle>Update link</DialogTitle>
                <DialogDescription
                    >Change the target page or display label.</DialogDescription
                >
            </DialogHeader>
            <div class="flex flex-col gap-4 py-2">
                <div class="flex flex-col gap-2">
                    <Label>Page</Label>
                    <div class="relative">
                        <Input
                            :model-value="updateLinkModal.pageQuery"
                            placeholder="Search for a page..."
                            @update:model-value="
                                (value) => searchPagesForUpdate(String(value))
                            "
                            @keydown="handlePageInputKeydown"
                        />
                        <div
                            v-if="updateLinkModal.searchResults.length > 0"
                            class="absolute top-full z-50 mt-1 w-full overflow-hidden rounded-md border border-border bg-popover shadow-md"
                        >
                            <button
                                v-for="(
                                    page, index
                                ) in updateLinkModal.searchResults"
                                :key="page.id"
                                class="w-full px-3 py-2 text-left text-sm"
                                :class="
                                    index ===
                                    updateLinkModal.searchSelectedIndex
                                        ? 'bg-accent'
                                        : 'hover:bg-accent'
                                "
                                @mousedown.prevent="selectPageForUpdate(page)"
                                @mouseenter="
                                    updateLinkModal.searchSelectedIndex = index
                                "
                            >
                                {{ page.text || '[untitled]' }}
                            </button>
                        </div>
                    </div>
                </div>
                <div class="flex flex-col gap-2">
                    <Label>Display label</Label>
                    <div class="relative">
                        <Input
                            v-model="updateLinkModal.label"
                            placeholder="Link text (optional)"
                            class="pr-9"
                            @keydown="handleLabelInputKeydown"
                        />
                        <button
                            class="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground"
                            title="Reset to page title"
                            @click="
                                updateLinkModal.label =
                                    updateLinkModal.selectedPageTitle
                            "
                            @keydown.enter.prevent="
                                updateLinkModal.label =
                                    updateLinkModal.selectedPageTitle
                            "
                        >
                            <RotateCcw class="h-4 w-4" />
                        </button>
                    </div>
                </div>
            </div>
            <DialogFooter>
                <Button
                    variant="outline"
                    @click="updateLinkModal.visible = false"
                    >Cancel</Button
                >
                <Button
                    :disabled="!updateLinkModal.selectedPageId"
                    @click="saveUpdatedLink"
                    >Save</Button
                >
            </DialogFooter>
        </DialogContent>
    </Dialog>

    <Dialog v-model:open="updateWebLinkModal.visible">
        <DialogContent>
            <DialogHeader>
                <DialogTitle>Update web link</DialogTitle>
                <DialogDescription
                    >Change the URL or display label.</DialogDescription
                >
            </DialogHeader>
            <div class="flex flex-col gap-4 py-2">
                <div class="flex flex-col gap-2">
                    <Label>URL</Label>
                    <Input
                        v-model="updateWebLinkModal.href"
                        placeholder="https://..."
                        @keydown="handleWebLinkKeydown"
                    />
                </div>
                <div class="flex flex-col gap-2">
                    <Label>Display label</Label>
                    <Input
                        v-model="updateWebLinkModal.label"
                        placeholder="Optional display text"
                        @keydown="handleWebLinkKeydown"
                    />
                </div>
            </div>
            <DialogFooter>
                <Button
                    variant="outline"
                    @click="updateWebLinkModal.visible = false"
                    >Cancel</Button
                >
                <Button :disabled="!isValidUrl" @click="saveUpdatedWebLink"
                    >Save</Button
                >
            </DialogFooter>
        </DialogContent>
    </Dialog>
</template>

<style>
.page-editor-list {
    list-style: none;
    padding-left: 1.5em;
}

.page-editor-list .page-editor-list {
    margin-top: 0.25em;
}

.page-editor-list li {
    position: relative;
    margin-bottom: 0.125em;
    border-radius: 3px;
    padding: 1px 4px;
}

.page-editor-list li::marker {
    content: none;
}

.node-collapse-marker {
    content: '';
    position: absolute;
    left: calc(-1em - 11.5px);
    top: calc(0.65em - 11.5px);
    width: 28px;
    height: 28px;
    border-radius: 9999px;
    background: transparent;
    pointer-events: none;
}

.node-collapse-marker::before {
    content: '';
    position: absolute;
    left: 11.5px;
    top: 11.5px;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: var(--muted-foreground);
}

.node-collapse-marker.is-collapsible {
    cursor: pointer;
    pointer-events: auto;
}

.node-collapse-marker.is-collapsible:hover {
    background: var(--muted);
}

.page-editor-list li.is-collapsed > .page-editor-list {
    display: none;
}

.node-collapse-marker.is-collapsed::before {
    left: 12px;
    top: 9.5px;
    width: 0;
    height: 0;
    border-top: 5px solid transparent;
    border-bottom: 5px solid transparent;
    border-left: 7px solid var(--muted-foreground);
    border-radius: 0;
    background: transparent;
}

.page-editor-list li.active-line > p,
.page-editor-list li.active-line > h1,
.page-editor-list li.active-line > h2,
.page-editor-list li.active-line > h3,
.page-editor-list li.active-line > pre,
.page-editor-list li.active-line > blockquote {
    background: rgba(128, 128, 128, 0.08);
    border-radius: 3px;
}

.page-editor-list li.selected-line > p,
.page-editor-list li.selected-line > h1,
.page-editor-list li.selected-line > h2,
.page-editor-list li.selected-line > h3,
.page-editor-list li.selected-line > pre,
.page-editor-list li.selected-line > blockquote {
    background: rgba(128, 128, 128, 0.15);
    border-radius: 3px;
}

.page-editor-list li.raw-node-editing > p,
.page-editor-list li.raw-node-editing > h1,
.page-editor-list li.raw-node-editing > h2,
.page-editor-list li.raw-node-editing > h3,
.page-editor-list li.raw-node-editing > pre,
.page-editor-list li.raw-node-editing > blockquote,
.page-editor-list li.raw-node-editing > hr {
    display: none;
}

.raw-node-editor-widget {
    display: block;
    width: 100%;
}

.raw-node-editor-source {
    display: block;
    box-sizing: border-box;
    width: 100%;
    min-height: 1.625em;
    overflow: hidden;
    resize: none;
    border: 0;
    border-radius: 3px;
    outline: 0;
    background: rgba(128, 128, 128, 0.08);
    color: inherit;
    padding: 0 0.25em;
    font-family:
        'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace,
        SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: inherit;
    line-height: 1.625;
}

.page-editor-list li p {
    margin: 0;
}

.ProseMirror {
    font-size: 0.875rem;
    line-height: 1.625;
}

.ProseMirror:focus {
    outline: none;
}

.ProseMirror h1 {
    font-size: 1.5em;
    font-weight: 700;
    margin: 0.5em 0 0.25em;
}

.ProseMirror h2 {
    font-size: 1.25em;
    font-weight: 600;
    margin: 0.5em 0 0.25em;
}

.ProseMirror h3 {
    font-size: 1.1em;
    font-weight: 600;
    margin: 0.5em 0 0.25em;
}

.ProseMirror hr {
    border: none;
    border-top: 1px solid rgba(128, 128, 128, 0.3);
    margin: 0.75em 0;
}

.ProseMirror hr.ProseMirror-selectednode {
    position: relative;
    border-top-color: var(--link);
    outline: 2px solid var(--link);
    outline-offset: 2px;
}

.ProseMirror hr.ProseMirror-selectednode::after {
    content: '';
    position: absolute;
    top: -0.55em;
    right: 0;
    height: 1.1em;
    border-right: 1px solid var(--foreground);
    animation: ProseMirror-cursor-blink 1.1s steps(2, start) infinite;
}

.ProseMirror blockquote {
    border-left: 3px solid rgba(128, 128, 128, 0.3);
    padding-left: 0.75em;
    color: rgba(128, 128, 128, 0.8);
}

.ProseMirror code {
    background: rgba(128, 128, 128, 0.15);
    border-radius: 3px;
    padding: 0.15em 0.3em;
    font-size: 0.9em;
    font-family:
        'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace,
        SFMono-Regular, Menlo, Monaco, Consolas, monospace;
}

.ProseMirror pre {
    background: var(--muted);
    border-radius: 6px;
    padding: 0.75em 1em;
    margin: 0.5em 0;
    overflow-x: auto;
}

.page-editor-list li.active-line > pre {
    background: var(--muted);
}

.page-editor-list li.selected-line > pre {
    background: color-mix(in srgb, var(--muted) 80%, var(--link));
}

.ProseMirror pre code {
    background: none;
    padding: 0;
    border-radius: 0;
    font-size: 0.85em;
}

.ProseMirror .hljs-comment,
.ProseMirror .hljs-quote {
    color: var(--syntax-comment);
    font-style: italic;
}

.ProseMirror .hljs-keyword,
.ProseMirror .hljs-selector-tag,
.ProseMirror .hljs-literal,
.ProseMirror .hljs-section,
.ProseMirror .hljs-link {
    color: var(--syntax-keyword);
}

.ProseMirror .hljs-string,
.ProseMirror .hljs-doctag,
.ProseMirror .hljs-regexp,
.ProseMirror .hljs-template-tag,
.ProseMirror .hljs-template-variable {
    color: var(--syntax-string);
}

.ProseMirror .hljs-number,
.ProseMirror .hljs-symbol,
.ProseMirror .hljs-bullet {
    color: var(--syntax-number);
}

.ProseMirror .hljs-title,
.ProseMirror .hljs-title.function_,
.ProseMirror .hljs-selector-id,
.ProseMirror .hljs-selector-class {
    color: var(--syntax-title);
}

.ProseMirror .hljs-variable,
.ProseMirror .hljs-attr,
.ProseMirror .hljs-attribute {
    color: var(--syntax-variable);
}

.ProseMirror .hljs-type,
.ProseMirror .hljs-built_in,
.ProseMirror .hljs-title.class_ {
    color: var(--syntax-type);
}

.ProseMirror .hljs-meta,
.ProseMirror .hljs-meta .hljs-keyword,
.ProseMirror .hljs-meta .hljs-string {
    color: var(--syntax-meta);
}

.ProseMirror .hljs-emphasis {
    font-style: italic;
}

.ProseMirror .hljs-strong {
    font-weight: 700;
}

.wiki-link,
[data-page-id] {
    cursor: pointer;
    border-radius: 3px;
    padding: 1px 2px;
}

@media (hover: none) and (pointer: coarse) {
    [data-page-id],
    [data-web-link] {
        -webkit-user-select: none;
        user-select: none;
        -webkit-touch-callout: none;
    }
}

.wiki-link-bracket {
    opacity: 0.4;
}

.wiki-link-label {
    color: var(--link);
    text-decoration: underline;
    text-underline-offset: 2px;
    font-weight: 500;
}

.wiki-link.ProseMirror-selectednode,
[data-page-id].ProseMirror-selectednode,
.web-link.ProseMirror-selectednode {
    outline: 2px solid var(--link);
    outline-offset: 1px;
    background: rgba(96, 165, 250, 0.1);
}

/* File node styles */
.file-node {
    margin: 0.5em 0;
    border-radius: 6px;
    overflow: hidden;
    position: relative;
}

.file-node-menu-btn {
    position: absolute;
    top: 8px;
    right: 8px;
    width: 28px;
    height: 28px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(0, 0, 0, 0.6);
    color: white;
    border: none;
    border-radius: 6px;
    font-size: 16px;
    letter-spacing: 1px;
    opacity: 0;
    cursor: pointer;
    z-index: 1;
}

.file-node:hover .file-node-menu-btn {
    opacity: 1;
}

@media (hover: none) {
    .file-node .file-node-menu-btn {
        opacity: 0.85;
    }
}

.file-node-menu-btn:hover {
    background: rgba(0, 0, 0, 0.8);
}

.file-node-image img {
    max-width: 100%;
    height: auto;
    border-radius: 6px;
}

.file-node-video video {
    max-width: 100%;
    height: auto;
    border-radius: 6px;
}

.file-node-file {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    background: rgba(128, 128, 128, 0.1);
    cursor: pointer;
}

.file-node-file:hover {
    background: rgba(128, 128, 128, 0.15);
}

.file-node-icon {
    font-size: 1.2em;
}

.file-node-name {
    font-weight: 500;
    font-size: 0.875rem;
}

.file-node-size {
    color: rgba(128, 128, 128, 0.7);
    font-size: 0.75rem;
}

.file-node.ProseMirror-selectednode {
    outline: 2px solid var(--link);
    outline-offset: 1px;
}

.web-link {
    color: var(--link);
    text-decoration: underline;
    text-underline-offset: 2px;
    cursor: pointer;
    border-radius: 3px;
    padding: 1px 2px;
}

/* Checkbox control rendered as an editor widget. */
.node-checkbox {
    position: relative;
    z-index: 1;
    float: left;
    display: flex;
    width: 14px;
    height: 14px;
    align-items: center;
    justify-content: center;
    margin-right: 6px;
    margin-top: 3px;
    border: 1.5px solid rgba(128, 128, 128, 0.5);
    border-radius: 3px;
    cursor: pointer;
    user-select: none;
}

@media (pointer: coarse) {
    .node-checkbox::after {
        content: '';
        position: absolute;
        top: -8px;
        right: -6px;
        bottom: -8px;
        left: -10px;
    }
}

.node-checkbox.is-checked {
    background: var(--link);
    border-color: var(--link);
    color: var(--background);
    font-size: 11px;
    font-weight: 900;
    line-height: 1;
}

.node-checkbox.is-checked::before {
    content: '';
    width: 4px;
    height: 7px;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    transform: translateY(-1px) rotate(45deg);
}

.page-editor-list li[data-checked='true'] > p,
.page-editor-list li[data-checked='true'] > h1,
.page-editor-list li[data-checked='true'] > h2,
.page-editor-list li[data-checked='true'] > h3 {
    opacity: 0.5;
}
</style>
