import globalCss from '../styles.css';

import { createSignal } from 'solid-js';

import * as palette from './palette';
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
const numberCanvas = document.createElement('canvas');
let numberCtx: CanvasRenderingContext2D;

interface NumberCache {
	key: string;
	canvas: HTMLCanvasElement;
}

const numberCache = new WeakMap<template.Template, NumberCache>();

let canvasBounds: DOMRect;
let scaleFactor: number;
let renderTemplateNumbers = false;

canvasContainer.classList.add('charity-overlay-container');
canvas.classList.add('charity-overlay');
numberCanvas.classList.add('charity-overlay');
numberCanvas.style.display = 'none';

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
	const hasOwnTransform = computedStyle.transform !== 'none';

	// If the canvas is transformed directly, keep the overlay at its native
	// resolution and match its rendered size. Otherwise use the canvas CSS
	// layout size so the overlay also follows transformed ancestors (pan/zoom).
	const displayWidth = hasOwnTransform
		? canvasWidth
		: selectedCanvas.clientWidth || selectedBounds.width || canvasWidth;
	const displayHeight = hasOwnTransform
		? canvasHeight
		: selectedCanvas.clientHeight || selectedBounds.height || canvasHeight;

	canvasContainer.style.width = `${displayWidth}px`;
	canvasContainer.style.height = `${displayHeight}px`;
	canvasContainer.style.left =
		computedStyle.left === 'auto' || computedStyle.left === '0px' ? '0px' : `${selectedBounds.x}px`;
	canvasContainer.style.top =
		computedStyle.top === 'auto' || computedStyle.top === '0px' ? '0px' : `${selectedBounds.y}px`;
	canvasContainer.style.zIndex = computedStyle.zIndex;

	const scale = hasOwnTransform ? selectedBounds.width / canvasWidth : 1;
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
	canvasContainer.appendChild(numberCanvas);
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
	const cssWidth = canvas.clientWidth || canvas.width;
	const cssHeight = canvas.clientHeight || canvas.height;
	const cssScaleFactor = canvasBounds.width / cssWidth;
	const left = Math.floor((canvasBounds.x * -1) / cssScaleFactor) - 5;
	const top = Math.floor((canvasBounds.y * -1) / cssScaleFactor) - 5;
	const right = cssWidth - (left + Math.ceil(window.innerWidth / cssScaleFactor) + 10);
	const bottom = cssHeight - (top + Math.ceil(window.innerHeight / cssScaleFactor) + 10);
	const clipPath = `inset(${top}px ${right}px ${bottom}px ${left}px)`;
	canvas.style.clipPath = clipPath;
	numberCanvas.style.clipPath = clipPath;

	ctx.reset();
	ctx.globalCompositeOperation = 'destination-over';

	const currentSeconds = Date.now() / 1000;

	const seenList: Set<string> = new Set();
	const drawnTemplates: template.Template[] = [];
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
					try {
						if (drawTemplate(template, currentSeconds)) drawnTemplates.push(template);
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
		const width = Math.max(1, Math.round(canvasContainer.clientWidth));
		const height = Math.max(1, Math.round(canvasContainer.clientHeight));
		if (numberCanvas.width !== width || numberCanvas.height !== height) {
			numberCanvas.width = width;
			numberCanvas.height = height;
		}
		numberCtx = numberCanvas.getContext('2d');
		numberCtx.reset();
		drawTemplateColorNumbers(drawnTemplates);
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

function getContrastColor(r: number, g: number, b: number) {
	return (r * 299 + g * 587 + b * 114) / 1000 >= 150 ? '#000000' : '#ffffff';
}

function getNearestPaletteColor(paletteColors: palette.PaletteColor[], r: number, g: number, b: number) {
	let nearest = paletteColors[0];
	let nearestDistance = Number.POSITIVE_INFINITY;

	for (const color of paletteColors) {
		const red = color.r - r;
		const green = color.g - g;
		const blue = color.b - b;
		const distance = red * red + green * green + blue * blue;

		if (distance < nearestDistance) {
			nearest = color;
			nearestDistance = distance;
		}
	}

	return nearest;
}

function renderTemplateNumberCanvas(
	template: template.Template,
	frameIndex: number,
	scaleX: number,
	scaleY: number,
	paletteColors: palette.PaletteColor[],
	paletteVersion: number,
) {
	const frameWidth = template.frameWidth ?? template.image.width;
	const frameHeight = template.frameHeight ?? template.image.height;
	if (frameWidth <= 0 || frameHeight <= 0) return null;

	const cellSize = Math.min(scaleX, scaleY);
	if (cellSize < 2.5) return null;

	const cacheKey = `${frameIndex}:${paletteVersion}:${scaleX.toFixed(3)}:${scaleY.toFixed(3)}`;
	const cached = numberCache.get(template);
	if (cached?.key === cacheKey) return cached.canvas;

	const numberImage = document.createElement('canvas');
	numberImage.width = Math.max(1, Math.ceil(frameWidth * scaleX));
	numberImage.height = Math.max(1, Math.ceil(frameHeight * scaleY));
	const numberContext = numberImage.getContext('2d');

	const fontSize = Math.max(3, Math.min(16, cellSize * 0.8));
	numberContext.font = `bold ${fontSize}px monospace`;
	numberContext.textAlign = 'center';
	numberContext.textBaseline = 'middle';
	numberContext.lineJoin = 'round';
	numberContext.lineWidth = Math.max(0.5, fontSize * 0.14);
	numberContext.imageSmoothingEnabled = false;

	const exactColors = new Map<number, { label: string; fill: string; stroke: string }>();
	const nearestColors = new Map<number, { label: string; fill: string; stroke: string }>();
	const toStyle = (color: palette.PaletteColor) => {
		const fill = getContrastColor(color.r, color.g, color.b);
		return {
			label: color.label,
			fill,
			stroke: fill === '#000000' ? '#ffffff' : '#000000',
		};
	};

	for (const color of paletteColors) {
		exactColors.set((color.r << 16) | (color.g << 8) | color.b, toStyle(color));
	}

	const image = template.image;
	const gridWidth = Math.max(1, Math.round(image.width / frameWidth));
	const sourceX = (frameIndex % gridWidth) * frameWidth;
	const sourceY = Math.floor(frameIndex / gridWidth) * frameHeight;

	for (let y = 0; y < frameHeight; y++) {
		const imageY = sourceY + y;
		if (imageY >= image.height) continue;

		for (let x = 0; x < frameWidth; x++) {
			const imageX = sourceX + x;
			if (imageX >= image.width) continue;

			const index = (imageY * image.width + imageX) * 4;
			if (image.data[index + 3] < 128) continue;

			const red = image.data[index];
			const green = image.data[index + 1];
			const blue = image.data[index + 2];
			const color = (red << 16) | (green << 8) | blue;

			let style = exactColors.get(color);
			if (!style) {
				style = nearestColors.get(color);
				if (!style) {
					style = toStyle(getNearestPaletteColor(paletteColors, red, green, blue));
					nearestColors.set(color, style);
				}
			}

			numberContext.strokeStyle = style.stroke;
			numberContext.fillStyle = style.fill;
			numberContext.strokeText(style.label, (x + 0.5) * scaleX, (y + 0.5) * scaleY);
			numberContext.fillText(style.label, (x + 0.5) * scaleX, (y + 0.5) * scaleY);
		}
	}

	numberCache.set(template, { key: cacheKey, canvas: numberImage });
	return numberImage;
}

function drawTemplateColorNumbers(templates: template.Template[]) {
	const paletteColors = palette.getPalette();
	if (paletteColors.length === 0) return;

	const scaleX = numberCanvas.width / (selectedCanvas.width || 1);
	const scaleY = numberCanvas.height / (selectedCanvas.height || 1);
	const paletteVersion = palette.getPaletteVersion();

	for (const template of templates) {
		const frameIndex = template.currentFrame >= 0 ? template.currentFrame : 0;
		const numbers = renderTemplateNumberCanvas(template, frameIndex, scaleX, scaleY, paletteColors, paletteVersion);
		if (!numbers) continue;

		numberCtx.drawImage(numbers, Math.round(template.x * scaleX), Math.round(template.y * scaleY));
	}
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
	numberCanvas.style.display = enabled ? '' : 'none';
	if (!enabled) numberCtx?.reset();
}

export function hideOverlay() {
	canvas.style.opacity = '0%';
}

export function showOverlay() {
	canvas.style.opacity = '';
}
