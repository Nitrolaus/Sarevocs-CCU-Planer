import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {productIdentity} from './product-identity.mjs';

const source = path.dirname(fileURLToPath(import.meta.url));
const [application, buildDir] = process.argv.slice(2);
function readManifest(file, expectedDigest) {
  const bytes = fs.readFileSync(path.join(source,file));
  if (expectedDigest && digest(bytes) !== expectedDigest) throw Error('Manifest pin mismatch: ' + file);
  const rows = bytes.toString('utf8').trim().split(/\r?\n/);
  const entries = new Map(), names = new Set();
  for (const row of rows) {
    const [name, size, hash] = row.split('\t');
    if (!/^[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*$/.test(name) ||
        name.split('/').some(segment => segment === '.' || segment === '..') ||
        !/^\d+$/.test(size) || !Number.isSafeInteger(Number(size)) ||
        !/^[a-f0-9]{64}$/.test(hash) || names.has(name.toLowerCase())) throw Error('Invalid manifest record: ' + file);
    names.add(name.toLowerCase());
    entries.set(name,{size:Number(size), hash});
  }
  return entries;
}
function digest(value) { return createHash('sha256').update(value).digest('hex'); }
function identifier(type, name) { return type + digest(name.toLowerCase()).slice(0,24); }
function guid(name) {
  if(name === 'install-product.txt') return '{1BC71A73-24CC-4AC1-BFE9-CCB7B4F36C63}';
  const h = digest('SarevocsCCUPlanerMSI|file|' + name.toLowerCase());
  return `{${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}}`;
}
const identity=productIdentity(JSON.parse(fs.readFileSync(path.join(source,'../../package.json'),'utf8')).version);
fs.writeFileSync(path.join(buildDir,'PackageIdentity.json'),JSON.stringify(identity,null,2)+'\n');
const manifest = readManifest('msi146.tsv');
const previous = readManifest('msi129.tsv','015cf909ce4fa65f8d83c8c89cc50ae83307bef9d5891cc3957f2acf16d73764');
const expectedFiles = new Set(previous.keys());
if (manifest.size !== expectedFiles.size || [...expectedFiles].some(name => !manifest.has(name))) {
  throw Error('The MSI payload must contain the existing components of the standalone application.');
}
const pins = JSON.parse(fs.readFileSync(path.join(source, 'cab-manifests.json'), 'utf8'));
const legacy = new Map(Object.entries(pins).map(([build, expectedDigest]) => {
  if (!/^[1-9]\d{1,2}$/.test(build) || !/^[a-f0-9]{64}$/.test(expectedDigest)) throw Error('Invalid legacy manifest pin');
  return [build, readManifest(`cab${build}.tsv`, expectedDigest)];
}));
const header = [
  '#pragma once',
  'struct KnownFile { const wchar_t* path; long long size; const char* sha; };',
  'struct KnownCabBuild { const wchar_t* version; std::span<const KnownFile> files; };',
  `constexpr wchar_t currentMsiVersion[] = L"${identity.version}";`,
];
for(const [id,entries] of [['currentMsiFiles',manifest], ['msi129',previous],
  ['msi145',readManifest('msi145.tsv','219203ebda1c54cda846d30cb544e9aab164aa1fd61f078a280c1920e264962f')],
  ['msi144',readManifest('msi144.tsv','31d41239e5d3da01bbfd36334c3c5046594c34cdac9c2a03716c4d72273b0526')],
  ['msi143',readManifest('msi143.tsv','ab22c4c8f8963f3c712a3727852f1c9473e3bf3638cb9cf089234e18f0b63340')],
  ['msi142',readManifest('msi142.tsv','7d217a578d0fb637e23433b7047da5565aee4871d54f5e933ebcfcd31bb6ed73')],
  ['msi141',readManifest('msi141.tsv','9b56e276cf37afae31f47a91d01c31a48a30025feae6ce866b620c4ce4da5fe3')],
  ['msi140',readManifest('msi140.tsv','018ee0e7d1df24f90cc607a234a3c5e6702f19bea2eec90d02fa6ff517e490c8')],
  ['msi139',readManifest('msi139.tsv','3b27c31a3c8583e9580f40a9482fa06d42b1dbf1c6c61925d4f6f6631024ec4a')],
  ['msi138',readManifest('msi138.tsv','a8a52a75dd91875d611f80283028b671723c3ebd2aff6b340daa78e8ddfbc39b')],
  ['msi137',readManifest('msi137.tsv','bb8329f0354f9b330abb7ed67c0d46ca007f64b15eec88b0c9fa0488706a3432')],
  ['msi136',readManifest('msi136.tsv','bd03d26c81af2ff5c9af96cf436b7f5c6270c93430d2aa3423c97fe04a57e9ce')],
  ['msi135',readManifest('msi135.tsv','4ad62e4964520de9446f96b5899b40d865937bc8f3c3b89671067b202b02e7fc')],
  ['msi134',readManifest('msi134.tsv','dd17ca3456bce0654c770bbeac4b929f91887e708270d0ba8f5d411f239e1241')],
  ['msi133',readManifest('msi133.tsv','6bed5dc514079def2a6ef3104a4086fbb256f32964f82f8c965ec2ed6b35d456')],
  ['msi132',readManifest('msi132.tsv','b71ffe65f1a1cdaa67f55c824ba394444635df7b7ba84d08710c168a14bbcddb')],
  ['msi131',readManifest('msi131.tsv','71598bb0a2d8e8b5fcc6f67b85a6185f6777b1f07a6347c4824caefaab6c1190')],
  ['msi130',readManifest('msi130.tsv','798a6947d6aadf1ab47655eb8302c5915cb75035ea0e8d53612f395519a70cf5')],
  ['msi128',readManifest('msi128.tsv','bff72a80e8467c9c5589e0ced281440ba36fee858b6ed13d9e382c57ca9b3c12')],
  ['msi127',readManifest('msi127.tsv','f7d5ae8d0045299b5b4a36cd871989e6b2bc4df05c703e7e95fa2f830680fc38')],
  ['msi126',readManifest('msi126.tsv','9d176d84411d8e0e95121d4ca60cef806dc7e03a14d25d3146ab0edec1f463d8')],
  ['msi125',readManifest('msi125.tsv','2aaec0d6dd8bf485effe335b59fb738c7ec2d1bef9d7e8c81d5554db6122a9dd')],
  ['msi124',readManifest('msi124.tsv','b1ee0adc29ef1e3d8caa8a50045e70517d002f88bbecc7fb273b0c962808094f')],
  ['msi123',readManifest('msi123.tsv','9740a11756d36605fc48f100bcbe312f4cb5e2a44b73e8151cff71d7ab65d977')],
  ['msi122',readManifest('msi122.tsv','a7b8799abb9b488b70a5632c48623e043765453e0a8000a4850050af8e3a1031')],
  ['msi121',readManifest('msi121.tsv','b69d8831b06345be07b5ff1e83b6e04fefe5c2c577211e2b118eb53b941111ca')],
  ['msi118',readManifest('msi118.tsv','d2f936592648bde945d10051e75e0cfb49ae234c5c1c51b22339cfda23c4716d')],
  ['msi119',readManifest('msi119.tsv','b82f41034b0d1f12bdcb4c5b8f480396b86e3c60c4695d4755d42b483b1ad126')],
  ['msi120',readManifest('msi120.tsv','2e873e14f8daf1eee209e7f1f10a9255da55cec4e8522f4b838bdecd11e213fd')],
  ...Array.from(legacy, ([build,files]) => [`cab${build}`,files])]) {
  header.push('constexpr KnownFile '+id+'[] = {');
  for(const [name,item] of entries) {
    header.push('    { L"'+name.replaceAll('/','\\\\')+'", '+item.size+'LL, "'+item.hash+'" },');
  }
  header.push('};');
}
header.push('constexpr KnownCabBuild knownCabBuilds[] = {');
for (const build of legacy.keys()) header.push(`    { L"0.3.${build}", cab${build} },`);
header.push('};');
fs.writeFileSync(path.join(buildDir,'FileManifest.h'),header.join('\n')+'\n');
const directories = new Map([['','CcuRoot']]);
const components = [], definitions = [], legacyComponents = [];
for (const [name, file] of manifest) {
  const marker = name === 'install-product.txt';
  const diskFile = path.join(marker ? source : application,name);
  if(fs.statSync(diskFile).size !== file.size || digest(fs.readFileSync(diskFile)) !== file.hash) throw Error('Build payload mismatch: ' + name);
  const parts = name.split('/');
  let parent = '';
  for(const segment of parts.slice(0,-1)) {
    const child = parent ? parent + '/' + segment : segment;
    if(!directories.has(child)) {
      const id = identifier('D',child);
      definitions.push(`<DirectoryRef Id="${directories.get(parent)}"><Directory Id="${id}" Name="${segment}"/></DirectoryRef>`);
      directories.set(child,id);
    }
    parent = child;
  }
  const component = identifier('C',name);
  components.push(component);
  const wixSource = (marker ? '$(var.MsiSources)' : '$(var.AppDir)') + '\\' + name.replaceAll('/','\\');
  definitions.push(`<DirectoryRef Id="${directories.get(parent)}"><Component Id="${component}" Guid="${guid(name)}" Win64="yes"><File Id="${identifier('F',name)}" Source="${wixSource}" KeyPath="yes"/></Component></DirectoryRef>`);
}
const legacyDirectories = new Map([['', 'CcuLegacyRoot']]);
function removalDirectory(name) {
  const parent=path.posix.dirname(name);
  let relative = '';
  for (const segment of parent === '.' ? [] : parent.split('/')) {
    const child = relative ? relative + '/' + segment : segment;
    if (!legacyDirectories.has(child)) {
      const id = identifier('OldD', child);
      definitions.push(`<DirectoryRef Id="${legacyDirectories.get(relative)}"><Directory Id="${id}" Name="${segment}"/></DirectoryRef>`);
      legacyDirectories.set(child, id);
    }
    relative = child;
  }
  return legacyDirectories.get(relative);
}
for(const [build, files] of legacy) {
  const migration = [], relocation = [];
  for(const [name, oldFile] of files) {
    const row = `<RemoveFile Id="${identifier('R',`${build}:${name}`)}" Name="${path.posix.basename(name)}" Directory="${removalDirectory(name)}" On="install"/>`;
    const unchanged = manifest.get(name)?.hash === oldFile.hash;
    if (unchanged !== (previous.get(name)?.hash === oldFile.hash)) {
      throw Error('The in-place MSI update must keep existing migration components: ' + name);
    }
    (unchanged ? relocation : migration).push(row);
  }
  for (const [phase, rows, onlyOnMove] of [['Migration',migration,false],['Relocation',relocation,true]]) {
    if (!rows.length) continue;
    const id = `Cab${build}${phase}Files`;
    const when = `CcuLegacyVersion = "0.3.${build}" AND NOT CcuLegacyKeepFiles` + (onlyOnMove ? ' AND CcuLegacyMoved = "1"' : '');
    definitions.push(`<DirectoryRef Id="CcuRoot"><Component Id="${id}" Guid="${guid(id)}" Win64="yes"><Condition>${when}</Condition><RegistryValue Root="HKCU" Key="Software\\Sarevoc\\SarevocsCCUPlanerMSI" Name="${id}" Type="integer" Value="1" KeyPath="yes"/>\n${rows.join('\n')}\n</Component></DirectoryRef>`);
    legacyComponents.push(id);
  }
}
const ns='xmlns="http://schemas.microsoft.com/wix/2006/wi"';
const reference = ids => ids.map(id => `<ComponentRef Id="${id}"/>`).join('\n');
fs.writeFileSync(path.join(buildDir,'Payload.wxs'), `<Wix ${ns}><Fragment>\n${definitions.join('\n')}\n<ComponentGroup Id="Payload">\n${reference(components)}\n</ComponentGroup>\n<ComponentGroup Id="LegacyFiles">\n${reference(legacyComponents)}\n</ComponentGroup>\n</Fragment></Wix>\n`);
console.log(`${manifest.size} verified payload files; verified legacy manifests for ${[...legacy.keys()].map(build => '0.3.' + build).join(', ')}`);
