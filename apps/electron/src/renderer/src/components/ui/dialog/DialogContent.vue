<script setup lang="ts">
import type { DialogContentEmits, DialogContentProps } from "reka-ui"
import type { HTMLAttributes } from "vue"
import { X } from "lucide-vue-next"
import { reactiveOmit } from "@vueuse/core"
import {
  DialogClose,
  DialogContent,
  DialogPortal,
  useForwardPropsEmits,
} from "reka-ui"
import { cn } from "@/lib/utils"
import DialogOverlay from "./DialogOverlay.vue"

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(defineProps<DialogContentProps & { class?: HTMLAttributes["class"], showCloseButton?: boolean }>(), {
  showCloseButton: true,
})
const emits = defineEmits<DialogContentEmits>()

const delegatedProps = reactiveOmit(props, "class")

const forwarded = useForwardPropsEmits(delegatedProps, emits)
</script>

<template>
  <DialogPortal>
    <DialogOverlay />
    <DialogContent
      data-slot="dialog-content"
      v-bind="{ ...$attrs, ...forwarded }"
      :class="
        cn(
          'bg-background fixed inset-0 z-50 flex flex-col gap-4 overflow-y-auto px-6 pt-[calc(1.5rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] pb-[calc(2.5rem+var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px)))] sm:inset-auto sm:top-[50%] sm:left-[50%] sm:grid sm:h-auto sm:max-h-[85svh] sm:w-full sm:max-w-lg sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg sm:border sm:p-6 sm:shadow-lg',
          props.class,
        )"
    >
      <slot />

      <DialogClose
        v-if="showCloseButton"
        data-slot="dialog-close"
        class="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground absolute top-[calc(0.75rem+var(--safe-area-inset-top,env(safe-area-inset-top,0px)))] right-3 z-10 rounded-xs p-1.5 opacity-70 hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none sm:top-2 sm:right-2 sm:p-0 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4"
      >
        <X />
        <span class="sr-only">Close</span>
      </DialogClose>

      <div
        aria-hidden="true"
        class="pointer-events-none fixed inset-x-0 bottom-0 z-10 sm:hidden"
        :style="{
          height: 'calc(var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)) + 2rem)',
          background:
            'linear-gradient(to bottom, transparent 0%, var(--background) 2rem, var(--background) 100%)',
        }"
      />
    </DialogContent>
  </DialogPortal>
</template>
