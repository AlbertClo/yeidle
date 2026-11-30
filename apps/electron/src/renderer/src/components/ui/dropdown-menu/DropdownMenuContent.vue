<script setup lang="ts">
import type {
    DropdownMenuContentEmits,
    DropdownMenuContentProps,
} from 'reka-ui';
import type { HTMLAttributes } from 'vue';
import { reactiveOmit } from '@vueuse/core';
import {
    DropdownMenuContent,
    DropdownMenuPortal,
    useForwardPropsEmits,
} from 'reka-ui';
import { cn } from '@/lib/utils';

defineOptions({
    inheritAttrs: false,
});

const props = withDefaults(
    defineProps<
        DropdownMenuContentProps & { class?: HTMLAttributes['class'] }
    >(),
    {
        sideOffset: 4,
    },
);
const emits = defineEmits<DropdownMenuContentEmits>();

const delegatedProps = reactiveOmit(props, 'class');

const forwarded = useForwardPropsEmits(delegatedProps, emits);

function handleCloseAutoFocus(event: Event) {
    if (
        typeof window !== 'undefined' &&
        (window.innerWidth < 640 ||
            window.matchMedia('(pointer: coarse)').matches)
    ) {
        event.preventDefault();
    }
}
</script>

<template>
    <DropdownMenuPortal>
        <DropdownMenuContent
            data-slot="dropdown-menu-content"
            v-bind="{ ...$attrs, ...forwarded }"
            :class="
                cn(
                    'z-50 max-h-(--reka-dropdown-menu-content-available-height) min-w-[8rem] origin-(--reka-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md',
                    props.class,
                )
            "
            @close-auto-focus="handleCloseAutoFocus"
        >
            <slot />
        </DropdownMenuContent>
    </DropdownMenuPortal>
</template>
