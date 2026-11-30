import { Fragment, Schema, Slice } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { serializeSliceToMarkdown } from './clipboardMarkdown';

const schema = new Schema({
    nodes: {
        doc: { content: 'bulletList' },
        bulletList: { content: 'listItem+' },
        listItem: {
            content: 'block+ bulletList?',
            attrs: { checked: { default: null } },
        },
        paragraph: {
            group: 'block',
            content: 'inline*',
        },
        heading: {
            group: 'block',
            content: 'inline*',
            attrs: { level: { default: 1 } },
        },
        codeBlock: {
            group: 'block',
            content: 'text*',
            attrs: { language: { default: null } },
        },
        blockquote: {
            group: 'block',
            content: 'paragraph+',
        },
        horizontalRule: {
            group: 'block',
        },
        fileNode: {
            group: 'block',
            atom: true,
            attrs: { originalName: { default: 'File' } },
        },
        blockEmbed: {
            group: 'block',
            atom: true,
            attrs: { targetUid: { default: '' }, fallback: { default: null } },
        },
        text: { group: 'inline' },
        hardBreak: { group: 'inline', inline: true },
        mention: {
            group: 'inline',
            inline: true,
            atom: true,
            attrs: { id: { default: '' }, label: { default: null } },
        },
        webLink: {
            group: 'inline',
            inline: true,
            atom: true,
            attrs: { href: { default: '' }, label: { default: null } },
        },
        blockReference: {
            group: 'inline',
            inline: true,
            atom: true,
            attrs: { targetUid: { default: '' }, fallback: { default: null } },
        },
    },
    marks: {
        bold: {},
        italic: {},
        strike: {},
        code: {},
        highlight: {},
    },
});

const n = schema.nodes;
const m = schema.marks;

const p = (text?: string) =>
    n.paragraph.create(null, text ? [schema.text(text)] : []);
const li = (
    checked: boolean | null,
    ...children: ReturnType<typeof n.paragraph.create>[]
) => n.listItem.create({ checked }, children);
const ul = (...items: ReturnType<typeof n.listItem.create>[]) =>
    n.bulletList.create(null, items);

describe('serializeSliceToMarkdown', () => {
    it('serializes nested bullets and checkboxes without extra blank lines', () => {
        const list = ul(
            li(null, p('Desktop')),
            li(false, p('if side menu is closed it should stay closed.')),
            li(
                false,
                p('Fix copying and pasting from Yeidle.'),
                ul(li(null, p('When copying, avoid extra whitespace.'))),
            ),
            li(
                true,
                p('Top bar should be responsive.'),
                ul(
                    li(
                        null,
                        p('Breadcrumbs wrap.'),
                        ul(li(null, p('Fade overflow on edge.'))),
                    ),
                ),
            ),
        );

        const slice = new Slice(Fragment.from(list), 2, 2);

        expect(serializeSliceToMarkdown(slice)).toBe(
            [
                '- Desktop',
                '- [ ] if side menu is closed it should stay closed.',
                '- [ ] Fix copying and pasting from Yeidle.',
                '  - When copying, avoid extra whitespace.',
                '- [x] Top bar should be responsive.',
                '  - Breadcrumbs wrap.',
                '    - Fade overflow on edge.',
            ].join('\n'),
        );
    });

    it('copies inline text without a bullet when selecting inside a single paragraph', () => {
        const para = n.paragraph.create(null, [
            schema.text('hello '),
            schema.text('bold', [m.bold.create()]),
            schema.text(' and '),
            schema.text('code', [m.code.create()]),
        ]);
        const slice = new Slice(Fragment.from(ul(li(null, para))), 3, 3);

        expect(serializeSliceToMarkdown(slice)).toBe(
            'hello **bold** and `code`',
        );
    });

    it('unwraps empty shell listItems created by open slices from nested items', () => {
        const nested = ul(
            n.listItem.create({ checked: null }, [
                ul(li(null, p('Child A')), li(null, p('Child B'))),
            ]),
        );
        const slice = new Slice(Fragment.from(nested), 4, 2);

        expect(serializeSliceToMarkdown(slice)).toBe('- Child A\n- Child B');
    });

    it('serializes mentions, web links, block refs, headings, code blocks, and quotes', () => {
        const richPara = n.paragraph.create(null, [
            schema.text('See '),
            n.mention.create({ id: 'page-1', label: 'Daily Notes' }),
            schema.text(' and '),
            n.webLink.create({ href: 'https://yeidle.com', label: 'Yeidle' }),
            schema.text(' '),
            n.blockReference.create({ targetUid: 'abc123' }),
        ]);

        const list = ul(
            li(null, n.heading.create({ level: 2 }, [schema.text('Section')])),
            li(null, richPara),
            li(
                null,
                n.codeBlock.create({ language: 'ts' }, [
                    schema.text('const x = 1;\nconst y = 2;'),
                ]),
            ),
            li(null, n.blockquote.create(null, [p('Quoted text')])),
            li(null, n.horizontalRule.create()),
        );

        const slice = new Slice(Fragment.from(list), 0, 0);

        expect(serializeSliceToMarkdown(slice)).toBe(
            [
                '- ## Section',
                '- See [[Daily Notes]] and [Yeidle](https://yeidle.com) ((abc123))',
                '- ```ts',
                '  const x = 1;',
                '  const y = 2;',
                '  ```',
                '- > Quoted text',
                '- ---',
            ].join('\n'),
        );
    });
});
