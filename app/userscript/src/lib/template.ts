import * as utils from './utils';

export type Template = {
	faction: string;
	contact: string;
	name: string | null;
	sources: string[];
	x: number;
	y: number;
	frameWidth: number | null;
	frameHeight: number | null;
	frameCount: number;
	secondsPerFrame: number;
	startTimestamp: number;
	looping: boolean;
	priority: number;
	bitmap: ImageBitmap;
	image: ImageData;
	color: string;
	blinkingPeriodMillis: number;
	currentFrame: number;
};

type TemplateTree = Map<string, TemplateTree>;

let jsonTemplates: string[] = [];

const alreadyLoaded: string[] = [];
const templateCache: Map<string, any> = new Map();
const templateTree: TemplateTree = new Map();

async function findTemplates() {
	let sleep = 0;
	for (;;) {
		const scriptValue = await GM.getValue<string[] | string | null>('jsonTemplates', null);
		if (scriptValue !== null) {
			if (Array.isArray(scriptValue)) {
				jsonTemplates = normalizeTemplates(
					scriptValue.filter((template): template is string => typeof template === 'string'),
				);
			} else if (typeof scriptValue === 'string' && scriptValue.length > 0) {
				// Backwards compatibility with the old single-template value.
				jsonTemplates = normalizeTemplates([scriptValue]);
			}
			break;
		}

		// Backwards compatibility with the old single-template key.
		const legacyValue = await GM.getValue<string | null>('jsonTemplate', null);
		if (legacyValue !== null) {
			if (typeof legacyValue === 'string' && legacyValue.length > 0) {
				jsonTemplates = normalizeTemplates([legacyValue]);
			}
			await GM.deleteValue('jsonTemplate');
			break;
		}

		await utils.sleep(1000 * sleep);
		sleep++;
	}
}

function normalizeTemplates(templates: string[]) {
	return [...new Set(templates.map((template) => template.trim()).filter((template) => template.length > 0))];
}

function templatesEqual(a: string[], b: string[]) {
	return a.length === b.length && a.every((template, index) => template === b[index]);
}

function handleStoredTemplates(value: unknown) {
	if (!Array.isArray(value)) return;

	const nextTemplates = normalizeTemplates(
		value.filter((template): template is string => typeof template === 'string'),
	);
	if (templatesEqual(nextTemplates, jsonTemplates)) return;
	void setTemplates(nextTemplates);
}

async function loadTemplates(templates: string[]) {
	await Promise.all(
		templates.map(async (jsonTemplate) => {
			const uniqueString = utils.getUniqueString(jsonTemplate);
			if (uniqueString === null) return;

			if (!templateTree.has(uniqueString)) templateTree.set(uniqueString, new Map());
			if (alreadyLoaded.includes(uniqueString)) return;

			await loadTemplateFromURL(jsonTemplate, templateTree.get(uniqueString)!);
		}),
	);
}

export async function init() {
	await findTemplates();
	void loadTemplates(jsonTemplates);

	if (utils.valueChangeListenerSupport()) {
		GM.addValueChangeListener<string[] | null>('jsonTemplates', (_key, _oldValue, newValue, remote) => {
			if (remote) return;
			handleStoredTemplates(newValue);
		});

		// Close the gap between reading the initial value and registering the listener.
		void GM.getValue<string[] | null>('jsonTemplates', null).then(handleStoredTemplates);
	} else {
		setInterval(async () => {
			handleStoredTemplates(await GM.getValue<string[] | null>('jsonTemplates', null));
		}, 1000);
	}
}

export function getTemplates() {
	return [...jsonTemplates];
}

export function setTemplates(templates: string[]) {
	jsonTemplates = normalizeTemplates(templates);
	return loadTemplates(jsonTemplates);
}

async function loadTemplateFromURL(jsonTemplate: string, templateTree: TemplateTree, parentName: string = 'Unknown') {
	if (!utils.isValidURL(jsonTemplate)) return;
	const templateURL = new URL(jsonTemplate);
	templateURL.searchParams.append('date', utils.getCacheBustString());
	const uniqueString = utils.getUniqueString(jsonTemplate);

	alreadyLoaded.push(uniqueString);

	let json;
	try {
		const response = await utils.fetch({ method: 'GET', url: templateURL.href });
		json = JSON.parse(response.responseText);
	} catch (e) {
		// TODO: Failed to load toast.
		return;
	}

	if (json) {
		if (json.whitelist instanceof Array) {
			for (const whitelistObject of json.whitelist) {
				const whitelistName = whitelistObject.name ?? 'Unknown';
				const whitelistURL = utils.getUniqueString(whitelistObject.url ?? '');
				if (whitelistURL !== null) {
					templateTree.set(whitelistURL, new Map());
					if (!alreadyLoaded.includes(whitelistURL)) {
						loadTemplateFromURL(whitelistURL, templateTree.get(whitelistURL), whitelistName);
					}
				}
			}
		}
		if (json.templates instanceof Array) {
			for (let i = 0; i < json.templates.length; i++) {
				if (typeof json.templates[i].x !== 'number') return;
				if (typeof json.templates[i].y !== 'number') return;
				const bitmap = await getImageFromTemplateSources(json.templates[i].sources ?? []);
				const image = getImageDataFromBitmap(bitmap);
				json.templates[i] = {
					faction: json.faction ?? parentName,
					contact: json.contact ?? 'None',
					name: json.templates[i].name ?? 'Untitled',
					sources: json.templates[i].sources ?? [],
					x: json.templates[i].x,
					y: json.templates[i].y,
					frameWidth: json.templates[i].frameWidth ?? null,
					frameHeight: json.templates[i].frameHeight ?? null,
					frameCount: json.templates[i].frameCount ?? 1,
					secondsPerFrame:
						json.templates[i].secondsPerFrame ??
						json.templates[i].frameRate ??
						json.templates[i].frameSpeed ??
						Infinity,
					startTimestamp: json.templates[i].startTimestamp ?? json.templates[i].startTime ?? 0,
					looping: json.templates[i].looping ?? (json.templates[i].frameCount ?? 1) > 1,
					currentFrame: -1,
					bitmap: bitmap,
					image,
					color: getDominantColor(image),
				};
			}
			templateCache.set(uniqueString, json);
		}
	}
}

async function getImageFromTemplateSources(sources: string[]) {
	const requests = sources
		.sort(() => 0.5 - Math.random())
		.slice(0, 3)
		.map((t) => utils.fetch({ method: 'HEAD', url: t, responseType: 'blob' }));
	return await getImageFromTemplateSource(requests);
}

async function getImageFromTemplateSource(requests) {
	const headResponse = Promise.any(requests);
	requests.splice(requests.indexOf(headResponse));
	const headResponseHeaders = Object.fromEntries(
		(await headResponse).responseHeaders
			.split('\n')
			.map((l) => [l.slice(0, l.indexOf(':')).trim().toLowerCase(), l.slice(l.indexOf(':') + 1).trim()]),
	);
	if (parseInt(headResponseHeaders['content-length']) > 100000000) return getImageFromTemplateSource(requests);
	if (!headResponseHeaders['content-type'].startsWith('image')) return getImageFromTemplateSource(requests);

	const response = await utils.fetch({ method: 'GET', url: (await headResponse).finalUrl, responseType: 'blob' });
	if (!(response.response instanceof Blob)) return getImageFromTemplateSource(requests);
	if (!response.response.type.startsWith('image')) return getImageFromTemplateSource(requests);

	return createImageBitmap(response.response);
}

function getImageDataFromBitmap(imageBitmap: ImageBitmap) {
	const templateCanvas = document.createElement('canvas');
	templateCanvas.width = imageBitmap.width;
	templateCanvas.height = imageBitmap.height;
	const templateCtx = templateCanvas.getContext('2d');
	templateCtx.drawImage(imageBitmap, 0, 0);
	return templateCtx.getImageData(0, 0, templateCanvas.width, templateCanvas.height);
}

function getDominantColor(image: ImageData) {
	const counts = new Map<number, number>();
	let dominantColor = 0;
	let dominantCount = 0;

	for (let i = 0; i < image.data.length; i += 4) {
		if (image.data[i + 3] < 128) continue;

		const color = (image.data[i] << 16) | (image.data[i + 1] << 8) | image.data[i + 2];
		const count = (counts.get(color) ?? 0) + 1;
		counts.set(color, count);

		if (count > dominantCount) {
			dominantColor = color;
			dominantCount = count;
		}
	}

	return `#${dominantColor.toString(16).padStart(6, '0')}`;
}

export function getInitialTraverseQueue() {
	const initialQueue: { url: string; tree: TemplateTree }[] = [];
	const queued: Set<string> = new Set();
	for (const jsonTemplate of jsonTemplates) {
		const uniqueString = utils.getUniqueString(jsonTemplate);
		if (uniqueString === null || queued.has(uniqueString)) continue;

		const tree = templateTree.get(uniqueString);
		if (tree === undefined) continue;

		queued.add(uniqueString);
		initialQueue.push({ url: uniqueString, tree });
	}
	return initialQueue;
}

export function getTemplateCache() {
	return templateCache;
}
