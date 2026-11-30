import { onBeforeUnmount, onMounted, ref } from 'vue';

const KEYBOARD_HEIGHT_THRESHOLD_PX = 120;

function currentViewportHeight(): number {
    if (typeof window === 'undefined') {
        return 0;
    }

    const visualHeight = window.visualViewport?.height;

    return visualHeight !== undefined
        ? Math.min(window.innerHeight, visualHeight)
        : window.innerHeight;
}

let lastWidth = 0;
let baselineHeight = 0;

/**
 * Tracks whether the mobile soft keyboard is currently open by comparing the
 * active viewport height against the baseline height for the current width.
 * Unlike focusin/focusout, this reliably detects keyboard dismissal via the
 * Android Back button or hide-keyboard key when the editor stays focused.
 */
export function useSoftKeyboard() {
    const keyboardOpen = ref(false);

    function update(): void {
        if (typeof window === 'undefined') {
            return;
        }

        const width = window.innerWidth;
        const height = currentViewportHeight();

        if (Math.abs(width - lastWidth) > 50 || baselineHeight === 0) {
            lastWidth = width;
            baselineHeight = height;
            keyboardOpen.value = false;

            return;
        }

        if (height > baselineHeight) {
            baselineHeight = height;
        }

        keyboardOpen.value =
            baselineHeight - height > KEYBOARD_HEIGHT_THRESHOLD_PX;
    }

    onMounted(() => {
        update();
        window.addEventListener('resize', update);
        window.visualViewport?.addEventListener('resize', update);
    });

    onBeforeUnmount(() => {
        window.removeEventListener('resize', update);
        window.visualViewport?.removeEventListener('resize', update);
    });

    return { keyboardOpen };
}
