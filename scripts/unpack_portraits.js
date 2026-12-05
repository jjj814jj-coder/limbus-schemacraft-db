const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

// ============================================================================
// Fast Selective UnityFS & resources.assets Portrait Extractor
// Extracts *_gacksung_info / *_normal_info (or fallback) for all 197 IDs -> PNG
// ============================================================================

const PROJECT_ROOT = path.resolve(__dirname, '..');
const GAME_DIR = 'H:/SteamLibrary/steamapps/common/Limbus Company';
const LOCAL_LOW = path.join(process.env.USERPROFILE || '', 'AppData', 'LocalLow');
const CATALOG_PATH = path.join(LOCAL_LOW, 'ProjectMoon', 'LimbusCompany', 'com.unity.addressables', 'catalog_S1.bin');
const CACHE_ROOT = path.join(LOCAL_LOW, 'Unity', 'ProjectMoon_LimbusCompany');
const OUT_DIR = path.join(PROJECT_ROOT, 'assets', 'portraits');

// --- CRC32 & Minimal PNG Encoder ---
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}
function encodePNG(width, height, rgb, channels = 3) {
  const stride = width * channels;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 1; // Sub filter for better compression
    const srcRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? rgb[srcRow + x - channels] : 0;
      raw[rowStart + 1 + x] = (rgb[srcRow + x] - left) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = channels === 4 ? 6 : 2; // RGBA or RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

// --- Texture Decoders (Output: top-down RGB24 buffer) ---
function decodeRGB565(c) {
  const r = ((c >> 11) & 31);
  const g = ((c >> 5) & 63);
  const b = (c & 31);
  return [(r << 3) | (r >> 2), (g << 2) | (g >> 4), (b << 3) | (b >> 2)];
}

function decodeDXT(buf, width, height, isDXT5) {
  const out = Buffer.alloc(width * height * 3);
  const bw = Math.ceil(width / 4);
  const bh = Math.ceil(height / 4);
  const blockSize = isDXT5 ? 16 : 8;
  let off = 0;
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const cOff = isDXT5 ? off + 8 : off;
      const c0 = buf.readUInt16LE(cOff);
      const c1 = buf.readUInt16LE(cOff + 2);
      const bits = buf.readUInt32LE(cOff + 4);
      const [r0, g0, b0] = decodeRGB565(c0);
      const [r1, g1, b1] = decodeRGB565(c1);
      const pal = [
        [r0, g0, b0],
        [r1, g1, b1],
        (isDXT5 || c0 > c1)
          ? [Math.round((2 * r0 + r1) / 3), Math.round((2 * g0 + g1) / 3), Math.round((2 * b0 + b1) / 3)]
          : [(r0 + r1) >> 1, (g0 + g1) >> 1, (b0 + b1) >> 1],
        (isDXT5 || c0 > c1)
          ? [Math.round((r0 + 2 * r1) / 3), Math.round((g0 + 2 * g1) / 3), Math.round((b0 + 2 * b1) / 3)]
          : [0, 0, 0],
      ];
      for (let py = 0; py < 4; py++) {
        const y = by * 4 + py;
        if (y >= height) continue;
        const flipY = height - 1 - y;
        for (let px = 0; px < 4; px++) {
          const x = bx * 4 + px;
          if (x >= width) continue;
          const idx = (bits >>> ((py * 4 + px) * 2)) & 3;
          const dst = (flipY * width + x) * 3;
          out[dst] = pal[idx][0];
          out[dst + 1] = pal[idx][1];
          out[dst + 2] = pal[idx][2];
        }
      }
      off += blockSize;
    }
  }
  return out;
}

function decodeTextureToRGB(raw, width, height, format) {
  if (format === 3) { // RGB24 (bottom-up)
    const out = Buffer.alloc(width * height * 3);
    const rowBytes = width * 3;
    for (let y = 0; y < height; y++) {
      raw.copy(out, (height - 1 - y) * rowBytes, y * rowBytes, (y + 1) * rowBytes);
    }
    return out;
  }
  if (format === 4) { // RGBA32 (bottom-up)
    const out = Buffer.alloc(width * height * 3);
    for (let y = 0; y < height; y++) {
      const dstRow = (height - 1 - y) * width * 3;
      const srcRow = y * width * 4;
      for (let x = 0; x < width; x++) {
        out[dstRow + x * 3] = raw[srcRow + x * 4];
        out[dstRow + x * 3 + 1] = raw[srcRow + x * 4 + 1];
        out[dstRow + x * 3 + 2] = raw[srcRow + x * 4 + 2];
      }
    }
    return out;
  }
  if (format === 10) return decodeDXT(raw, width, height, false);
  if (format === 12) return decodeDXT(raw, width, height, true);
  throw new Error('Unsupported textureFormat: ' + format);
}

// Bilinear resize (and optional center-crop to portrait aspect if landscape 1920x1080)
function resizeRGB(src, sw, sh, dw, dh) {
  const dst = Buffer.alloc(dw * dh * 3);
  const xRatio = sw / dw;
  const yRatio = sh / dh;
  for (let y = 0; y < dh; y++) {
    const sy = (y + 0.5) * yRatio - 0.5;
    const y0 = Math.max(0, Math.min(sh - 1, Math.floor(sy)));
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = Math.max(0, sy - y0);
    for (let x = 0; x < dw; x++) {
      const sx = (x + 0.5) * xRatio - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(sx)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = Math.max(0, sx - x0);
      const i00 = (y0 * sw + x0) * 3;
      const i10 = (y0 * sw + x1) * 3;
      const i01 = (y1 * sw + x0) * 3;
      const i11 = (y1 * sw + x1) * 3;
      const di = (y * dw + x) * 3;
      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] * (1 - wx) + src[i10 + c] * wx;
        const bot = src[i01 + c] * (1 - wx) + src[i11 + c] * wx;
        dst[di + c] = Math.round(top * (1 - wy) + bot * wy);
      }
    }
  }
  return dst;
}

function cropRGB(src, sw, sh, cx, cy, cw, ch) {
  const dst = Buffer.alloc(cw * ch * 3);
  for (let y = 0; y < ch; y++) {
    const sOff = ((cy + y) * sw + cx) * 3;
    src.copy(dst, y * cw * 3, sOff, sOff + cw * 3);
  }
  return dst;
}

function savePortraitPNG(outPath, raw, width, height, format) {
  let rgb = decodeTextureToRGB(raw, width, height, format);
  let w = width, h = height;
  // If landscape full CG (e.g. 1920x1080), center-crop to 2:3 portrait
  if (w > h * 1.2) {
    const cw = Math.round(h * 0.66);
    const cx = Math.floor((w - cw) / 2);
    rgb = cropRGB(rgb, w, h, cx, 0, cw, h);
    w = cw;
  }
  // Downscale cleanly to max 270px wide for crisp, fast-loading cards
  const targetW = Math.min(w, 270);
  if (targetW < w) {
    const targetH = Math.round(h * (targetW / w));
    rgb = resizeRGB(rgb, w, h, targetW, targetH);
    w = targetW;
    h = targetH;
  }
  const png = encodePNG(w, h, rgb, 3);
  fs.writeFileSync(outPath, png);
}

// --- Selective UnityFS Reader (decompresses ONLY needed LZ4 blocks!) ---
function lz4Decompress(src, uncompressedSize) {
  const dst = Buffer.alloc(uncompressedSize);
  let sp = 0, dp = 0;
  while (sp < src.length) {
    const token = src[sp++];
    let litLen = token >> 4;
    if (litLen === 15) { let b; do { b = src[sp++]; litLen += b; } while (b === 255); }
    src.copy(dst, dp, sp, sp + litLen);
    sp += litLen; dp += litLen;
    if (sp >= src.length) break;
    const offset = src[sp] | (src[sp + 1] << 8); sp += 2;
    let matchLen = (token & 0x0f) + 4;
    if ((token & 0x0f) === 15) { let b; do { b = src[sp++]; matchLen += b; } while (b === 255); }
    let mp = dp - offset;
    for (let i = 0; i < matchLen; i++) dst[dp++] = dst[mp++];
  }
  return dst;
}

function readCString(buf, pos) {
  const end = buf.indexOf(0, pos);
  return [buf.slice(pos, end).toString('utf8'), end + 1];
}

class LazyUnityFS {
  constructor(bundlePath) {
    this.fd = fs.openSync(bundlePath, 'r');
    this.fileSize = fs.fstatSync(this.fd).size;
    const hdr = Buffer.alloc(Math.min(512, this.fileSize));
    fs.readSync(this.fd, hdr, 0, hdr.length, 0);
    let pos = 0;
    let sig; [sig, pos] = readCString(hdr, pos);
    if (sig !== 'UnityFS') throw new Error('Not UnityFS: ' + bundlePath);
    const fmtVer = hdr.readUInt32BE(pos); pos += 4;
    [, pos] = readCString(hdr, pos);
    [, pos] = readCString(hdr, pos);
    pos += 8;
    const compInfoSize = hdr.readUInt32BE(pos); pos += 4;
    const uncompInfoSize = hdr.readUInt32BE(pos); pos += 4;
    const flags = hdr.readUInt32BE(pos); pos += 4;
    if (fmtVer >= 7) pos = (pos + 15) & ~15;

    const infoBuf = Buffer.alloc(compInfoSize);
    if (flags & 0x80) {
      fs.readSync(this.fd, infoBuf, 0, compInfoSize, this.fileSize - compInfoSize);
    } else {
      fs.readSync(this.fd, infoBuf, 0, compInfoSize, pos);
      pos += compInfoSize;
    }
    const ct = flags & 0x3f;
    const blocksInfo = ct === 0 ? infoBuf : lz4Decompress(infoBuf, uncompInfoSize);

    let bp = 16;
    const blockCount = blocksInfo.readInt32BE(bp); bp += 4;
    this.blocks = [];
    let uncompOff = 0;
    let compOff = (flags & 0x200) ? ((pos + 15) & ~15) : pos;
    for (let i = 0; i < blockCount; i++) {
      const uncompSize = blocksInfo.readUInt32BE(bp);
      const compSize = blocksInfo.readUInt32BE(bp + 4);
      const bflags = blocksInfo.readUInt16BE(bp + 8);
      bp += 10;
      this.blocks.push({ uncompOff, uncompSize, compOff, compSize, bflags });
      uncompOff += uncompSize;
      compOff += compSize;
    }
    const nodeCount = blocksInfo.readInt32BE(bp); bp += 4;
    this.nodes = [];
    for (let i = 0; i < nodeCount; i++) {
      const offset = Number(blocksInfo.readBigInt64BE(bp)); bp += 8;
      const size = Number(blocksInfo.readBigInt64BE(bp)); bp += 8;
      const nflags = blocksInfo.readUInt32BE(bp); bp += 4;
      let name; [name, bp] = readCString(blocksInfo, bp);
      this.nodes.push({ offset, size, flags: nflags, name });
    }
    this.blockCache = new Map();
  }

  getBlock(idx) {
    if (this.blockCache.has(idx)) return this.blockCache.get(idx);
    const b = this.blocks[idx];
    const raw = Buffer.alloc(b.compSize);
    fs.readSync(this.fd, raw, 0, b.compSize, b.compOff);
    const ct = b.bflags & 0x3f;
    const data = ct === 0 ? raw : lz4Decompress(raw, b.uncompSize);
    this.blockCache.set(idx, data);
    return data;
  }

  readRange(start, length) {
    const end = start + length;
    const out = Buffer.alloc(length);
    // Binary search first block
    let lo = 0, hi = this.blocks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.blocks[mid].uncompOff + this.blocks[mid].uncompSize <= start) lo = mid + 1;
      else hi = mid;
    }
    let outPos = 0;
    for (let i = lo; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      if (b.uncompOff >= end) break;
      const bData = this.getBlock(i);
      const copyStart = Math.max(0, start - b.uncompOff);
      const copyEnd = Math.min(b.uncompSize, end - b.uncompOff);
      bData.copy(out, outPos, copyStart, copyEnd);
      outPos += (copyEnd - copyStart);
    }
    return out;
  }

  close() {
    fs.closeSync(this.fd);
    this.blockCache.clear();
  }
}

function parseTex2DFromSF(sf, opos) {
  const nameLen = sf.readInt32LE(opos); opos += 4;
  const name = sf.slice(opos, opos + nameLen).toString('utf8'); opos += nameLen;
  opos = (opos + 3) & ~3;
  opos++; // m_IsAlphaChannelOptional
  opos = (opos + 3) & ~3;
  const width = sf.readInt32LE(opos); opos += 4;
  const height = sf.readInt32LE(opos); opos += 4;
  const completeImageSize = sf.readUInt32LE(opos); opos += 4;
  opos += 4; // mipsStripped
  const textureFormat = sf.readInt32LE(opos); opos += 4;
  opos += 4; // mipCount
  opos += 3; // isReadable, isPreProcessed, ignoreMipmapLimit
  opos = (opos + 3) & ~3;
  const mipGroupLen = sf.readInt32LE(opos); opos += 4 + mipGroupLen;
  opos = (opos + 3) & ~3;
  opos++; // streamingMipmaps
  opos = (opos + 3) & ~3;
  opos += 12; // streamingPriority, imageCount, texDim
  opos += 24; // GLTextureSettings
  opos += 8;  // lightmapFormat, colorSpace
  const platBlobLen = sf.readInt32LE(opos); opos += 4 + platBlobLen;
  opos = (opos + 3) & ~3;
  const imgDataLen = sf.readInt32LE(opos); opos += 4;
  const inlineData = imgDataLen > 0 ? sf.slice(opos, opos + imgDataLen) : null;
  opos += imgDataLen;
  opos = (opos + 3) & ~3;
  const streamOffset = Number(sf.readBigUInt64LE(opos)); opos += 8;
  const streamSize = sf.readUInt32LE(opos); opos += 4;
  const streamPathLen = sf.readInt32LE(opos); opos += 4;
  const streamPath = sf.slice(opos, opos + streamPathLen).toString('utf8');
  return { name, width, height, completeImageSize, textureFormat, inlineData, streamOffset, streamSize, streamPath };
}

function scanSerializedFileTextures(sf, namePredicate) {
  let pos = 8;
  const version = sf.readUInt32BE(pos); pos += 4;
  let dataOffset = sf.readUInt32BE(pos); pos += 4;
  pos += 4;
  if (version >= 22) {
    pos += 12;
    dataOffset = Number(sf.readBigInt64BE(pos)); pos += 8;
    pos += 8;
  }
  const rI32 = () => { const v = sf.readInt32LE(pos); pos += 4; return v; };
  const rU32 = () => { const v = sf.readUInt32LE(pos); pos += 4; return v; };
  const rI64 = () => { const v = Number(sf.readBigInt64LE(pos)); pos += 8; return v; };
  [, pos] = readCString(sf, pos);
  pos += 4;
  const enableTypeTree = sf[pos++] !== 0;
  const typeCount = rI32();
  const types = [];
  for (let i = 0; i < typeCount; i++) {
    const classId = rI32();
    pos += 3;
    if (classId === 114) pos += 16;
    pos += 16;
    if (enableTypeTree) {
      const nc = rI32(), sb = rI32();
      pos += nc * (version >= 19 ? 32 : 24) + sb;
      if (version >= 21) { const dc = rI32(); pos += dc * 4; }
    }
    types.push(classId);
  }
  const objCount = rI32();
  const found = [];
  for (let i = 0; i < objCount; i++) {
    pos = (pos + 3) & ~3;
    rI64();
    const byteStart = version >= 22 ? rI64() : rU32();
    rU32();
    const typeId = rI32();
    if (types[typeId] === 28) {
      const opos = dataOffset + byteStart;
      const nameLen = sf.readInt32LE(opos);
      if (nameLen > 0 && nameLen < 120) {
        const name = sf.slice(opos + 4, opos + 4 + nameLen).toString('utf8');
        if (namePredicate(name)) {
          found.push(parseTex2DFromSF(sf, opos));
        }
      }
    }
  }
  return found;
}

function pickBestTexture(textures, idStr) {
  const priority = [
    `${idStr}_gacksung_info`,
    `${idStr}_normal_info`,
    `${idStr}_gacksung_profile`,
    `${idStr}_normal_profile`,
    `${idStr}_gacksung`,
    `${idStr}_normal`,
  ];
  for (const name of priority) {
    const t = textures.find(x => x.name === name);
    if (t) return t;
  }
  return null;
}

function buildHashToCachePathMap() {
  const map = new Map();
  for (const folder of fs.readdirSync(CACHE_ROOT)) {
    const sub = path.join(CACHE_ROOT, folder);
    try {
      for (const h of fs.readdirSync(sub)) {
        const dataPath = path.join(sub, h, '__data');
        if (fs.existsSync(dataPath)) map.set(h, dataPath);
      }
    } catch {}
  }
  return map;
}

function extractFromBundle(bundlePath, targetIds, extracted) {
  const ufs = new LazyUnityFS(bundlePath);
  try {
    const sfNode = ufs.nodes.find(n => !n.name.endsWith('.resS') && !n.name.endsWith('.resource'));
    const resNode = ufs.nodes.find(n => n.name.endsWith('.resS'));
    if (!sfNode) return;
    const sfBuf = ufs.readRange(sfNode.offset, sfNode.size);
    const idSet = new Set(targetIds.map(String));
    const textures = scanSerializedFileTextures(sfBuf, name => {
      const m = name.match(/^(1\d{4})_(?:gacksung|normal)(?:_info|_profile)?$/);
      return m && idSet.has(m[1]);
    });
    const byId = new Map();
    for (const t of textures) {
      const idStr = t.name.slice(0, 5);
      if (!byId.has(idStr)) byId.set(idStr, []);
      byId.get(idStr).push(t);
    }
    for (const [idStr, list] of byId.entries()) {
      const best = pickBestTexture(list, idStr);
      if (!best) continue;
      let raw = best.inlineData;
      if (!raw && resNode && best.streamSize > 0) {
        raw = ufs.readRange(resNode.offset + best.streamOffset, best.streamSize);
      }
      if (!raw) continue;
      savePortraitPNG(path.join(OUT_DIR, `${idStr}.png`), raw, best.width, best.height, best.textureFormat);
      extracted.set(Number(idStr), best.name);
    }
  } finally {
    ufs.close();
  }
}

function extractFromResourcesAssets(remainingIds, extracted) {
  const resAssetsPath = path.join(GAME_DIR, 'LimbusCompany_Data', 'resources.assets');
  const resSPath = path.join(GAME_DIR, 'LimbusCompany_Data', 'resources.assets.resS');
  const sfBuf = fs.readFileSync(resAssetsPath);
  const resFd = fs.openSync(resSPath, 'r');
  try {
    const idSet = new Set(remainingIds.map(String));
    const textures = scanSerializedFileTextures(sfBuf, name => {
      const m = name.match(/^(1\d{4})_(?:gacksung|normal)(?:_info|_profile)?$/);
      return m && idSet.has(m[1]);
    });
    const byId = new Map();
    for (const t of textures) {
      const idStr = t.name.slice(0, 5);
      if (!byId.has(idStr)) byId.set(idStr, []);
      byId.get(idStr).push(t);
    }
    for (const [idStr, list] of byId.entries()) {
      const best = pickBestTexture(list, idStr);
      if (!best) continue;
      let raw = best.inlineData;
      if (!raw && best.streamSize > 0) {
        raw = Buffer.alloc(best.streamSize);
        fs.readSync(resFd, raw, 0, best.streamSize, best.streamOffset);
      }
      if (!raw) continue;
      savePortraitPNG(path.join(OUT_DIR, `${idStr}.png`), raw, best.width, best.height, best.textureFormat);
      extracted.set(Number(idStr), best.name + ' (resources.assets)');
    }
  } finally {
    fs.closeSync(resFd);
  }
}

function main() {
  const t0 = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const db = JSON.parse(fs.readFileSync(path.join(PROJECT_ROOT, 'data', 'database.json'), 'utf8'));
  const allIds = db.identities.map(x => x.id);

  console.log(`Extracting portraits for ${allIds.length} identities...`);
  const catStr = fs.readFileSync(CATALOG_PATH, 'latin1');
  const hashMap = buildHashToCachePathMap();
  const extracted = new Map();

  // 1. Extract from individual p1XXXX_assets_all_<hash>.bundle files
  const pBundleRe = /p(1\d{4})_assets_all_([0-9a-f]{32})\.bundle/g;
  const pBundles = new Map();
  let m;
  while ((m = pBundleRe.exec(catStr)) !== null) {
    pBundles.set(Number(m[1]), m[2]);
  }
  console.log(`Found ${pBundles.size} p1XXXX bundles in catalog.`);

  let pCount = 0;
  for (const id of allIds) {
    const hash = pBundles.get(id);
    if (!hash) continue;
    const bundlePath = hashMap.get(hash);
    if (!bundlePath) continue;
    try {
      extractFromBundle(bundlePath, [id], extracted);
      pCount++;
    } catch (e) {
      console.warn(`Failed p${id}:`, e.message);
    }
  }
  console.log(`Extracted ${extracted.size} portraits from ${pCount} p1XXXX bundles (${((Date.now() - t0) / 1000).toFixed(1)}s)`);

  // 2. Extract remaining from unitsprite_s1_0 and Season 1 patch bundles (s1_230*)
  let remaining = allIds.filter(id => !extracted.has(id));
  if (remaining.length > 0) {
    const extraRe = /(?:unitsprite_s1_0|s1_230\d{3}(?:_unitsprite|_fix)?)_assets_all_([0-9a-f]{32})\.bundle/g;
    const extraHashes = new Set();
    while ((m = extraRe.exec(catStr)) !== null) extraHashes.add(m[1]);
    console.log(`Scanning ${extraHashes.size} Season 1 / unitsprite bundles for ${remaining.length} remaining IDs...`);
    for (const h of extraHashes) {
      remaining = allIds.filter(id => !extracted.has(id));
      if (remaining.length === 0) break;
      const bp = hashMap.get(h);
      if (!bp) continue;
      try {
        extractFromBundle(bp, remaining, extracted);
      } catch (e) {
        console.warn('Skipped bundle', h, e.message);
      }
    }
    console.log(`Total extracted after Season 1 bundles: ${extracted.size} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }

  // 3. Extract remaining from resources.assets
  remaining = allIds.filter(id => !extracted.has(id));
  if (remaining.length > 0) {
    console.log(`Scanning resources.assets for ${remaining.length} remaining IDs...`);
    extractFromResourcesAssets(remaining, extracted);
    console.log(`Total extracted after resources.assets: ${extracted.size} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  }

  remaining = allIds.filter(id => !extracted.has(id));
  console.log(`\nDone in ${((Date.now() - t0) / 1000).toFixed(1)}s! Extracted ${extracted.size}/${allIds.length} portraits.`);
  if (remaining.length > 0) {
    console.log('Missing portraits:', remaining);
  }
}

main();
