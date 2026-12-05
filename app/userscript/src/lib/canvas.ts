import globalCss from '../styles.css';

import { createSignal } from 'solid-js';

import * as resources from './resources';
import * as template from './template';
import * as utils from './utils';

const canvasContainer = document.createElement('div');
let canvasElements: HTMLCanvasElement[] = [];
let selectedCanvas: HTMLCanvasElement;
const canvasObserver = new MutationObserver(updateOverlayStyles);
const canvasResizeObserver =
	typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => updateOverlayStyles());

const canvas = document.createElement('canvas');
let ctx: CanvasRenderingContext2D;

let canvasBounds: DOMRect;
let scaleFactor: number;
let renderTemplateNumbers = false;

canvasContainer.classList.add('charity-overlay-container');
canvas.classList.add('charity-overlay');

async function findCanvases() {
	while (document.readyState !== 'complete') {
		await utils.sleep(1000);
	}

	let sleep = 0;
	while (canvasElements.length === 0) {
		if ((await GM.getValue('canvasFound', false)) && !utils.windowIsEmbedded()) return;

		await utils.sleep(1000 * sleep);
		sleep++;

		canvasElements = utils.findElementOfType(document.documentElement, HTMLCanvasElement);
	}
	GM.setValue('canvasFound', true);
}

function selectBestCanvas(canvasElements: HTMLCanvasElement[]) {
	if (canvasElements.length === 0) return null;
	selectedCanvas = canvasElements[0];
	let selectionChanged = false;
	let selectedBounds = selectedCanvas.getBoundingClientRect();
	for (let i = 0; i < canvasElements.length; i++) {
		const canvas = canvasElements[i];
		const attemptBounds = canvas.getBoundingClientRect();
		const selectedArea = selectedBounds.width * selectedBounds.height;
		const attemptArea = attemptBounds.width * attemptBounds.height;
		if (attemptArea > selectedArea || i === 0) {
			selectedCanvas = canvas;
			selectedBounds = attemptBounds;
			selectionChanged = true;
		}
	}
	if (selectionChanged) {
		canvasObserver.disconnect();
		canvasObserver.observe(selectedCanvas, { attributes: true });
		canvasResizeObserver?.disconnect();
		canvasResizeObserver?.observe(selectedCanvas);
	}
	updateOverlayStyles();
}

function updateOverlayStyles() {
	const computedStyle = getComputedStyle(selectedCanvas);
	const selectedBounds = selectedCanvas.getBoundingClientRect();
	const canvasWidth = selectedCanvas.width || 1;
	const canvasHeight = selectedCanvas.height || 1;
	canvasContainer.style.width = `${canvasWidth}px`;
	canvasContainer.style.height = `${canvasHeight}px`;
	canvasContainer.style.left =
		computedStyle.left === 'auto' || computedStyle.left === '0px' ? '0px' : `${selectedBounds.x}px`;
	canvasContainer.style.top =
		computedStyle.top === 'auto' || computedStyle.top === '0px' ? '0px' : `${selectedBounds.y}px`;
	canvasContainer.style.zIndex = computedStyle.zIndex;

	// If the canvas is transformed directly, use its rendered size. Otherwise,
	// scale to its CSS layout size. This keeps the overlay aligned when the
	// canvas is resized by CSS or a transformed ancestor (e.g. pan/zoom).
	const displayWidth =
		computedStyle.transform === 'none'
			? selectedCanvas.clientWidth || selectedBounds.width
			: selectedBounds.width;
	const scale = displayWidth / canvasWidth;
	canvasContainer.style.transform = scale === 1 ? 'none' : `scale(${scale})`;
}

export async function updateOverlayCanvas(dotSize = 2) {
	if (!selectedCanvas) return;
	canvas.width = selectedCanvas.width;
	canvas.height = selectedCanvas.height;
	ctx = canvas.getContext('2d');
	const dotSizes = [
		0,
		await resources.mask14,
		await resources.mask13,
		await resources.mask12,
		await resources.mask23,
		await resources.mask34,
		1,
	];
	if (dotSizes[dotSize] === 0) {
		canvas.style.maskImage = '';
		canvas.style.display = 'none';
	} else if (dotSizes[dotSize] === 1) {
		canvas.style.maskImage = '';
		canvas.style.display = '';
	} else {
		canvas.style.maskImage = `url(${dotSizes[dotSize]})`;
		canvas.style.maskSize = `1px 1px`;
		canvas.style.display = '';
	}
	canvasContainer.appendChild(canvas);
}

export async function init() {
	await findCanvases();
	if (canvasElements === undefined) return;

	selectBestCanvas(canvasElements);
	if (selectedCanvas === undefined) return;
	console.log('Found Canvas:');
	console.log(selectedCanvas);

	selectedCanvas.parentElement!.appendChild(canvasContainer);

	const style = document.createElement('style');
	style.setAttribute('type', 'text/css');
	style.textContent = globalCss;
	selectedCanvas.parentElement!.appendChild(style);

	updateOverlayCanvas();
	draw();
}

function draw() {
	canvas.width = selectedCanvas.width;
	canvas.height = selectedCanvas.height;

	canvasBounds = canvas.getBoundingClientRect();
	scaleFactor = canvasBounds.width / canvas.width;
	const left = Math.floor((canvasBounds.x * -1) / scaleFactor) - 5;
	const top = Math.floor((canvasBounds.y * -1) / scaleFactor) - 5;
	const right = canvas.width - (left + Math.ceil(window.innerWidth / scaleFactor) + 10);
	const bottom = canvas.height - (top + Math.ceil(window.innerHeight / scaleFactor) + 10);
	canvas.style.clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px)`;

	ctx.reset();
	ctx.globalCompositeOperation = 'destination-over';

	const currentSeconds = Date.now() / 1000;

	const seenList: Set<string> = new Set();
	const templateLabels: { template: template.Template; number: number }[] = [];
	let templateNumber = 0;
	const traverseQueue = template.getInitialTraverseQueue();
	while (traverseQueue.length > 0) {
		traverseQueue[0].tree.forEach((value, key) => {
			if (!seenList.has(key)) {
				traverseQueue.push({ url: key, tree: value });
			} else {
				traverseQueue[0].tree.delete(key);
			}
		});
		if (!seenList.has(traverseQueue[0].url) && template.getTemplateCache().has(traverseQueue[0].url)) {
			const templateJson = template.getTemplateCache().get(traverseQueue[0].url);
			if (templateJson && templateJson.templates) {
				for (const template of templateJson.templates) {
					templateNumber++;
					try {
						if (drawTemplate(template, currentSeconds)) {
							templateLabels.push({ template, number: templateNumber });
						}
						updateContactInfo(template, currentSeconds);
					} catch (e) {
						console.error(e);
					}
				}
			}
		}
		seenList.add(traverseQueue.shift().url);
	}
	if (renderTemplateNumbers) {
		ctx.globalCompositeOperation = 'source-over';
		for (const label of templateLabels) drawTemplateNumber(label.template, label.number);
	}
	resetContactInfo();
	previousX = currentX;
	previousY = currentY;
	currentContactInfoTemplate = null;

	requestAnimationFrame(draw);
}

function getCurrentFrameIndex(template: template.Template, currentSeconds: number) {
	if (!template.looping && template.startTimestamp + template.frameCount * template.secondsPerFrame < currentSeconds)
		return template.frameCount - 1;

	return utils.negativeSafeModulo(
		Math.floor((currentSeconds - template.startTimestamp) / template.secondsPerFrame),
		template.frameCount,
	);
}

function drawTemplate(template: template.Template, currentSeconds: number) {
	if (!template.looping && currentSeconds > template.startTimestamp + template.secondsPerFrame * template.frameCount)
		return false;
	if (!template.image) return false;

	const frameIndex = getCurrentFrameIndex(template, currentSeconds);

	if (template.image.width === 0 || template.image.height === 0) return false;
	const frameWidth = template.frameWidth ?? template.image.width;
	const frameHeight = template.frameHeight ?? template.image.height;
	const gridWidth = Math.max(1, Math.round(template.image.width / frameWidth));
	const gridX = frameIndex % gridWidth;
	const gridY = Math.floor(frameIndex / gridWidth);
	ctx.drawImage(
		template.bitmap,
		gridX * frameWidth,
		gridY * frameHeight,
		frameWidth,
		frameHeight,
		template.x,
		template.y,
		frameWidth,
		frameHeight,
	);

	template.currentFrame = frameIndex;
	return true;
}

function getContrastColor(color: string) {
	const value = parseInt(color.slice(1), 16);
	const red = (value >> 16) & 255;
	const green = (value >> 8) & 255;
	const blue = value & 255;
	return (red * 299 + green * 587 + blue * 114) / 1000 >= 150 ? '#000000' : '#ffffff';
}

function drawTemplateNumber(template: template.Template, templateNumber: number) {
	const frameWidth = template.frameWidth ?? template.image.width;
	const frameHeight = template.frameHeight ?? template.image.height;
	if (frameWidth <= 0 || frameHeight <= 0) return;

	const label = templateNumber.toString();
	const fontSize = Math.max(7, Math.min(12, Math.floor(Math.min(frameWidth, frameHeight) / 3)));
	const paddingX = 2;
	const paddingY = 1;

	ctx.font = `bold ${fontSize}px sans-serif`;
	ctx.textBaseline = 'top';
	ctx.textAlign = 'left';

	const width = Math.ceil(ctx.measureText(label).width) + paddingX * 2;
	const height = fontSize + paddingY * 2;
	const x = template.x + 1;
	const y = template.y + 1;
	const textColor = getContrastColor(template.color);

	ctx.fillStyle = template.color;
	ctx.fillRect(x, y, width, height);

	ctx.strokeStyle = textColor;
	ctx.lineWidth = 1;
	ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);

	ctx.fillStyle = textColor;
	ctx.fillText(label, x + paddingX, y + paddingY);
}

let currentX = -1;
let currentY = -1;
let previousX = -1;
let previousY = -1;

export async function updateContactPosition(e: MouseEvent) {
	if (!(await GM.getValue('contactInfo', false))) return;
	const x = Math.floor((e.clientX - canvasBounds.x) / scaleFactor);
	const y = Math.floor((e.clientY - canvasBounds.y) / scaleFactor);
	if (currentX === x && currentY === y) return;
	currentX = x;
	currentY = y;
}

let currentContactInfoTemplate: template.Template | null = null;
export const [faction, setFaction] = createSignal('');
export const [contact, setContact] = createSignal('');
export const [templateName, setTemplateName] = createSignal('');
export const [contactVisible, setContactVisible] = createSignal(false);

async function updateContactInfo(template: template.Template, currentSeconds: number) {
	if (currentX === previousX && currentY === previousY) return;
	if (currentContactInfoTemplate !== null) return;

	const x1 = template.x;
	const y1 = template.y;
	const x2 = x1 + (template.frameWidth ?? template.image.width);
	const y2 = y1 + (template.frameHeight ?? template.image.height);

	if (currentX < x1) return;
	if (currentY < y1) return;
	if (currentX >= x2) return;
	if (currentY >= y2) return;

	const frameIndex = getCurrentFrameIndex(template, currentSeconds);

	if (template.image.width === 0 || template.image.height === 0) return;
	const frameWidth = template.frameWidth ?? template.image.width;
	const frameHeight = template.frameHeight ?? template.image.height;
	const gridWidth = Math.max(1, Math.round(template.image.width / frameWidth));
	const x = (frameIndex % gridWidth) * frameWidth + (currentX - x1);
	const y = Math.floor(frameIndex / gridWidth) * frameHeight + (currentY - y1);

	const alpha = template.image.data[y * (template.image.width * 4) + x * 4 + 3];
	if (alpha <= 127) return;
	currentContactInfoTemplate = template;

	setFaction(currentContactInfoTemplate.faction);
	setContact(currentContactInfoTemplate.contact);
	setTemplateName(currentContactInfoTemplate.name);
	setContactVisible(true);
}

function resetContactInfo() {
	if (currentX === previousX && currentY === previousY) return;
	if (currentContactInfoTemplate !== null) return;
	setContactVisible(false);
}

export function setTemplateNumbersEnabled(enabled: boolean) {
	renderTemplateNumbers = enabled;
}

export function hideOverlay() {
	canvas.style.opacity = '0%';
}

export function showOverlay() {
	canvas.style.opacity = '';
}
