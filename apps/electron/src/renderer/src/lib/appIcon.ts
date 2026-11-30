import type { Theme } from '@/types/theme';
import { THEME_OPTIONS } from '@/types/theme';

const YEIDLE_MARK_PATH =
    'M2925 4272c-100-34-196-107-315-237-202-221-440-622-694-1172l-89-191-81-45c-68-38-243-117-260-117-2 0-21 51-42 113-89 269-221 480-359 572-87 57-156 77-250 72-99-4-175-39-239-107-173-185-157-504 35-713 148-162 317-226 566-214l123 6 9-37c6-20 22-88 37-151 33-144 45-171 88-209 67-59 157-52 217 15 31 36 138 248 271 538l64 140 116 80c537 368 1006 903 1119 1275 26 85 31 205 11 261-16 46-66 97-117 120-51 24-144 24-210 1zm150-196c13-19 14-32 5-70-37-167-230-443-503-719-136-138-333-318-369-338-16-9-17-7-7 18 44 117 279 550 382 703 76 113 165 228 227 294 113 121 228 169 265 112zM902 3048c111-33 240-222 331-485l36-101-22-6c-41-11-172-6-235 9-84 20-135 47-197 106-65 61-100 125-116 211-21 115 18 224 93 261 40 20 58 21 110 5zm722-804-46-99-20 75c-11 41-16 76-11 78 4 1 33 13 63 25 30 13 56 22 58 21 2-1-18-46-44-100z';

const ICON_SIZE = 256;

const themeColors = new Map<string, { background: string; foreground: string }>(
    THEME_OPTIONS.map((option) => [
        option.value,
        { background: option.preview[0], foreground: option.preview[2] },
    ]),
);

let lastSyncedKey: string | null = null;
let renderGeneration = 0;

export function resolveThemeIconColors(theme: Theme): {
    background: string;
    foreground: string;
} {
    const preset = themeColors.get(theme);

    if (preset) {
        return preset;
    }

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
        const styles = getComputedStyle(document.documentElement);
        const background = styles.getPropertyValue('--background').trim();
        const foreground = styles.getPropertyValue('--foreground').trim();

        if (background && foreground) {
            return { background, foreground };
        }
    }

    return { background: '#ffffff', foreground: '#0a0a0a' };
}

export function buildAppIconSvg(
    background: string,
    foreground: string,
): string {
    return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_SIZE}" height="${ICON_SIZE}" viewBox="0 0 256 256">`,
        `  <rect x="2" y="2" width="252" height="252" rx="48" fill="${background}" stroke="${foreground}" stroke-opacity="0.14" stroke-width="4" />`,
        `  <g transform="translate(27.58 289.69) scale(0.0537 -0.0537)" fill="${foreground}">`,
        `    <path d="${YEIDLE_MARK_PATH}" />`,
        '  </g>',
        '</svg>',
    ].join('\n');
}

function updateFavicon(svg: string): void {
    if (typeof document === 'undefined' || !document.head) {
        return;
    }

    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');

    if (!link) {
        link = document.createElement('link');
        link.rel = 'icon';
        link.type = 'image/svg+xml';
        document.head.appendChild(link);
    }

    link.href = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function rasterizeSvgToPng(svg: string): Promise<string | null> {
    return new Promise((resolve) => {
        if (typeof Image === 'undefined' || typeof document === 'undefined') {
            resolve(null);

            return;
        }

        const image = new Image();
        const dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

        image.onload = () => {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = ICON_SIZE;
                canvas.height = ICON_SIZE;
                const ctx = canvas.getContext('2d');

                if (!ctx) {
                    resolve(null);

                    return;
                }

                ctx.drawImage(image, 0, 0, ICON_SIZE, ICON_SIZE);
                resolve(canvas.toDataURL('image/png'));
            } catch {
                resolve(null);
            }
        };

        image.onerror = () => resolve(null);
        image.src = dataUrl;
    });
}

export function syncDesktopAppIcon(theme: Theme): void {
    if (typeof window === 'undefined') {
        return;
    }

    const { background, foreground } = resolveThemeIconColors(theme);
    const key = `${background}|${foreground}`;

    if (key === lastSyncedKey) {
        return;
    }

    lastSyncedKey = key;
    const svg = buildAppIconSvg(background, foreground);
    updateFavicon(svg);

    const setAppIcon = window.Native?.setAppIcon;

    if (!setAppIcon) {
        return;
    }

    const generation = ++renderGeneration;
    void rasterizeSvgToPng(svg).then((pngDataUrl) => {
        if (generation !== renderGeneration || !pngDataUrl) {
            return;
        }

        setAppIcon({ pngDataUrl, svg });
    });
}
