import type { EditorState, Transaction } from '@tiptap/pm/state';
import { TextSelection } from '@tiptap/pm/state';

/**
 * When pressing Enter inside a list item that has an expanded child bulletList,
 * insert a new first child above the existing first child (like Roam / Workflowy)
 * instead of creating a sibling below the parent.
 *
 * Returns null if the default Enter behavior should run instead.
 */
export function splitParentIntoFirstChildTransaction(
    state: EditorState,
    isCollapsed: (blockId: string | null) => boolean,
): Transaction | null {
    const { selection, schema } = state;

    if (!(selection instanceof TextSelection)) {
        return null;
    }

    const { $from } = selection;
    const listItemType = schema.nodes.listItem;
    const bulletListType = schema.nodes.bulletList;
    const paragraphType = schema.nodes.paragraph;

    if (!listItemType || !bulletListType || !paragraphType) {
        return null;
    }

    let listItemDepth = -1;

    for (let d = $from.depth; d >= 0; d--) {
        if ($from.node(d).type === listItemType) {
            listItemDepth = d;
            break;
        }
    }

    if (listItemDepth < 0) {
        return null;
    }

    const listItem = $from.node(listItemDepth);
    const lastChild = listItem.lastChild;

    if (
        !lastChild ||
        lastChild.type !== bulletListType ||
        lastChild.childCount === 0
    ) {
        return null;
    }

    const blockId =
        typeof listItem.attrs.blockId === 'string'
            ? listItem.attrs.blockId
            : null;

    if (isCollapsed(blockId)) {
        return null;
    }

    // Only intercept when cursor is in the block immediately preceding the nested bulletList.
    const blockIndexInItem = $from.index(listItemDepth);

    if (blockIndexInItem !== listItem.childCount - 2) {
        return null;
    }

    // At the very start of a non-empty first block, keep default Enter behavior
    // (inserts an empty sibling above the parent, preserving parent + children).
    if (
        selection.empty &&
        $from.parentOffset === 0 &&
        $from.parent.content.size > 0 &&
        blockIndexInItem === 0
    ) {
        return null;
    }

    const nestedListPos = $from.end(listItemDepth) - lastChild.nodeSize;
    const tr = state.tr;

    if (!selection.empty) {
        tr.deleteSelection();
    }

    const $pos = tr.selection.$from;
    const trailing = $pos.parent.content.cut($pos.parentOffset);

    if (trailing.size > 0) {
        tr.delete($pos.pos, $pos.end());
    }

    const insertPos = tr.mapping.map(nestedListPos) + 1;
    const newChild = listItemType.create(null, [
        paragraphType.create(null, trailing),
    ]);

    tr.insert(insertPos, newChild);
    tr.setSelection(TextSelection.create(tr.doc, insertPos + 2));
    tr.scrollIntoView();

    return tr;
}
