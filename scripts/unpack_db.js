const fs = require('fs');
const path = require('path');

// ============================================================================
// Limbus Company Static Data & Schema Craft (Limtochess) Database Unpacker
// ============================================================================

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DEFAULT_GAME_DIR = 'H:/SteamLibrary/steamapps/common/Limbus Company';
const DEFAULT_LOCAL_LOW = path.join(process.env.USERPROFILE || '', 'AppData', 'LocalLow');

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  return idx !== -1 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const GAME_DIR = getArg('--game-dir', DEFAULT_GAME_DIR);
const STATIC_DIR_ARG = getArg('--static-dir', '');
const LOC_JP_DIR = path.join(GAME_DIR, 'LimbusCompany_Data', 'Assets', 'Resources_moved', 'Localize', 'jp');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, ''));
}

// --- Minimal UnityFS + SerializedFile TextAsset Extractor ---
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

function extractTextAssetsFromBundle(bundlePath) {
  const buf = fs.readFileSync(bundlePath);
  let pos = 0;
  let signature, formatVersion;
  [signature, pos] = readCString(buf, pos);
  if (signature !== 'UnityFS') throw new Error('Not a UnityFS bundle: ' + bundlePath);
  formatVersion = buf.readUInt32BE(pos); pos += 4;
  [, pos] = readCString(buf, pos);
  [, pos] = readCString(buf, pos);
  pos += 8; // size
  const compInfoSize = buf.readUInt32BE(pos); pos += 4;
  const uncompInfoSize = buf.readUInt32BE(pos); pos += 4;
  const flags = buf.readUInt32BE(pos); pos += 4;
  if (formatVersion >= 7) pos = (pos + 15) & ~15;

  const blocksInfoBytes = (flags & 0x80)
    ? buf.slice(buf.length - compInfoSize)
    : buf.slice(pos, pos + compInfoSize);
  if (!(flags & 0x80)) pos += compInfoSize;

  const ct = flags & 0x3f;
  const blocksInfo = ct === 0 ? blocksInfoBytes : lz4Decompress(blocksInfoBytes, uncompInfoSize);

  let bp = 16;
  const blockCount = blocksInfo.readInt32BE(bp); bp += 4;
  const blocks = [];
  for (let i = 0; i < blockCount; i++) {
    blocks.push({
      uncompSize: blocksInfo.readUInt32BE(bp),
      compSize: blocksInfo.readUInt32BE(bp + 4),
      bflags: blocksInfo.readUInt16BE(bp + 8),
    });
    bp += 10;
  }
  const nodeCount = blocksInfo.readInt32BE(bp); bp += 4;
  const nodes = [];
  for (let i = 0; i < nodeCount; i++) {
    const offset = Number(blocksInfo.readBigInt64BE(bp)); bp += 8;
    const nsize = Number(blocksInfo.readBigInt64BE(bp)); bp += 8;
    const nflags = blocksInfo.readUInt32BE(bp); bp += 4;
    let name; [name, bp] = readCString(blocksInfo, bp);
    nodes.push({ offset, size: nsize, flags: nflags, name });
  }
  if (flags & 0x200) pos = (pos + 15) & ~15;

  const chunks = [];
  for (const b of blocks) {
    const raw = buf.slice(pos, pos + b.compSize); pos += b.compSize;
    const bct = b.bflags & 0x3f;
    chunks.push(bct === 0 ? raw : lz4Decompress(raw, b.uncompSize));
  }
  const data = Buffer.concat(chunks);
  const assets = new Map();

  for (const n of nodes) {
    if (n.name.endsWith('.resS') || n.name.endsWith('.resource')) continue;
    const sf = data.slice(n.offset, n.offset + n.size);
    let p = 0;
    p += 8;
    const version = sf.readUInt32BE(p); p += 4;
    let dataOffset = sf.readUInt32BE(p); p += 4;
    p += 4; // endianness + reserved
    if (version >= 22) {
      p += 12;
      dataOffset = Number(sf.readBigInt64BE(p)); p += 8;
      p += 8;
    }
    const rI32 = () => { const v = sf.readInt32LE(p); p += 4; return v; };
    const rU32 = () => { const v = sf.readUInt32LE(p); p += 4; return v; };
    const rI64 = () => { const v = Number(sf.readBigInt64LE(p)); p += 8; return v; };

    [, p] = readCString(sf, p);
    p += 4;
    const enableTypeTree = sf[p++] !== 0;
    const typeCount = rI32();
    const types = [];
    for (let i = 0; i < typeCount; i++) {
      const classId = rI32();
      p += 3;
      if (classId === 114) p += 16;
      p += 16;
      if (enableTypeTree) {
        const nc = rI32(), sb = rI32();
        p += nc * (version >= 19 ? 32 : 24) + sb;
        if (version >= 21) { const dc = rI32(); p += dc * 4; }
      }
      types.push(classId);
    }
    const objCount = rI32();
    for (let i = 0; i < objCount; i++) {
      p = (p + 3) & ~3;
      rI64();
      const byteStart = version >= 22 ? rI64() : rU32();
      rU32();
      const typeId = rI32();
      if (types[typeId] === 49) {
        let opos = dataOffset + byteStart;
        const nameLen = sf.readInt32LE(opos); opos += 4;
        const name = sf.slice(opos, opos + nameLen).toString('utf8'); opos += nameLen;
        opos = (opos + 3) & ~3;
        const scriptLen = sf.readInt32LE(opos); opos += 4;
        const text = sf.slice(opos, opos + scriptLen).toString('utf8');
        assets.set(name, text);
      }
    }
  }
  return assets;
}

function findStaticBundle() {
  const catalogPath = path.join(DEFAULT_LOCAL_LOW, 'ProjectMoon', 'LimbusCompany', 'com.unity.addressables', 'catalog_S1.bin');
  const cacheRoot = path.join(DEFAULT_LOCAL_LOW, 'Unity', 'ProjectMoon_LimbusCompany');
  const catStr = fs.readFileSync(catalogPath, 'latin1');
  const m = catStr.match(/static_s1_0_assets_all_([0-9a-f]{32})\.bundle/);
  if (!m) throw new Error('Could not find static_s1_0 bundle hash in catalog_S1.bin');
  const hash = m[1];
  for (const folder of fs.readdirSync(cacheRoot)) {
    const candidate = path.join(cacheRoot, folder, hash, '__data');
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error('Could not find cached static_s1_0 bundle with hash ' + hash);
}

function loadStaticAssets() {
  if (STATIC_DIR_ARG && fs.existsSync(STATIC_DIR_ARG)) {
    console.log('Loading static JSONs from:', STATIC_DIR_ARG);
    const map = new Map();
    for (const f of fs.readdirSync(STATIC_DIR_ARG)) {
      if (f.endsWith('.json')) {
        map.set(f.replace(/\.json$/, ''), fs.readFileSync(path.join(STATIC_DIR_ARG, f), 'utf8'));
      }
    }
    return map;
  }
  const bundlePath = findStaticBundle();
  console.log('Unpacking static bundle:', bundlePath);
  return extractTextAssetsFromBundle(bundlePath);
}

function parseAssetJson(assetsMap, name) {
  const txt = assetsMap.get(name);
  if (!txt) return null;
  return JSON.parse(txt.replace(/^\uFEFF/, ''));
}

// --- Main Build ---
function main() {
  const staticAssets = loadStaticAssets();

  // 1. Load all personality static definitions
  const persMap = new Map();
  for (const [name, txt] of staticAssets.entries()) {
    if (/^personality-(?:\d\d|a1c.*)$/.test(name)) {
      const d = JSON.parse(txt.replace(/^\uFEFF/, ''));
      for (const p of (d.list || [])) persMap.set(p.id, p);
    }
  }

  // 2. Load all personality skills static definitions
  const skillMap = new Map();
  for (const [name, txt] of staticAssets.entries()) {
    if (/^personality-skill-(?:\d\d|a1c.*)$/.test(name)) {
      const d = JSON.parse(txt.replace(/^\uFEFF/, ''));
      for (const s of (d.list || [])) skillMap.set(s.id, s);
    }
  }

  // 3. Load Schema Craft catalog & synergies
  const schemaCatalog = parseAssetJson(staticAssets, 'schema-craft-catalog').list[0];
  const schemaSynergyRaw = parseAssetJson(staticAssets, 'schema-craft-synergy').list;

  // 4. Load JP Localization
  const jpChars = readJson(path.join(LOC_JP_DIR, 'JP_Characters.json')).dataList;
  const sinners = jpChars.filter(c => c.id >= 1 && c.id <= 12).sort((a, b) => a.id - b.id);
  const sinnerNameMap = new Map(sinners.map(c => [c.id, c.name]));

  const jpPersMap = new Map();
  for (const f of fs.readdirSync(LOC_JP_DIR)) {
    if (/^JP_Personalities.*\.json$/.test(f)) {
      const d = readJson(path.join(LOC_JP_DIR, f));
      for (const p of (d.dataList || [])) jpPersMap.set(p.id, p);
    }
  }

  const jpSkillMap = new Map();
  for (const f of fs.readdirSync(LOC_JP_DIR)) {
    if (/^JP_Skills_personality-.*\.json$/.test(f)) {
      const d = readJson(path.join(LOC_JP_DIR, f));
      for (const s of (d.dataList || [])) {
        const levels = s.levelList || [];
        const top = levels[levels.length - 1] || {};
        jpSkillMap.set(s.id, top.name || '');
      }
    }
  }

  const jpLimtoUI = new Map();
  for (const item of readJson(path.join(LOC_JP_DIR, 'JP_LimtochessUI.json')).dataList) {
    jpLimtoUI.set(item.id, item.content);
  }

  const assocNameMap = new Map();
  const assocFilter = readJson(path.join(LOC_JP_DIR, 'JP_FormationNameEtcFilter.json')).dataList;
  for (const item of assocFilter) {
    if (item.id.startsWith('formation_name_filter_Etc_')) {
      assocNameMap.set(item.id.replace('formation_name_filter_Etc_', ''), item.content);
    }
  }
  for (const f of fs.readdirSync(LOC_JP_DIR)) {
    if (/^JP_UnitKeyword.*\.json$/.test(f)) {
      for (const item of readJson(path.join(LOC_JP_DIR, f)).dataList || []) {
        if (!assocNameMap.has(item.id)) assocNameMap.set(item.id, item.content);
      }
    }
  }
  for (const item of readJson(path.join(LOC_JP_DIR, 'JP_AssociationName.json')).dataList) {
    assocNameMap.set(item.id.replace('associationName_', ''), item.content);
  }
  // Extra clean fallbacks for Limtochess-specific association codes
  const assocFallback = {
    LIMBUS_COMPANY_LCB: 'LCB',
    LIMBUS_COMPANY_LCC: 'LCCB',
    LIMBUS_COMPANY_LCE: 'LCE',
    SPIDER_HOUSE: '蜘蛛の巣',
    MIDDLE_FINGER: '中指',
    THUMB_FINGER: '親指',
    INDEX_FINGER: '人差し指',
    RING_FINGER: '薬指',
    RING_FINGER_POINTILLISM: '薬指 点描派',
    RING_FINGER_FAUVISM: '薬指 野獣派',
    RING_FINGER_PHYSICAL: '薬指',
    LITTLE_FINGER: '小指',
    LE_NOIR: 'ル・ノワール',
    LE_ROUGE: 'ル・ルージュ',
    SISYPHE: 'シシュポス',
    WEDGE: '楔事務所',
    DAWN: '夜明事務所',
    FULL_STOP: '終止符事務所',
    LA_MANCHA_LAND: 'ラ・マンチャランド',
    PEQUOD_CREW: 'ピークォド号',
    MOLAR: '奥歯事務所',
    MULTI_CRACK: 'マルチクラック事務所',
    BACKSTREET_COOK: 'りょ・ミ・パ',
    HOOK_OFFICE: '鉤事務所',
    FANG_HUNT: '牙狩り事務所',
    TROUBLE_SHOOTER: 'バラのスパナ工房',
    DEAD_RABBITS: 'デッドラビッツ',
    LINTON: 'エドガー家',
    WILD_HUNT: 'ワイルドハント',
    KONG_KONG: 'ぽんぽん派',
    K_CORP: 'K社',
    S_CORP: 'S社',
    N_CORP_FNATIC: 'N社の狂信者',
    FAMILY_GA: '賈家',
    FAMILY_GA_CANCELED: '鴻園の君主',
    BLACK_BEAST_HORSE: '黒獣 - 午',
    BLACK_BEAST_RABBIT: '黒獣 - 卯',
    BLACK_BEAST_SHEEP: '黒獣 - 未',
    BLACK_BEAST_CHICKEN: '黒獣 - 酉',
    BLACK_BEAST_SNAKE: '黒獣 - 巳',
    BLACK_BEAST_OX: '黒獣 - 丑',
    BLACK_BEAST_MONKEY: '黒獣 - 申',
  };
  for (const [k, v] of Object.entries(assocFallback)) {
    if (!assocNameMap.has(k)) assocNameMap.set(k, v);
  }

  // 5. Build Synergy index
  const synergies = [];
  const persSynergyMap = new Map(); // personalityId -> Map<synergyId, {id, name, maxStrength}>

  for (const syn of schemaSynergyRaw) {
    const name = jpLimtoUI.get(syn.nameKey) || syn.id;
    const memberSet = new Set();
    const strengthByMember = new Map();
    const addMember = (pid, str) => {
      if (!pid) return;
      memberSet.add(pid);
      strengthByMember.set(pid, Math.max(strengthByMember.get(pid) || 0, str || 1));
    };
    for (const link of (syn.links || [])) {
      if (link.a?.personalityId) addMember(link.a.personalityId, link.strength);
      if (link.b?.personalityId) addMember(link.b.personalityId, link.strength);
      if (Array.isArray(link.a?.memberIds)) link.a.memberIds.forEach(id => addMember(id, link.strength));
      if (Array.isArray(link.b?.memberIds)) link.b.memberIds.forEach(id => addMember(id, link.strength));
    }
    const members = [...memberSet].sort((a, b) => a - b);
    synergies.push({ id: syn.id, name, members });
    for (const pid of members) {
      if (!persSynergyMap.has(pid)) persSynergyMap.set(pid, []);
      persSynergyMap.get(pid).push({ id: syn.id, name, strength: strengthByMember.get(pid) || 1 });
    }
  }

  // 6. Helper to extract final (Uptie 4) skill stats
  function resolveSkill(skillId, count) {
    const sk = skillMap.get(skillId);
    if (!sk) return null;
    let merged = {};
    for (const lv of (sk.skillData || [])) {
      merged = { ...merged, ...lv };
    }
    const coins = merged.coinList || [];
    return {
      id: skillId,
      tier: sk.skillTier || 0,
      count: count || 0,
      name: jpSkillMap.get(skillId) || '',
      atkType: merged.atkType || null,
      defType: merged.defType || 'ATTACK',
      sin: merged.attributeType || null,
      basePower: merged.defaultValue ?? null,
      coinPower: coins[0]?.scale ?? null,
      coinCount: coins.length,
    };
  }

  function getSeasonInfo(season) {
    if (!season || season === 0) return { code: 'standard', label: '標準', num: 0 };
    if (season >= 9100) return { code: 'walpurgis', label: 'ヴァルプルギスの夜', num: season };
    return { code: 's' + season, label: `シーズン${season}`, num: season };
  }

  // 7. Build all 197 identities
  const KEYWORD_ORDER = ['Combustion', 'Laceration', 'Vibration', 'Burst', 'Sinking', 'Breath', 'Charge'];
  const identities = [];

  for (const sp of schemaCatalog.personalityList) {
    const id = sp.personalityId;
    const p = persMap.get(id);
    const loc = jpPersMap.get(id);
    if (!p || !loc) {
      console.warn('Skipping incomplete ID:', id);
      continue;
    }

    const coreSkills = [];
    const atkCounts = { SLASH: 0, PENETRATE: 0, HIT: 0 };
    for (const a of (p.attributeList || [])) {
      if ((a.number || 0) > 0) {
        const rs = resolveSkill(a.skillId, a.number);
        if (rs) {
          coreSkills.push(rs);
          if (rs.atkType && atkCounts[rs.atkType] !== undefined) {
            atkCounts[rs.atkType] += a.number;
          }
        }
      }
    }
    coreSkills.sort((a, b) => (a.tier - b.tier) || (b.count - a.count));

    const defSkills = (p.defenseSkillIDList || []).map(did => resolveSkill(did, 1)).filter(Boolean);
    const atkTypes = ['SLASH', 'PENETRATE', 'HIT'].filter(t => atkCounts[t] > 0);
    const primaryAtk = ['SLASH', 'PENETRATE', 'HIT'].reduce((best, cur) => atkCounts[cur] > atkCounts[best] ? cur : best, 'SLASH');

    const keywords = KEYWORD_ORDER.filter(k => (sp.keywords || []).includes(k));
    const assocList = (sp.associations || []).map(code => ({
      code,
      name: assocNameMap.get(code) || code,
    }));

    const resist = {};
    for (const r of (p.resistInfo?.atkResistList || [])) {
      resist[r.type] = r.value;
    }

    const minSpeed = (p.minSpeedList || [])[p.minSpeedList.length - 1] ?? null;
    const maxSpeed = (p.maxSpeedList || [])[p.maxSpeedList.length - 1] ?? null;
    const seasonInfo = getSeasonInfo(p.season);

    identities.push({
      id,
      sinnerId: p.characterId,
      sinnerName: sinnerNameMap.get(p.characterId) || loc.name,
      title: (loc.title || '').replace(/\r?\n/g, ' ').trim(),
      rank: p.rank,
      cost: sp.cost,
      season: p.season || 0,
      seasonCode: seasonInfo.code,
      seasonLabel: seasonInfo.label,
      updatedDate: p.updatedDate || 0,
      keywords,
      atkTypes,
      atkCounts,
      primaryAtk,
      skills: coreSkills,
      defenseSkills: defSkills,
      associations: assocList,
      synergies: persSynergyMap.get(id) || [],
      resist,
      speed: [minSpeed, maxSpeed],
      hpBase: p.hp?.defaultStat ?? null,
      hpPerLevel: p.hp?.incrementByLevel ?? null,
      portrait: `assets/portraits/${id}.jpg`,
    });
  }

  // Sort default by release date descending, then id descending
  identities.sort((a, b) => (b.updatedDate - a.updatedDate) || (b.id - a.id));

  const db = {
    meta: {
      generatedAt: new Date().toISOString(),
      totalIdentities: identities.length,
      sinners,
      keywords: [
        { id: 'Combustion', jp: '火傷', zh: '燒傷', color: '#e85d26' },
        { id: 'Laceration', jp: '出血', zh: '流血', color: '#d93848' },
        { id: 'Vibration',  jp: '振動', zh: '震顫', color: '#d9a438' },
        { id: 'Burst',      jp: '破裂', zh: '破裂', color: '#38b57c' },
        { id: 'Sinking',    jp: '沈潜', zh: '沉淪', color: '#3d82d6' },
        { id: 'Breath',     jp: '呼吸', zh: '呼吸', color: '#6ec4c7' },
        { id: 'Charge',     jp: '充電', zh: '充能', color: '#36b5e8' },
      ],
      atkTypes: [
        { id: 'SLASH',     jp: '斬撃', zh: '斬擊' },
        { id: 'PENETRATE', jp: '貫通', zh: '貫通' },
        { id: 'HIT',       jp: '打撃', zh: '打擊' },
      ],
      sins: {
        CRIMSON:  { jp: '憤怒', color: '#c4322b' },
        SCARLET:  { jp: '色欲', color: '#d66824' },
        AMBER:    { jp: '怠惰', color: '#d4a328' },
        SHAMROCK: { jp: '暴食', color: '#5fa832' },
        AZURE:    { jp: '憂鬱', color: '#2b7ea8' },
        INDIGO:   { jp: '傲慢', color: '#3154a6' },
        VIOLET:   { jp: '嫉妬', color: '#7d3fa6' },
      },
    },
    synergies,
    identities,
  };

  const dataDir = path.join(PROJECT_ROOT, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'database.json'), JSON.stringify(db, null, 2), 'utf8');
  fs.writeFileSync(path.join(dataDir, 'database.js'), 'window.LIMBUS_DB = ' + JSON.stringify(db) + ';\n', 'utf8');

  console.log(`Successfully built database: ${identities.length} identities, ${synergies.length} schema-craft synergies.`);
  console.log('Output:', path.join(dataDir, 'database.json'));
}

main();
