import { Schema } from '@tiptap/pm/model';
import { describe, expect, it } from 'vitest';
import { looksLikeMarkdown, parseMarkdownToListItems } from './pasteMarkdown';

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
        text: { group: 'inline' },
        webLink: {
            group: 'inline',
            inline: true,
            atom: true,
            attrs: { href: { default: '' }, label: { default: null } },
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

describe('pasteMarkdown', () => {
    it('detects markdown vs plain single-line text', () => {
        expect(looksLikeMarkdown('just plain words')).toBe(false);
        expect(looksLikeMarkdown('hello **bold** world')).toBe(true);
        expect(looksLikeMarkdown('### Heading')).toBe(true);
        expect(looksLikeMarkdown('line 1\nline 2')).toBe(true);
    });

    it('parses headings, nested bullets, links, bold, code, and horizontal rules', () => {
        const md = [
            '### 1. Transactional vs. Marketing Emails',
            'The distinction is about **intent** and `SMTP`.',
            '* **Transactional**: 1-to-1 emails with [config/mail.php](file:///home/albert/config/mail.php)',
            '  * **Bounce & complaint webhooks**: mandatory',
            '---',
            '#### Option A: Resend',
            '- [ ] Set up domain',
            '- [x] Install SDK',
        ].join('\n');

        const items = parseMarkdownToListItems(md, schema);
        expect(items).toHaveLength(7);

        // 1. Heading level 3
        expect(items[0].firstChild?.type.name).toBe('heading');
        expect(items[0].firstChild?.attrs.level).toBe(3);
        expect(items[0].firstChild?.textContent).toBe(
            '1. Transactional vs. Marketing Emails',
        );

        // 2. Paragraph with bold and inline code
        expect(items[1].firstChild?.type.name).toBe('paragraph');
        const pJson = items[1].firstChild?.toJSON();
        expect(pJson.content).toEqual([
            { type: 'text', text: 'The distinction is about ' },
            { type: 'text', text: 'intent', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' and ' },
            { type: 'text', text: 'SMTP', marks: [{ type: 'code' }] },
            { type: 'text', text: '.' },
        ]);

        // 3. Bullet with webLink and nested child bullet
        expect(items[2].childCount).toBe(2); // paragraph + nested bulletList
        const nested = items[2].lastChild!;
        expect(nested.type.name).toBe('bulletList');
        expect(nested.firstChild?.firstChild?.textContent).toBe(
            'Bounce & complaint webhooks: mandatory',
        );

        // 4. Horizontal rule
        expect(items[3].firstChild?.type.name).toBe('horizontalRule');

        // 5. #### clamped to heading level 3
        expect(items[4].firstChild?.type.name).toBe('heading');
        expect(items[4].firstChild?.attrs.level).toBe(3);

        // 6 & 7. Checkboxes
        expect(items[5].attrs.checked).toBe(false);
        expect(items[5].firstChild?.textContent).toBe('Set up domain');
        expect(items[6].attrs.checked).toBe(true);
        expect(items[6].firstChild?.textContent).toBe('Install SDK');
    });

    it('parses fenced code blocks and blockquotes', () => {
        const md = ['```ts', 'const x = 1;', '```', '> Quoted line'].join('\n');

        const items = parseMarkdownToListItems(md, schema);
        expect(items).toHaveLength(2);
        expect(items[0].firstChild?.type.name).toBe('codeBlock');
        expect(items[0].firstChild?.attrs.language).toBe('ts');
        expect(items[0].firstChild?.textContent).toBe('const x = 1;');
        expect(items[1].firstChild?.type.name).toBe('blockquote');
        expect(items[1].firstChild?.textContent).toBe('Quoted line');
    });
});
