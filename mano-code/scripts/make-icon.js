/**
 * Generates an original multi-resolution minimalist Obsidian Dark smiley .ico and 256px .png
 * for Mano Code using pure mathematical SDF geometry (zero external assets).
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
    let crc = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        crc ^= buf[i];
        for (let b = 0; b < 8; b++) {
            crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
        }
    }
    return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(width, 0);
    ihdr.writeUInt32BE(height, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;

    const stride = width * 4;
    const raw = Buffer.alloc((stride + 1) * height);
    for (let y = 0; y < height; y++) {
        const rowStart = y * (stride + 1);
        raw[rowStart] = 0;
        rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
    }

    const compressed = zlib.deflateSync(raw, { level: 9 });
    return Buffer.concat([
        sig,
        pngChunk('IHDR', ihdr),
        pngChunk('IDAT', compressed),
        pngChunk('IEND', Buffer.alloc(0))
    ]);
}

function roundedRectSdf(nx, ny, half, r) {
    const qx = Math.abs(nx) - (half - r);
    const qy = Math.abs(ny) - (half - r);
    const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
    const inn = Math.min(Math.max(qx, qy), 0);
    return out + inn - r;
}

function isInSmileCrescent(u, v) {
    if (v < 0.535) return false;
    const dLow = Math.hypot(u - 0.5, v - 0.42);
    if (dLow > 0.30) return false;
    const dHigh = Math.hypot(u - 0.5, v - 0.211875);
    return dHigh >= 0.428125;
}

function blendPixel(buf, idx, r, g, b, a) {
    if (a <= 0) return;
    const srcA = a / 255;
    const dstA = buf[idx + 3] / 255;
    const outA = srcA + dstA * (1 - srcA);
    if (outA <= 0) return;
    buf[idx] = Math.round((r * srcA + buf[idx] * dstA * (1 - srcA)) / outA);
    buf[idx + 1] = Math.round((g * srcA + buf[idx + 1] * dstA * (1 - srcA)) / outA);
    buf[idx + 2] = Math.round((b * srcA + buf[idx + 2] * dstA * (1 - srcA)) / outA);
    buf[idx + 3] = Math.round(outA * 255);
}

function renderIconRgba(size) {
    const buf = Buffer.alloc(size * size * 4);
    const samples = size <= 32 ? 5 : 3;
    const invS = 1 / (samples * samples);

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            let rAcc = 0, gAcc = 0, bAcc = 0, aAcc = 0;
            for (let sy = 0; sy < samples; sy++) {
                for (let sx = 0; sx < samples; sx++) {
                    const u = (x + (sx + 0.5) / samples) / size;
                    const v = (y + (sy + 0.5) / samples) / size;
                    const sdf = roundedRectSdf(u - 0.5, v - 0.5, 0.47, 0.12);
                    if (sdf > 0) continue;

                    // Pure dark Obsidian backdrop with subtle neutral edge rim for contrast on dark taskbars
                    let pr = 6;
                    let pg = 6;
                    let pb = 8;
                    if (sdf > -0.022) {
                        pr = 48;
                        pg = 48;
                        pb = 56;
                    }

                    // Crisp geometric eyes + crescent smile
                    const leftEye = Math.hypot(u - 0.365, v - 0.365) <= 0.068;
                    const rightEye = Math.hypot(u - 0.635, v - 0.365) <= 0.068;
                    if (leftEye || rightEye || isInSmileCrescent(u, v)) {
                        pr = 255;
                        pg = 255;
                        pb = 255;
                    }

                    rAcc += pr * invS;
                    gAcc += pg * invS;
                    bAcc += pb * invS;
                    aAcc += 255 * invS;
                }
            }
            const idx = (y * size + x) * 4;
            blendPixel(buf, idx, Math.round(rAcc), Math.round(gAcc), Math.round(bAcc), Math.round(aAcc));
        }
    }
    return buf;
}

function buildIcoFromPngs(entries) {
    const count = entries.length;
    const header = Buffer.alloc(6);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2); // ICON
    header.writeUInt16LE(count, 4);

    let offset = 6 + count * 16;
    const dir = Buffer.alloc(count * 16);
    for (let i = 0; i < count; i++) {
        const { size, png } = entries[i];
        const pos = i * 16;
        dir[pos] = size >= 256 ? 0 : size;
        dir[pos + 1] = size >= 256 ? 0 : size;
        dir[pos + 2] = 0;
        dir[pos + 3] = 0;
        dir.writeUInt16LE(1, pos + 4);
        dir.writeUInt16LE(32, pos + 6);
        dir.writeUInt32LE(png.length, pos + 8);
        dir.writeUInt32LE(offset, pos + 12);
        offset += png.length;
    }

    return Buffer.concat([header, dir, ...entries.map(e => e.png)]);
}

function generateIcons(outDir) {
    fs.mkdirSync(outDir, { recursive: true });
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const entries = sizes.map(size => ({
        size,
        png: encodePng(size, size, renderIconRgba(size))
    }));
    const icoPath = path.join(outDir, 'mano-code.ico');
    const pngPath = path.join(outDir, 'mano-code.png');
    fs.writeFileSync(icoPath, buildIcoFromPngs(entries));
    fs.writeFileSync(pngPath, entries[entries.length - 1].png);
    return { icoPath, pngPath };
}

if (require.main === module) {
    const outDir = path.join(__dirname, '..', 'assets');
    const res = generateIcons(outDir);
    console.log(`Generated ${res.icoPath} & ${res.pngPath}`);
}

module.exports = { generateIcons };
