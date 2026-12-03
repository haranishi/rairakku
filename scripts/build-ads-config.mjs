import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

// ID とラベルは広告の計測に使うブラウザ配信用の公開値で、シークレットではない。
const outDir = process.argv[2];
if (!outDir) {
  console.error('使い方: node scripts/build-ads-config.mjs <出力先のフォルダ>');
  process.exit(2);
}

// 手元の .env は process.env に混ぜず別に読む（空の export が .env の値を隠さないように）。シェルで export した値が先、.env が後。
let dotenv = {};
try {
  dotenv = parseEnv(readFileSync('.env', 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

function setting(name, pattern) {
  for (const source of [process.env, dotenv]) {
    for (const key of [name, 'NEXT_PUBLIC_' + name]) {
      const value = source[key];
      if (!value) continue;
      if (!pattern.test(value)) {
        console.error(`ads-config: ${key} の形式が不正です。`);
        process.exit(1);
      }
      return value;
    }
  }
}

const id = setting('GOOGLE_ADS_ID', /^AW-\d{9,12}$/);
const labels = {};
for (const kind of ['draft', 'consult']) {
  const label = setting('GOOGLE_ADS_LABEL_' + kind.toUpperCase(), /^[A-Za-z0-9_-]{10,30}$/);
  if (label) labels[kind] = label;
}
const kinds = Object.keys(labels);
const config = id && kinds.length ? { id, labels } : null;
writeFileSync(path.join(outDir, 'ads-config.js'),`window.LilacAdsConfig = ${JSON.stringify(config)};\n`);
if (config) {
  console.log(`ads-config: 有効（${id}、ラベル: ${kinds.join(', ')}）`);
} else if (id) {
  console.warn('ads-config: 警告：コンバージョンのラベルを1つ以上設定してください。');
  console.log('ads-config: 無効（ラベル未設定）');
} else {
  console.log('ads-config: 無効（GOOGLE_ADS_ID 未設定）');
}
