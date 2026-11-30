<script setup lang="ts">
import type { DialogRootEmits, DialogRootProps } from "reka-ui"
import { useForwardPropsEmits } from "reka-ui"
import { reactiveOmit } from "@vueuse/core"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import Command from "./Command.vue"

const props = withDefaults(defineProps<DialogRootProps & {
  title?: string
  description?: string
  autoFocus?: boolean
}>(), {
  title: "Command Palette",
  description: "Search for a command to run...",
  autoFocus: true,
})
const emits = defineEmits<DialogRootEmits>()

const delegatedProps = reactiveOmit(props, "title", "description", "autoFocus")
const forwarded = useForwardPropsEmits(delegatedProps, emits)

function handleOpenAutoFocus(event: Event) {
  if (!props.autoFocus) {
    event.preventDefault()
  }
}
</script>

<template>
  <Dialog v-slot="slotProps" v-bind="forwarded">
    <DialogContent
      class="overflow-hidden px-0 pt-[var(--safe-area-inset-top,env(safe-area-inset-top,0px))] pb-[var(--safe-area-inset-bottom,env(safe-area-inset-bottom,0px))] sm:top-[20%] sm:translate-y-0 sm:p-0"
      @open-auto-focus="handleOpenAutoFocus"
    >
      <DialogHeader class="sr-only">
        <DialogTitle>{{ title }}</DialogTitle>
        <DialogDescription>{{ description }}</DialogDescription>
      </DialogHeader>
      <Command>
        <slot v-bind="slotProps" />
      </Command>
    </DialogContent>
  </Dialog>
</template>
