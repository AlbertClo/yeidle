export const OPEN_DATE_PICKER_EVENT = 'yeidle:open-date-picker';

export type DatePickerRequest = {
    initialDate?: string;
    resolve: (date: string | null) => void;
};

export function pickDate(initialDate?: string): Promise<string | null> {
    return new Promise((resolve) => {
        window.dispatchEvent(
            new CustomEvent<DatePickerRequest>(OPEN_DATE_PICKER_EVENT, {
                detail: { initialDate, resolve },
            }),
        );
    });
}
