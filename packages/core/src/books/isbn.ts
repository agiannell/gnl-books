export const ISBN13_PATTERN = /^\d{13}$/;
export const ISBN10_PATTERN = /^\d{9}[\dX]$/;

export const compactIsbn = (text: string): string => text.replace(/[-\s]/g, '').toUpperCase();
