import { Image } from 'expo-image';
import { Platform } from 'react-native';

type RGB = [number, number, number];
export type AmbientColors = readonly [string, string, string];
export const neutralAmbient: AmbientColors = ['#292934', '#202027', '#151518'];
const base83 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const cache = new Map<string, Promise<AmbientColors>>();
export const neutralLightAmbient: AmbientColors = ['#FFFFFF', '#FFFFFF', '#FFFFFF'];
const cacheLimit = 64;

function decode83(value: string) {
  return [...value].reduce((result, character) => result * 83 + base83.indexOf(character), 0);
}

function linear(value: number) {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function srgb(value: number) {
  const channel = Math.max(0, Math.min(1, value));
  return (channel <= 0.0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - 0.055) * 255;
}

// A small BlurHash preserves the artwork's low-frequency color information without decoding full-size pixels in JS.
export function sampleBlurhash(hash: string): RGB[] {
  const size = decode83(hash[0]);
  const width = size % 9 + 1;
  const height = Math.floor(size / 9) + 1;
  if (hash.length !== 4 + 2 * width * height) return [];
  const dc = decode83(hash.slice(2, 6));
  const max = (decode83(hash[1]) + 1) / 166;
  const coefficients: RGB[] = [[linear(dc >> 16), linear((dc >> 8) & 255), linear(dc & 255)]];
  for (let index = 1; index < width * height; index++) {
    const value = decode83(hash.slice(4 + 2 * index, 6 + 2 * index));
    const channels = [Math.floor(value / 361), Math.floor(value / 19) % 19, value % 19];
    coefficients.push(channels.map((channel) => {
      const normalized = (channel - 9) / 9;
      return Math.sign(normalized) * normalized ** 2 * max;
    }) as RGB);
  }
  const samples: RGB[] = [];
  for (let y = 0; y < 5; y++) {
    for (let x = 0; x < 5; x++) {
      const rgb: RGB = [0, 0, 0];
      coefficients.forEach((color, index) => {
        const basis = Math.cos(Math.PI * x * (index % width) / 5)
          * Math.cos(Math.PI * y * Math.floor(index / width) / 5);
        color.forEach((channel, component) => { rgb[component] += channel * basis; });
      });
      samples.push(rgb.map(srgb) as RGB);
    }
  }
  return samples;
}

function chroma(rgb: RGB) { return Math.max(...rgb) - Math.min(...rgb); }

function average(samples: RGB[]): RGB {
  return [0, 1, 2].map((channel) => samples.reduce((sum, rgb) => sum + rgb[channel], 0) / samples.length) as RGB;
}

function vividColor(rgb: RGB): RGB {
  const maximum = Math.max(...rgb);
  const minimum = Math.min(...rgb);
  const range = maximum - minimum;
  if (range < 24) return rgb;

  // Keep the source hue, even when the artwork itself is dim or pastel.
  const saturation = Math.min(1, Math.max(range / maximum, 0.8));
  return rgb.map(channel => 255 * (1 - saturation + saturation * (channel - minimum) / range)) as RGB;
}

function luminance(rgb: number[]) {
  return rgb.reduce((sum, channel, index) => sum + linear(channel) * [0.2126, 0.7152, 0.0722][index], 0);
}

function shade(rgb: RGB, weight: number, dark: boolean) {
  const color = vividColor(rgb);
  let channels: number[];
  if (dark) {
    // Scale in linear light to keep vivid hues within a readable surface luminance.
    const brightness = luminance(color);
    const scale = brightness > 0 ? weight / brightness : 0;
    channels = color.map(channel => Math.max(12, srgb(linear(channel) * scale)));
  } else {
    channels = color.map(channel => 255 + (channel - 255) * weight);
    const brightness = luminance(channels);
    if (brightness < 0.68) {
      const mix = (0.68 - brightness) / (1 - brightness);
      channels = channels.map(channel => srgb(linear(channel) * (1 - mix) + mix));
    }
  }
  return `rgb(${channels.map(Math.round).join(',')})`;
}

export function colorsFromSamples(samples: RGB[], dark = true): AmbientColors {
  if (!samples.length) return dark ? neutralAmbient : neutralLightAmbient;
  const colorful = samples.filter(rgb => chroma(rgb) >= 24);
  const ranked = [...colorful].sort((a, b) => chroma(b) - chroma(a));
  const strongest = ranked[0];
  const primary = strongest ? average(ranked.filter(rgb => {
    // Keep neighboring hues together so complementary artwork colors retain their character.
    const distance = rgb.reduce((sum, channel, index) => sum + (channel - strongest[index]) ** 2, 0);
    return distance < 140 ** 2;
  })) : average(samples);
  // Carry the accent through the entire viewport so the lower controls and lists stay tinted.
  return dark
    ? [shade(primary, 0.085, true), shade(primary, 0.065, true), shade(primary, 0.032, true)]
    : [shade(primary, 0.40, false), shade(primary, 0.31, false), shade(primary, 0.19, false)];
}

async function sampleWeb(uri: string): Promise<RGB[]> {
  const response = await fetch(uri);
  if (!response.ok) return [];
  const bitmap = await createImageBitmap(await response.blob());
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const context = canvas.getContext('2d');
    if (!context) return [];
    context.drawImage(bitmap, 0, 0, 8, 8);
    const { data } = context.getImageData(0, 0, 8, 8);
    const samples: RGB[] = [];
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 128) samples.push([data[i], data[i + 1], data[i + 2]]);
    }
    return samples;
  } finally { bitmap.close(); }
}

export function getAmbientColors(uri: string, dark = true): Promise<AmbientColors> {
  const key = `${dark}:${uri}`;
  const fallback = dark ? neutralAmbient : neutralLightAmbient;
  const cached = cache.get(key);
  if (cached) return cached;
  const result = (async () => {
    if (Platform.OS === 'web') return colorsFromSamples(await sampleWeb(uri), dark);
    const image = await Image.loadAsync(uri, { maxWidth: 96, maxHeight: 96 });
    const hash = await Image.generateBlurhashAsync(image, [4, 4]);
    return hash ? colorsFromSamples(sampleBlurhash(hash), dark) : fallback;
  })().catch(() => {
    cache.delete(key);
    return fallback;
  });
  cache.set(key, result);
  if (cache.size > cacheLimit) cache.delete(cache.keys().next().value!);
  return result;
}

export function clearArtworkColors() { cache.clear(); }
