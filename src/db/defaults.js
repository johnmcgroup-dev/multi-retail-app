// The currency a business starts with until it chooses one. A live binding: tests change it through the setter.
export let DEFAULT_CURRENCY = 'USD';
export function __setDefaultCurrencyForTests(code) { DEFAULT_CURRENCY = code; }
