import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { describe, expect, it } from 'vitest';
import { splitParentIntoFirstChildTransaction } from './splitParentWithChildren';

const schema = new Schema({
    nodes: {
        doc: { content: 'bulletList' },
        bulletList: { content: 'listItem+' },
        listItem: {
            content: 'paragraph bulletList?',
            attrs: { blockId: { default: null } },
        },
        paragraph: { content: 'text*' },
        text: {},
    },
});

const n = schema.nodes;
const p = (text?: string) =>
    n.paragraph.create(null, text ? [schema.text(text)] : []);
const li = (
    blockId: string,
    text: string,
    children?: ReturnType<typeof n.listItem.create>[],
) =>
    n.listItem.create(
        { blockId },
        children && children.length > 0
            ? [p(text), n.bulletList.create(null, children)]
            : [p(text)],
    );

function stateWithCursorAt(
    doc: ReturnType<typeof n.doc.create>,
    pos: number,
): EditorState {
    return EditorState.create({
        doc,
        selection: TextSelection.create(doc, pos),
    });
}

describe('splitParentIntoFirstChildTransaction', () => {
    it('inserts an empty first child when pressing Enter at the end of an expanded parent', () => {
        const doc = n.doc.create(null, [
            n.bulletList.create(null, [
                li('parent', 'Parent', [
                    li('child-1', 'First child'),
                    li('child-2', 'Second child'),
                ]),
            ]),
        ]);

        // doc(0) > bulletList(1) > listItem(2) > paragraph(3) > "Parent"(3..9)
        const state = stateWithCursorAt(doc, 9);
        const tr = splitParentIntoFirstChildTransaction(state, () => false);

        expect(tr).not.toBeNull();
        const next = state.apply(tr!);
        const parent = next.doc.firstChild!.firstChild!;
        const childList = parent.lastChild!;

        expect(parent.firstChild!.textContent).toBe('Parent');
        expect(childList.childCount).toBe(3);
        expect(childList.child(0).firstChild!.textContent).toBe('');
        expect(childList.child(1).firstChild!.textContent).toBe('First child');
        expect(childList.child(2).firstChild!.textContent).toBe('Second child');
        expect(next.selection.$from.parent.textContent).toBe('');
    });

    it('moves trailing text into the new first child when splitting mid-line', () => {
        const doc = n.doc.create(null, [
            n.bulletList.create(null, [
                li('parent', 'Parent', [li('child-1', 'First child')]),
            ]),
        ]);

        // Cursor after "Par" (3 + 3 = 6)
        const state = stateWithCursorAt(doc, 6);
        const tr = splitParentIntoFirstChildTransaction(state, () => false);

        expect(tr).not.toBeNull();
        const next = state.apply(tr!);
        const parent = next.doc.firstChild!.firstChild!;
        const childList = parent.lastChild!;

        expect(parent.firstChild!.textContent).toBe('Par');
        expect(childList.childCount).toBe(2);
        expect(childList.child(0).firstChild!.textContent).toBe('ent');
        expect(childList.child(1).firstChild!.textContent).toBe('First child');
    });

    it('returns null when the parent is collapsed', () => {
        const doc = n.doc.create(null, [
            n.bulletList.create(null, [
                li('parent', 'Parent', [li('child-1', 'First child')]),
            ]),
        ]);

        const state = stateWithCursorAt(doc, 9);
        const tr = splitParentIntoFirstChildTransaction(
            state,
            (id) => id === 'parent',
        );

        expect(tr).toBeNull();
    });

    it('returns null at the start of a non-empty parent so a sibling can be inserted above', () => {
        const doc = n.doc.create(null, [
            n.bulletList.create(null, [
                li('parent', 'Parent', [li('child-1', 'First child')]),
            ]),
        ]);

        const state = stateWithCursorAt(doc, 3);
        const tr = splitParentIntoFirstChildTransaction(state, () => false);

        expect(tr).toBeNull();
    });
});
