import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { statisticsSvg, type Statistics } from './statistics-card.js';

let fonts: Uint8Array[] | undefined;

function rasterize(svg: string, fontBuffers: Uint8Array[]) {
  const scene = new Resvg(svg, {
    font: { fontBuffers, defaultFontFamily: 'Onest' },
    background: '#f7f9f6',
  });
  try {
    const pixels = scene.render();
    try {
      return pixels.asPng();
    } finally {
      pixels.free();
    }
  } finally {
    scene.free();
  }
}

// Worker module initialization runs once per isolate, before any delivery.
export async function warmStatisticsRenderer(module: WebAssembly.Module, buffers: Uint8Array[]) {
  try {
    await initWasm(module);
    rasterize(
      '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><text x="0" y="16">A1&#1071;月</text></svg>',
      buffers,
    );
    fonts = buffers;
  } catch {
    console.error('Statistics renderer unavailable.');
  }
}

export function statisticsPng(data: Statistics, language: string) {
  if (!fonts) {
    return null;
  }
  try {
    return rasterize(statisticsSvg(data, language), fonts);
  } catch {
    return null;
  }
}
