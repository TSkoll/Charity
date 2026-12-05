export interface PaletteColor {
	value: number;
	label: string;
	r: number;
	g: number;
	b: number;
}

const NUMBER_CLASS = 'charity-palette-number';

let colors: PaletteColor[] = [];
let version = 0;
let enabled = false;
let observer: MutationObserver | null = null;
let refreshQueued = false;

function parseRgb(value: string) {
	const match = value.match(/(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/);
	if (!match) return null;

	const red = Number(match[1]);
	const green = Number(match[2]);
	const blue = Number(match[3]);
	if ([red, green, blue].some((channel) => channel > 255)) return null;

	return { r: red, g: green, b: blue };
}

function getContrastColor(r: number, g: number, b: number) {
	return (r * 299 + g * 587 + b * 114) / 1000 >= 150 ? '#000000' : '#ffffff';
}

function readPalette() {
	const inputs = [...document.querySelectorAll<HTMLInputElement>('input[name="color"]')];

	return inputs
		.map((input) => {
			const value = Number(input.value);
			if (!Number.isFinite(value)) return null;

			const rgb = parseRgb(getComputedStyle(input).backgroundColor) ?? parseRgb(input.getAttribute('aria-label') ?? '');
			if (!rgb) return null;

			return {
				value,
				label: input.value,
				...rgb,
			} satisfies PaletteColor;
		})
		.filter((color): color is PaletteColor => color !== null)
		.sort((a, b) => a.value - b.value);
}

function paletteSignature(nextColors: PaletteColor[]) {
	return nextColors.map((color) => `${color.label}:${color.r},${color.g},${color.b}`).join('|');
}

function removeNumbers() {
	for (const number of document.querySelectorAll(`.${NUMBER_CLASS}`)) number.remove();
}

function updateNumbers() {
	const inputs = [...document.querySelectorAll<HTMLInputElement>('input[name="color"]')];
	const byValue = new Map(colors.map((color) => [color.label, color]));
	const parents = new Set<Element>();

	for (const input of inputs) {
		const color = byValue.get(input.value);
		const parent = input.parentElement;
		if (!color || !parent) continue;

		parents.add(parent);

		let number = parent.querySelector<HTMLSpanElement>(`:scope > .${NUMBER_CLASS}`);
		if (!number) {
			number = document.createElement('span');
			number.className = NUMBER_CLASS;
			parent.appendChild(number);
		}

		number.textContent = color.label;
		number.style.color = getContrastColor(color.r, color.g, color.b);
		number.style.textShadow = `0 0 2px ${getContrastColor(color.r, color.g, color.b) === '#000000' ? '#ffffff' : '#000000'}`;
	}

	for (const number of document.querySelectorAll<HTMLElement>(`.${NUMBER_CLASS}`)) {
		if (!number.parentElement || !parents.has(number.parentElement)) number.remove();
	}
}

function refresh() {
	const nextColors = readPalette();
	const nextSignature = paletteSignature(nextColors);
	const currentSignature = paletteSignature(colors);

	if (nextSignature !== currentSignature) {
		colors = nextColors;
		version++;
	}

	if (enabled) updateNumbers();
}

function queueRefresh() {
	if (!enabled || refreshQueued) return;

	refreshQueued = true;
	requestAnimationFrame(() => {
		refreshQueued = false;
		refresh();
	});
}

function isOwnMutation(mutation: MutationRecord) {
	if (mutation.type === 'childList') {
		const nodes = [...mutation.addedNodes, ...mutation.removedNodes];
		return (
			nodes.length > 0 && nodes.every((node) => node instanceof HTMLElement && node.classList.contains(NUMBER_CLASS))
		);
	}

	if (mutation.type === 'attributes') {
		return mutation.target instanceof HTMLElement && mutation.target.classList.contains(NUMBER_CLASS);
	}

	return false;
}

export function setNumbersEnabled(value: boolean) {
	enabled = value;

	if (enabled) {
		if (!observer) {
			observer = new MutationObserver((mutations) => {
				if (mutations.every(isOwnMutation)) return;
				queueRefresh();
			});
			observer.observe(document.body, {
				childList: true,
				subtree: true,
				attributes: true,
				attributeFilter: ['value', 'style', 'name', 'type', 'aria-label'],
			});
		}

		refresh();
	} else {
		observer?.disconnect();
		observer = null;
		removeNumbers();
	}
}

export function getPalette() {
	if (colors.length === 0) refresh();
	return colors;
}

export function getPaletteVersion() {
	return version;
}
