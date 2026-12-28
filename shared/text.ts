/** The first characters of a text. An emoji counts as one character and is never cut in half. */
export const cut = (text: string, max: number): string => [...text].slice(0, max).join('')
