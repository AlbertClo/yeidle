<script setup lang="ts">
import { isValidTimeString } from '@yeidle/core/reminders/recurrence';
import { Clock, X } from 'lucide-vue-next';
import { computed, ref, watch } from 'vue';
import { Button } from '@/components/ui/button';
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from '@/components/ui/popover';
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select';
import { cn } from '@/lib/utils';

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 12 }, (_, i) =>
    String(i * 5).padStart(2, '0'),
);
const PRESETS = ['08:00', '09:00', '12:00', '17:00', '20:00'];

const props = withDefaults(
    defineProps<{
        modelValue: string;
        placeholder?: string;
        id?: string;
        class?: string;
    }>(),
    {
        placeholder: 'Any time',
    },
);

const emit = defineEmits<{
    'update:modelValue': [value: string];
}>();

const open = ref(false);
const hour = ref('09');
const minute = ref('00');

const minuteOptions = computed(() => {
    if (MINUTES.includes(minute.value)) {
        return MINUTES;
    }

    return [...MINUTES, minute.value].sort();
});

watch(open, (isOpen) => {
    if (!isOpen) {
        return;
    }

    if (isValidTimeString(props.modelValue)) {
        const [h, m] = props.modelValue.split(':');
        hour.value = h;
        minute.value = m;
    } else {
        hour.value = '09';
        minute.value = '00';
    }
});

function commitTime(h: string, m: string): void {
    hour.value = h;
    minute.value = m;
    emit('update:modelValue', `${h}:${m}`);
}

function handleHourChange(val: unknown): void {
    if (typeof val === 'string') {
        commitTime(val, minute.value);
    }
}

function handleMinuteChange(val: unknown): void {
    if (typeof val === 'string') {
        commitTime(hour.value, val);
    }
}

function selectPreset(preset: string): void {
    const [h, m] = preset.split(':');
    commitTime(h, m);
    open.value = false;
}

function clearTime(): void {
    emit('update:modelValue', '');
    open.value = false;
}
</script>

<template>
    <Popover v-model:open="open">
        <PopoverTrigger as-child>
            <Button
                :id="id"
                type="button"
                variant="outline"
                :class="
                    cn(
                        'h-9 w-full justify-start text-left font-normal',
                        !modelValue && 'text-muted-foreground',
                        props.class,
                    )
                "
            >
                <Clock class="mr-2 h-4 w-4 shrink-0 opacity-70" />
                <span class="min-w-0 flex-1 truncate">
                    {{ modelValue || placeholder }}
                </span>
                <span
                    v-if="modelValue"
                    role="button"
                    tabindex="0"
                    aria-label="Clear time"
                    class="ml-1 rounded-sm p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                    @click.stop="clearTime"
                    @keydown.enter.stop.prevent="clearTime"
                >
                    <X class="h-3.5 w-3.5" />
                </span>
            </Button>
        </PopoverTrigger>
        <PopoverContent align="start" class="w-60 p-3">
            <div class="flex flex-col gap-3">
                <div class="flex items-center gap-2">
                    <Select
                        :model-value="hour"
                        @update:model-value="handleHourChange"
                    >
                        <SelectTrigger class="h-8 flex-1">
                            <SelectValue placeholder="HH" />
                        </SelectTrigger>
                        <SelectContent class="max-h-56">
                            <SelectItem v-for="h in HOURS" :key="h" :value="h">
                                {{ h }}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                    <span class="text-sm font-medium text-muted-foreground"
                        >:</span
                    >
                    <Select
                        :model-value="minute"
                        @update:model-value="handleMinuteChange"
                    >
                        <SelectTrigger class="h-8 flex-1">
                            <SelectValue placeholder="MM" />
                        </SelectTrigger>
                        <SelectContent class="max-h-56">
                            <SelectItem
                                v-for="m in minuteOptions"
                                :key="m"
                                :value="m"
                            >
                                {{ m }}
                            </SelectItem>
                        </SelectContent>
                    </Select>
                </div>

                <div class="flex flex-wrap gap-1.5">
                    <Button
                        v-for="preset in PRESETS"
                        :key="preset"
                        type="button"
                        size="sm"
                        :variant="
                            modelValue === preset ? 'default' : 'secondary'
                        "
                        class="h-7 px-2 text-xs tabular-nums"
                        @click="selectPreset(preset)"
                    >
                        {{ preset }}
                    </Button>
                </div>

                <div
                    class="flex items-center justify-between border-t border-border pt-2"
                >
                    <Button
                        v-if="modelValue"
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="h-7 px-2 text-xs text-muted-foreground"
                        @click="clearTime"
                    >
                        Clear
                    </Button>
                    <Button
                        type="button"
                        size="sm"
                        class="ml-auto h-7 px-2.5 text-xs"
                        @click="
                            commitTime(hour, minute);
                            open = false;
                        "
                    >
                        Done
                    </Button>
                </div>
            </div>
        </PopoverContent>
    </Popover>
</template>
