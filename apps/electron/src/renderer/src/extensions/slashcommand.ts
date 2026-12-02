import { Extension } from '@tiptap/core';
import { PluginKey } from '@tiptap/pm/state';
import { type SuggestionOptions } from '@tiptap/suggestion';
import Suggestion from '@tiptap/suggestion';
import { VueRenderer } from '@tiptap/vue-3';
import tippy, { type Instance } from 'tippy.js';
import { Calendar, CalendarDays, Clock, Upload } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import SlashCommandSuggestion from '@/components/SlashCommandSuggestion.vue';
import type { SlashCommandItem } from '@/components/SlashCommandSuggestion.vue';
import { adjacentDate, ensureDailyNote, localDateString } from '@/dailyNotes';
import { uploadFile } from '@/extensions/filenode';
import {
    insertMediaAsSiblingNodes,
    selectedListItemId,
} from '@/extensions/mediaInsertion';
import type { UploadedMedia } from '@/extensions/mediaInsertion';
import { pickDate } from '@/ui/datePicker';

const COMMANDS: SlashCommandItem[] = [
    {
        id: 'date',
        label: 'Date Picker',
        icon: Calendar,
        action: 'date',
        keywords: ['date', 'calendar'],
    },
    {
        id: 'today',
        label: 'Today',
        icon: CalendarDays,
        action: 'today',
        keywords: ['today', 'date'],
    },
    {
        id: 'tomorrow',
        label: 'Tomorrow',
        icon: CalendarDays,
        action: 'tomorrow',
        keywords: ['tomorrow', 'date'],
    },
    {
        id: 'yesterday',
        label: 'Yesterday',
        icon: CalendarDays,
        action: 'yesterday',
        keywords: ['yesterday', 'date'],
    },
    {
        id: 'timestamp',
        label: 'Timestamp',
        icon: Clock,
        action: 'timestamp',
        keywords: ['timestamp', 'datetime', 'now', 'time', 'date'],
    },
    {
        id: 'time',
        label: 'Current Time',
        icon: Clock,
        action: 'time',
        keywords: ['time', 'current', 'now', 'clock'],
    },
    {
        id: 'upload',
        label: 'Upload file',
        icon: Upload,
        action: 'upload',
        keywords: ['upload', 'file', 'image'],
    },
];

function localTimeString(now: Date = new Date()): string {
    const pad = (n: number) => String(n).padStart(2, '0');

    return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

async function insertDailyNoteLink(
    editor: any,
    insertPos: number,
    date: string,
    suffix = '',
): Promise<void> {
    try {
        const page = await ensureDailyNote(date);
        const pos = Math.min(insertPos, editor.state.doc.content.size);

        editor
            .chain()
            .focus(pos)
            .insertContent([
                {
                    type: 'mention',
                    attrs: { id: page.id, label: page.title },
                },
                { type: 'text', text: suffix ? ` ${suffix} ` : ' ' },
            ])
            .run();
    } catch {
        toast.error('Could not insert the daily note link.');
    }
}

export const SlashCommand = Extension.create({
    name: 'slashCommand',

    addOptions() {
        return {
            suggestion: {
                char: '/',
                startOfLine: false,
                items: ({ query }: { query: string }) => {
                    const normalized = query.trim().toLowerCase();

                    if (!normalized) {
                        return COMMANDS;
                    }

                    return COMMANDS.filter(
                        (item) =>
                            item.label.toLowerCase().includes(normalized) ||
                            item.keywords?.some((keyword) =>
                                keyword.includes(normalized),
                            ),
                    );
                },
                render: () => {
                    let component: VueRenderer;
                    let popup: Instance[];

                    return {
                        onStart: (props: any) => {
                            component = new VueRenderer(
                                SlashCommandSuggestion,
                                {
                                    props,
                                    editor: props.editor,
                                },
                            );

                            if (!props.clientRect) return;

                            popup = tippy('body', {
                                getReferenceClientRect:
                                    props.clientRect as () => DOMRect,
                                appendTo: () => document.body,
                                content: component.element as HTMLElement,
                                showOnCreate: true,
                                interactive: true,
                                trigger: 'manual',
                                placement: 'bottom-start',
                            });
                        },
                        onUpdate: (props: any) => {
                            component.updateProps(props);
                            if (props.clientRect) {
                                popup?.[0]?.setProps({
                                    getReferenceClientRect:
                                        props.clientRect as () => DOMRect,
                                });
                            }
                        },
                        onKeyDown: (props: any) => {
                            if (props.event.key === 'Escape') {
                                popup?.[0]?.hide();
                                return true;
                            }
                            return (
                                component.ref?.onKeyDown(props.event) ?? false
                            );
                        },
                        onExit: () => {
                            popup?.[0]?.destroy();
                            component.destroy();
                        },
                    };
                },
                command: ({ editor, range, props: item }: any) => {
                    const insertPos = range.from;
                    // Delete the /command text
                    editor.chain().focus().deleteRange(range).run();

                    if (item.action === 'today') {
                        void insertDailyNoteLink(
                            editor,
                            insertPos,
                            localDateString(),
                        );

                        return;
                    }

                    if (item.action === 'tomorrow') {
                        void insertDailyNoteLink(
                            editor,
                            insertPos,
                            adjacentDate(localDateString(), 1),
                        );

                        return;
                    }

                    if (item.action === 'yesterday') {
                        void insertDailyNoteLink(
                            editor,
                            insertPos,
                            adjacentDate(localDateString(), -1),
                        );

                        return;
                    }

                    if (item.action === 'timestamp') {
                        const now = new Date();
                        void insertDailyNoteLink(
                            editor,
                            insertPos,
                            localDateString(now),
                            localTimeString(now),
                        );

                        return;
                    }

                    if (item.action === 'time') {
                        const pos = Math.min(
                            insertPos,
                            editor.state.doc.content.size,
                        );
                        editor
                            .chain()
                            .focus(pos)
                            .insertContent(`${localTimeString()} `)
                            .run();

                        return;
                    }

                    if (item.action === 'date') {
                        void pickDate().then((date) => {
                            if (date) {
                                void insertDailyNoteLink(
                                    editor,
                                    insertPos,
                                    date,
                                );
                            } else {
                                const pos = Math.min(
                                    insertPos,
                                    editor.state.doc.content.size,
                                );
                                editor.chain().focus(pos).run();
                            }
                        });

                        return;
                    }

                    if (item.action === 'upload') {
                        const anchorBlockId = selectedListItemId(editor);
                        const input = document.createElement('input');
                        input.type = 'file';
                        input.multiple = true;
                        input.onchange = async () => {
                            const files = Array.from(input.files ?? []);

                            if (!anchorBlockId || files.length === 0) {
                                return;
                            }

                            const uploads = await Promise.all(
                                files.map((file) => uploadFile(file)),
                            );
                            const mediaItems = uploads.filter(
                                (media): media is UploadedMedia =>
                                    media !== null,
                            );

                            insertMediaAsSiblingNodes(
                                editor,
                                anchorBlockId,
                                mediaItems,
                            );
                        };
                        input.click();
                    }
                },
            } satisfies Omit<SuggestionOptions<SlashCommandItem>, 'editor'>,
        };
    },

    addProseMirrorPlugins() {
        return [
            Suggestion({
                pluginKey: new PluginKey('slashCommand'),
                editor: this.editor,
                ...this.options.suggestion,
            }),
        ];
    },
});
