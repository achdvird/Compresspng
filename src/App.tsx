import { useEffect, useRef, useState, type MouseEvent } from 'react';

type Meta = Record<string, string>;
type HeicConverter = (options: { blob: Blob; toType: string; quality?: number }) => Promise<Blob | Blob[]>;
declare global { interface Window { heic2any?: HeicConverter } }
let heicLoader: Promise<HeicConverter> | null = null;
async function decodeHeic(file: File): Promise<Blob> {
  if (!heicLoader) heicLoader = new Promise<HeicConverter>((resolve, reject) => {
    if (window.heic2any) { resolve(window.heic2any); return; }
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js';
    script.async = true;
    script.onload = () => window.heic2any ? resolve(window.heic2any) : reject(new Error('HEIC decoder could not be initialized.'));
    script.onerror = () => { heicLoader = null; reject(new Error('Could not load the HEIC decoder. Check your internet connection and try again.')); };
    document.head.appendChild(script);
  });
  const converter = await heicLoader;
  const converted = await converter({ blob: file, toType: 'image/png' });
  return Array.isArray(converted) ? converted[0] : converted;
}
const isHeicFile = (file: File) => ['image/heic','image/heif','image/heic-sequence','image/heif-sequence'].includes(file.type.toLowerCase()) || /\\.(heic|heif)$/i.test(file.name);
type MetadataComparisonRow = { label: string; original: string; processed: string; changed: boolean };
type Item = { id: string; file: File; sourceBlob?: Blob; preview: string; result?: string; outputSize?: number; outputName?: string; fingerprint?: string; metadata: Meta; width: number; height: number };
const formatBytes = (n: number) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';
const extension = (mime: string) => mime === 'image/jpeg' ? 'jpg' : mime.split('/')[1] || 'png';

function readExif(buffer: ArrayBuffer): Meta {
  const view = new DataView(buffer), bytes = new Uint8Array(buffer), result: Meta = {};
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return result;
  let offset = 2;
  while (offset + 4 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1), length = view.getUint16(offset + 2);
    if (marker === 0xe1 && length > 8 && String.fromCharCode(...bytes.slice(offset + 4, offset + 10)) === 'Exif\0\0') {
      const tiff = offset + 10, little = view.getUint16(tiff) === 0x4949;
      const u16 = (p: number) => view.getUint16(p, little), u32 = (p: number) => view.getUint32(p, little);
      const types: Record<number, number> = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
      const names: Record<number, string> = { 0x010f:'Camera make',0x0110:'Camera model',0x0132:'Date modified',0x9003:'Date taken',0x9004:'Date digitized',0x829a:'Exposure time',0x829d:'F-number',0x8827:'ISO',0x0112:'Orientation' };
      const readIfd = (relative: number, depth = 0) => {
        if (depth > 2) return;
        const start = tiff + relative;
        if (start < tiff || start + 2 > view.byteLength) return;
        const count = Math.min(u16(start), 256);
        for (let i = 0; i < count; i++) {
          const p = start + 2 + i * 12;
          if (p + 12 > view.byteLength) break;
          const tag = u16(p), type = u16(p + 2), n = u32(p + 4), size = n * (types[type] || 0);
          const data = size <= 4 ? p + 8 : tiff + u32(p + 8);
          if (data < tiff || data + Math.min(size, 1024) > view.byteLength) continue;
          if (names[tag]) {
            let value = '';
            if (type === 2) value = new TextDecoder().decode(bytes.slice(data, data + Math.min(n, 128))).replace(/\0/g, '').trim();
            else if (type === 3) value = String(u16(data));
            else if (type === 4) value = String(u32(data));
            else if (type === 5 && n) value = u32(data) + '/' + (u32(data + 4) || 1);
            if (value) result[names[tag]] = value;
          }
          if (tag === 0x8769 || tag === 0x8825) readIfd(u32(p + 8), depth + 1);
        }
      };
      readIfd(u32(tiff + 4));
      break;
    }
    if (length < 2) break;
    offset += 2 + length;
  }
  return result;
}


function embedEditableMetadata(blob: Blob, fields: Meta): Promise<Blob> {
  return blob.arrayBuffer().then(buffer => {
    const data = new Uint8Array(buffer), enc = new TextEncoder();
    const clean = Object.fromEntries(Object.entries(fields).map(([k,v]) => [k, v.trim()]).filter(([,v]) => v));
    if (!Object.keys(clean).length) return blob;
    const esc = (v: string) => v.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/\"/g,'&quot;').replace(/'/g,'&apos;');
    const xmp = enc.encode('<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmpRights="http://www.adobe.com/xap/1.0/rights/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">'+esc(clean.title||'')+'</rdf:li></rdf:Alt></dc:title><dc:creator><rdf:Seq><rdf:li>'+esc(clean.author||'')+'</rdf:li></rdf:Seq></dc:creator><dc:description><rdf:Alt><rdf:li xml:lang="x-default">'+esc(clean.description||'')+'</rdf:li></rdf:Alt></dc:description><dc:rights><rdf:Alt><rdf:li xml:lang="x-default">'+esc(clean.copyright||'')+'</rdf:li></rdf:Alt></dc:rights><xmpRights:Marked>true</xmpRights:Marked></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>');
    if (blob.type === 'image/jpeg' && data[0] === 255 && data[1] === 216) {
      const header = enc.encode('http://ns.adobe.com/xap/1.0/\0'), payload = new Uint8Array(header.length+xmp.length); payload.set(header); payload.set(xmp,header.length);
      if (payload.length+2 > 65535) throw new Error('Metadata is too large.');
      const segment = new Uint8Array(payload.length+4); segment[0]=255; segment[1]=225; new DataView(segment.buffer).setUint16(2,payload.length+2); segment.set(payload,4);
      return new Blob([data.slice(0,2),segment,data.slice(2)],{type:'image/jpeg'});
    }
    if (blob.type === 'image/png' && data.length>8 && data[0]===137 && data[1]===80) {
      const keyword=enc.encode('XML:com.adobe.xmp'), text=new Uint8Array(keyword.length+2+xmp.length); text.set(keyword); text.set(xmp,keyword.length+2);
      const chunk=new Uint8Array(text.length+12), view=new DataView(chunk.buffer); view.setUint32(0,text.length); chunk.set(enc.encode('iTXt'),4); chunk.set(text,8); view.setUint32(8+text.length,crc32(chunk.slice(4,8+text.length)));
      let pos=8; while(pos+12<=data.length && new TextDecoder().decode(data.slice(pos+4,pos+8))!=='IEND') pos+=12+new DataView(data.buffer,data.byteOffset+pos, data.length-pos).getUint32(0);
      const out=new Uint8Array(data.length+chunk.length); out.set(data.slice(0,pos)); out.set(chunk,pos); out.set(data.slice(pos),pos+chunk.length); return new Blob([out],{type:'image/png'});
    }
    throw new Error('Metadata editing currently supports JPEG and PNG outputs. Choose JPEG or PNG for this image.');
  });
}

function embedDpiMetadata(blob: Blob, dpi: number): Promise<Blob> {
  const safeDpi = Math.max(1, Math.min(65535, Math.round(dpi)));
  return blob.arrayBuffer().then(buffer => {
    const data = new Uint8Array(buffer);
    if (blob.type === 'image/jpeg' && data[0] === 255 && data[1] === 216) {
      let offset = 2, jfifStart = -1;
      while (offset + 4 <= data.length && data[offset] === 255) {
        const marker=data[offset+1], length=(data[offset+2]<<8)|data[offset+3];
        if(length<2||offset+2+length>data.length)break;
        if(marker===224&&length>=16&&String.fromCharCode(...data.slice(offset+4,offset+9))==='JFIF\\0'){jfifStart=offset;break;}
        if(marker===218||marker===217)break;
        offset+=2+length;
      }
      if(jfifStart>=0){const out=data.slice();out[jfifStart+11]=1;out[jfifStart+12]=(safeDpi>>8)&255;out[jfifStart+13]=safeDpi&255;out[jfifStart+14]=(safeDpi>>8)&255;out[jfifStart+15]=safeDpi&255;return new Blob([out],{type:'image/jpeg'});}
      const segment=new Uint8Array([255,224,0,16,74,70,73,70,0,1,2,1,(safeDpi>>8)&255,safeDpi&255,(safeDpi>>8)&255,safeDpi&255,0,0]);
      const out=new Uint8Array(data.length+segment.length);out.set(data.slice(0,2));out.set(segment,2);out.set(data.slice(2),20);return new Blob([out],{type:'image/jpeg'});
    }
    if(blob.type==='image/png'&&data.length>=33&&data[0]===137&&data[1]===80){
      const ppm=Math.round(safeDpi/0.0254),payload=new Uint8Array(9),pv=new DataView(payload.buffer);pv.setUint32(0,ppm);pv.setUint32(4,ppm);payload[8]=1;
      const type=new TextEncoder().encode('pHYs'),crcInput=new Uint8Array(13);crcInput.set(type);crcInput.set(payload,4);
      const chunk=new Uint8Array(21),cv=new DataView(chunk.buffer);cv.setUint32(0,9);chunk.set(type,4);chunk.set(payload,8);cv.setUint32(17,crc32(crcInput));
      let pos=8,insertAt=-1,existingAt=-1,existingLength=0;
      while(pos+12<=data.length){const len=new DataView(data.buffer,data.byteOffset+pos,data.length-pos).getUint32(0);if(pos+12+len>data.length)break;const name=String.fromCharCode(...data.slice(pos+4,pos+8));if(name==='pHYs'){existingAt=pos;existingLength=len+12;break;}if(name==='IDAT'){insertAt=pos;break;}pos+=len+12;}
      if(existingAt>=0){const out=new Uint8Array(data.length-existingLength+chunk.length);out.set(data.slice(0,existingAt));out.set(chunk,existingAt);out.set(data.slice(existingAt+existingLength),existingAt+chunk.length);return new Blob([out],{type:'image/png'});}
      if(insertAt<0)throw new Error('Could not locate PNG image data to write resolution metadata.');
      const out=new Uint8Array(data.length+chunk.length);out.set(data.slice(0,insertAt));out.set(chunk,insertAt);out.set(data.slice(insertAt),insertAt+chunk.length);return new Blob([out],{type:'image/png'});
    }
    throw new Error('DPI metadata editing supports PNG and JPEG outputs. Choose a PNG or JPEG image.');
  });
}

function crc32(data: Uint8Array) {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (-(crc & 1) & 0xedb88320);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
async function makeZip(files: { name: string; blob: Blob }[]) {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [], centralParts: Uint8Array[] = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = new Uint8Array(await file.blob.arrayBuffer());
    const crc = crc32(data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true); lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true); lv.setUint16(26, name.length, true); local.set(name, 30);
    localParts.push(local, data);
    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true); cv.setUint16(4, 20, true); cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true); cv.setUint16(10, 0, true); cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true); cv.setUint32(42, offset, true); central.set(name, 46);
    centralParts.push(central);
    offset += local.length + data.length;
  }
  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, files.length, true); ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true); ev.setUint32(16, offset, true);
  const parts = [...localParts, ...centralParts, end];
  const totalLength = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const output = new Uint8Array(totalLength);
  let position = 0;
  for (const part of parts) {
    output.set(part, position);
    position += part.byteLength;
  }
  // Pass a plain ArrayBuffer to Blob so TypeScript does not infer ArrayBufferLike.
  return new Blob([output.buffer as ArrayBuffer], { type: 'application/zip' });
}

export default function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sortOrder, setSortOrder] = useState('name-asc');
  const [batchPrefix, setBatchPrefix] = useState('image-');
  const [current, setCurrent] = useState(0);
  const [tab, setTab] = useState<'converter'|'compress'|'resize'|'exif'|'metadata'|'border'|'dpi'|'compare'|'quality'|'background'>('compress');
  const [format, setFormat] = useState('image/png');
  const [editableMetadata, setEditableMetadata] = useState<Meta>({ title: '', author: '', copyright: '', description: '' });
  const [targetDpi, setTargetDpi] = useState('300');
  const [printWidth, setPrintWidth] = useState('12');
  const [printHeight, setPrintHeight] = useState('12');
  const [removeBgColor, setRemoveBgColor] = useState('#ffffff');
  const [removeBgTolerance, setRemoveBgTolerance] = useState(35);
  const [borderPadding, setBorderPadding] = useState('24');
  const [borderWidth, setBorderWidth] = useState('4');
  const [borderColor, setBorderColor] = useState('#ff8a00');
  const [backgroundColor, setBackgroundColor] = useState('#ffffff');
  const [transparentBackground, setTransparentBackground] = useState(false);
  const [resizeWidth, setResizeWidth] = useState('');
  const [resizeHeight, setResizeHeight] = useState('');
  const [resizeRatio, setResizeRatio] = useState(1);
  const [busy, setBusy] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [completedCount, setCompletedCount] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);
  const [comparePosition, setComparePosition] = useState(50);
  const [zoomItemId, setZoomItemId] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [darkMode, setDarkMode] = useState(() => {
    try { return localStorage.getItem('compresspng-theme') === 'dark'; }
    catch { return false; }
  });
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState('');
  const [metadataComparison, setMetadataComparison] = useState<MetadataComparisonRow[]>([]);
  const [comparisonLoading, setComparisonLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<Item[]>([]);
  const galleryRef = useRef<HTMLDivElement>(null);
  itemsRef.current = items;
  useEffect(() => () => { itemsRef.current.forEach(item => { URL.revokeObjectURL(item.preview); if (item.result) URL.revokeObjectURL(item.result); }); }, []);
  useEffect(() => {
    const requestedTool = new URLSearchParams(window.location.search).get('tool');
    const validTools = ['converter', 'compress', 'resize', 'exif', 'metadata', 'border', 'dpi', 'compare', 'quality', 'background'] as const;
    if (requestedTool && validTools.includes(requestedTool as typeof validTools[number])) {
      setTab(requestedTool as typeof validTools[number]);
    }
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = darkMode ? 'dark' : 'light';
    try { localStorage.setItem('compresspng-theme', darkMode ? 'dark' : 'light'); } catch { /* Theme still works for this visit. */ }
  }, [darkMode]);

  async function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list), accepted = incoming.filter(f => ['image/png','image/jpeg','image/webp'].includes(f.type) || isHeicFile(f));
    const rejected = incoming.length - accepted.length;
    const seen = new Set(itemsRef.current.map(item => item.fingerprint).filter(Boolean) as string[]);
    const additions: Item[] = [];
    let duplicates = 0, decodeFailed = 0;
    for (const file of accepted) {
      const buffer = await file.arrayBuffer();
      let fingerprint: string;
      try {
        fingerprint = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer))).map(value => value.toString(16).padStart(2, '0')).join('');
      } catch {
        let hash = 2166136261;
        for (const byte of new Uint8Array(buffer)) { hash ^= byte; hash = Math.imul(hash, 16777619); }
        fingerprint = 'fallback-' + (hash >>> 0) + '-' + buffer.byteLength;
      }
      if (seen.has(fingerprint)) { duplicates++; continue; }
      seen.add(fingerprint);
      let sourceBlob: Blob = file;
      try {
        if (isHeicFile(file)) sourceBlob = await decodeHeic(file);
        const image = await createImageBitmap(sourceBlob);
        const width = image.width, height = image.height;
        image.close();
        additions.push({ id: String(Date.now()) + Math.random().toString(16).slice(2), file, ...(sourceBlob !== file ? { sourceBlob } : {}), preview: URL.createObjectURL(sourceBlob), fingerprint, metadata: readExif(buffer), width, height });
      } catch {
        if (isHeicFile(file)) { decodeFailed++; continue; }
        additions.push({ id: String(Date.now()) + Math.random().toString(16).slice(2), file, preview: URL.createObjectURL(file), fingerprint, metadata: readExif(buffer), width: 0, height: 0 });
      }
    }
    setItems(prev => [...prev, ...additions]);
    setProgressTotal(0); setCompletedCount(0);
    if (additions.length) setCurrent(itemsRef.current.length);
    const message = 'Added ' + additions.length + ' image(s).' +
      (duplicates ? ' Skipped ' + duplicates + ' duplicate image(s).' : '') +
      (decodeFailed ? ' Could not decode ' + decodeFailed + ' HEIC/HEIF file(s).' : '') +
      (rejected ? ' Unsupported files skipped: ' + rejected + '.' : '');
    setStatus(message);
    if (duplicates) setNotice(duplicates + ' duplicate image(s) detected and skipped.');
    else setNotice('');
  }

  useEffect(() => {
    const handlePaste = (event: ClipboardEvent) => {
      const files = Array.from(event.clipboardData?.files || []);
      const images = files.filter(file => ['image/png','image/jpeg','image/webp'].includes(file.type) || isHeicFile(file));
      if (!images.length) return;
      event.preventDefault();
      void addFiles(images);
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  });

  function toggleSelected(id: string) {
    setSelectedIds(prev => prev.includes(id) ? prev.filter(value => value !== id) : [...prev, id]);
  }

  function sortQueue(order: string) {
    const selectedId = items[current]?.id;
    const sorted = [...items].sort((a, b) => {
      if (order === 'name-asc') return a.file.name.localeCompare(b.file.name, undefined, { numeric: true, sensitivity: 'base' });
      if (order === 'name-desc') return b.file.name.localeCompare(a.file.name, undefined, { numeric: true, sensitivity: 'base' });
      if (order === 'size-desc') return b.file.size - a.file.size;
      if (order === 'size-asc') return a.file.size - b.file.size;
      const aPixels = a.width * a.height, bPixels = b.width * b.height;
      return order === 'dimensions-asc' ? aPixels - bPixels : bPixels - aPixels;
    });
    setItems(sorted);
    setSortOrder(order);
    if (selectedId) setCurrent(Math.max(0, sorted.findIndex(item => item.id === selectedId)));
  }

  function toggleSelectAll() {
    setSelectedIds(prev => prev.length === items.length ? [] : items.map(item => item.id));
  }

  function removeSelected() {
    if (!selectedIds.length) return;
    const ids = new Set(selectedIds);
    items.filter(item => ids.has(item.id)).forEach(item => {
      URL.revokeObjectURL(item.preview);
      if (item.result) URL.revokeObjectURL(item.result);
    });
    const remaining = items.filter(item => !ids.has(item.id));
    setItems(remaining);
    setSelectedIds([]);
    setCurrent(index => Math.max(0, Math.min(index, remaining.length - 1)));
    setProgressTotal(0); setCompletedCount(0);
    setStatus('Removed selected images.');
    setNotice('');
  }

  function removeItem(id: string) {
    setSelectedIds(prev => prev.filter(value => value !== id));
    setItems(prev => {
      const removed = prev.find(item => item.id === id);
      if (removed) { URL.revokeObjectURL(removed.preview); if (removed.result) URL.revokeObjectURL(removed.result); }
      const next = prev.filter(item => item.id !== id);
      setProgressTotal(0); setCompletedCount(0);
      setCurrent(i => Math.max(0, Math.min(i, next.length - 1)));
      return next;
    });
  }

  function clearAll() {
    items.forEach(item => { URL.revokeObjectURL(item.preview); if (item.result) URL.revokeObjectURL(item.result); });
    setItems([]); setSelectedIds([]); setCurrent(0); setStatus('Workspace cleared.'); setNotice('');
    setProgressTotal(0); setCompletedCount(0);
    if (inputRef.current) inputRef.current.value = '';
  }

  async function processOne(item: Item, removeOnly = false, mimeOverride?: string) {
    const image = await createImageBitmap(item.sourceBlob || item.file);
    const canvas = document.createElement('canvas');
    const requestedWidth = Number(resizeWidth);
    const requestedHeight = Number(resizeHeight);
    const baseWidth = tab === 'resize' && requestedWidth > 0 ? Math.min(12000, Math.round(requestedWidth)) : image.width;
    const baseHeight = tab === 'resize' && requestedHeight > 0 ? Math.min(12000, Math.round(requestedHeight)) : image.height;
    const pad = tab === 'border' ? Math.max(0, Math.min(1000, Math.round(Number(borderPadding) || 0))) : 0;
    const stroke = tab === 'border' ? Math.max(0, Math.min(100, Math.round(Number(borderWidth) || 0))) : 0;
    canvas.width = baseWidth + (pad + stroke) * 2;
    canvas.height = baseHeight + (pad + stroke) * 2;
    const ctx = canvas.getContext('2d');
    if (!ctx) { image.close(); throw new Error('Your browser could not process this image.'); }
    const mime = removeOnly || tab === 'resize' || tab === 'metadata' || tab === 'border' || tab === 'dpi' ? (item.sourceBlob?.type || item.file.type) : (mimeOverride || format);
    if (mime === 'image/jpeg' || (tab === 'border' && !transparentBackground)) { ctx.fillStyle = tab === 'border' ? backgroundColor : '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    const offset = pad + stroke;
    ctx.drawImage(image, offset, offset, baseWidth, baseHeight);
    if (tab === 'border' && stroke > 0) { ctx.strokeStyle = borderColor; ctx.lineWidth = stroke; ctx.strokeRect(stroke / 2, stroke / 2, canvas.width - stroke, canvas.height - stroke); }
    image.close();
    let blob: Blob;
    if (!removeOnly && tab === 'compress') {
      const encode = (quality: number) => new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('This output format is not supported by your browser.')), mime, quality));
      // Automatically balance file size and visual quality, staying within 70%-90%.
      const quality = item.file.size > 5 * 1024 * 1024 ? 0.74 : item.file.size > 2 * 1024 * 1024 ? 0.78 : item.file.size > 500 * 1024 ? 0.82 : 0.88;
      blob = await encode(quality);
    } else {
      blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('This output format is not supported by your browser.')), mime, 0.82));
    }
    if (tab === 'metadata') blob = await embedEditableMetadata(blob, editableMetadata);
    if (tab === 'dpi') blob = await embedDpiMetadata(blob, Number(targetDpi) || 300);
    if (blob.type !== mime) throw new Error('Your browser does not support ' + extension(mime).toUpperCase() + ' output.');
    const url = URL.createObjectURL(blob);
    setItems(prev => prev.map(x => {
      if (x.id !== item.id) return x;
      if (x.result) URL.revokeObjectURL(x.result);
      return { ...x, result: url, outputSize: blob.size };
    }));
  }

  async function sampleBackgroundColor(event: MouseEvent<HTMLImageElement>) {
    if (!selected) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const clientX = event.clientX, clientY = event.clientY;
    const image = await createImageBitmap(selected.sourceBlob || selected.file);
    try {
      const x = Math.max(0, Math.min(image.width - 1, Math.floor((clientX - rect.left) / rect.width * image.width)));
      const y = Math.max(0, Math.min(image.height - 1, Math.floor((clientY - rect.top) / rect.height * image.height)));
      const canvas = document.createElement('canvas'); canvas.width = 1; canvas.height = 1;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not sample this image.');
      ctx.drawImage(image, x, y, 1, 1, 0, 0, 1, 1);
      const pixel = ctx.getImageData(0, 0, 1, 1).data;
      setRemoveBgColor('#' + [pixel[0], pixel[1], pixel[2]].map(value => value.toString(16).padStart(2, '0')).join(''));
      setNotice('Sampled background color from the image.');
    } catch (error) { setNotice(error instanceof Error ? error.message : 'Could not sample background color.'); }
    finally { image.close(); }
  }

  async function processBackgroundRemoval(item: Item): Promise<number> {
    const image = await createImageBitmap(item.sourceBlob || item.file);
    try {
      const width = image.width, height = image.height, count = width * height;
      if (count > 10000000) throw new Error('This image is too large for safe local background cleanup. Try an image with 10 megapixels or fewer.');
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Your browser could not process this image.');
      ctx.drawImage(image, 0, 0);
      const pixels = ctx.getImageData(0, 0, width, height), data = pixels.data;
      const hex = removeBgColor.replace('#', '');
      const target = [parseInt(hex.slice(0,2),16), parseInt(hex.slice(2,4),16), parseInt(hex.slice(4,6),16)];
      const tolerance = Math.max(0, Math.min(150, Number(removeBgTolerance) || 0));
      const visited = new Uint8Array(count), queue = new Uint32Array(count);
      let head = 0, tail = 0, removed = 0;
      const inspect = (index: number) => {
        if (index < 0 || index >= count || visited[index]) return;
        visited[index] = 1;
        const p = index * 4;
        if (Math.max(Math.abs(data[p]-target[0]), Math.abs(data[p+1]-target[1]), Math.abs(data[p+2]-target[2])) <= tolerance && data[p+3] > 0) queue[tail++] = index;
      };
      for (let x=0;x<width;x++) { inspect(x); inspect((height-1)*width+x); }
      for (let y=1;y<height-1;y++) { inspect(y*width); inspect(y*width+width-1); }
      // Use 8-way connectivity so diagonal background pixels at image edges
      // are included instead of being left behind as isolated-looking specks.
      while (head < tail) {
        const index = queue[head++], p = index * 4;
        if (data[p+3] !== 0) { data[p+3] = 0; removed++; }
        const x = index % width, y = Math.floor(index / width);
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx, ny = y + dy;
            if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
              inspect(ny * width + nx);
            }
          }
        }
      }
      ctx.putImageData(pixels, 0, 0);
      const blob = await new Promise<Blob>((resolve,reject)=>canvas.toBlob(value=>value?resolve(value):reject(new Error('Could not create transparent PNG output.')),'image/png'));
      const url = URL.createObjectURL(blob);
      setItems(prev=>prev.map(entry=>{if(entry.id!==item.id)return entry;if(entry.result)URL.revokeObjectURL(entry.result);return {...entry,result:url,outputSize:blob.size};}));
      return removed;
    } finally { image.close(); }
  }

  async function processAll(targetFormat?: string) {
    if (!items.length) return;
    const activeTab = targetFormat ? 'converter' : tab;
    if (targetFormat) { setTab('converter'); setFormat(targetFormat); }
    setBusy(true); setNotice('');
    setProgressTotal(items.length); setCompletedCount(0);
    let done = 0, removedPixels = 0;
    try {
      for (const item of items) {
        setProcessingId(item.id);
        await new Promise(resolve => window.setTimeout(resolve, 80));
        if (activeTab === 'background') removedPixels += await processBackgroundRemoval(item);
        else await processOne(item, activeTab === 'exif', targetFormat);
        done++;
        setCompletedCount(done);
      }
      setNotice(activeTab === 'background' ? 'Background cleanup completed for ' + done + ' image(s). ' + removedPixels.toLocaleString() + ' pixels made transparent.' : activeTab === 'dpi' ? 'Resolution metadata set to ' + (Number(targetDpi) || 300) + ' DPI for ' + done + ' image(s). Pixel dimensions were preserved.' : activeTab === 'metadata' ? 'Editable metadata embedded in ' + done + ' image(s).' : activeTab === 'exif' ? 'Metadata-free copies are ready. Re-encoding can change image quality or file size.' : activeTab === 'resize' ? done + ' image(s) resized successfully.' : activeTab === 'border' ? 'Border and padding applied to ' + done + ' image(s).' : activeTab === 'converter' ? done + ' image(s) converted to ' + extension(targetFormat || format).toUpperCase() + '.' : done + ' image(s) compressed automatically with quality kept between 70% and 90%.');
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Something went wrong.'); }
    finally { setProcessingId(null); setBusy(false); }
  }

  const outputFilename = (item: Item) => (item.outputName?.trim() || item.file.name.replace(/\.[^.]+$/, '')) + (tab === 'background' ? '-background-removed' : tab === 'dpi' ? '-dpi-' + (Number(targetDpi) || 300) : tab === 'metadata' ? '-metadata-edited' : tab === 'exif' ? '-metadata-removed' : tab === 'resize' ? '-resized' : tab === 'border' ? '-bordered' : tab === 'converter' ? '-converted' : '-compressed') + '.' + extension(tab === 'background' ? 'image/png' : tab === 'exif' || tab === 'resize' || tab === 'metadata' || tab === 'border' || tab === 'dpi' ? (item.sourceBlob?.type || item.file.type) : format);

  function renameItem(id: string, value: string) {
    setItems(prev => prev.map(item => item.id === id ? { ...item, outputName: value } : item));
  }

  const smartRenameBase = (item: Item, index: number) => {
    const rawTemplate = batchPrefix.trim() || 'image-';
    const hasTokens = /\{(?:name|index|width|height|date|format)\}/i.test(rawTemplate);
    const originalName = item.file.name.replace(/\.[^.]+$/, '');
    const date = new Date(item.file.lastModified || Date.now()).toISOString().slice(0, 10);
    const values: Record<string, string> = {
      name: originalName,
      index: String(index + 1),
      width: String(item.width || 0),
      height: String(item.height || 0),
      date,
      format: extension(item.sourceBlob?.type || item.file.type)
    };
    const expanded = hasTokens
      ? rawTemplate.replace(/\{(name|index|width|height|date|format)\}/gi, (_, key: string) => values[key.toLowerCase()] || '')
      : rawTemplate + (index + 1);
    return expanded.replace(/[\\/:*?"<>|]/g, '-').replace(/\.+$/g, '').replace(/^\.+/g, '') || 'image-' + (index + 1);
  };

  function applyBatchRename() {
    setItems(prev => prev.map((item, index) => ({ ...item, outputName: smartRenameBase(item, index) })));
    setNotice('Applied smart filename template to ' + items.length + ' image(s). Numbering starts at 1. Tokens: {name}, {index}, {width}, {height}, {date}, {format}.');
  }

  const batchPreviewName = (item: Item, index: number) => {
    const suffix = tab === 'background' ? '-background-removed' : tab === 'dpi' ? '-dpi-' + (Number(targetDpi) || 300) : tab === 'exif' ? '-metadata-removed' : tab === 'resize' ? '-resized' : tab === 'border' ? '-bordered' : tab === 'converter' ? '-converted' : '-compressed';
    return smartRenameBase(item, index) + suffix + '.' + extension(tab === 'background' ? 'image/png' : tab === 'exif' || tab === 'resize' || tab === 'border' || tab === 'dpi' || tab === 'metadata' ? (item.sourceBlob?.type || item.file.type) : format);
  };

  async function compareMetadata() {
    if (!selected?.result || comparisonLoading) return;
    setComparisonLoading(true); setNotice('');
    try {
      const originalBlob = selected.sourceBlob || selected.file;
      const processedResponse = await fetch(selected.result);
      const processedBlob = await processedResponse.blob();
      const [originalImage, processedImage] = await Promise.all([
        createImageBitmap(originalBlob), createImageBitmap(processedBlob)
      ]);
      const originalExif = readExif(await originalBlob.arrayBuffer());
      const processedExif = readExif(await processedBlob.arrayBuffer());
      const rows: MetadataComparisonRow[] = [
        { label: 'File size', original: formatBytes(originalBlob.size), processed: formatBytes(processedBlob.size), changed: originalBlob.size !== processedBlob.size },
        { label: 'Format', original: originalBlob.type || selected.file.type || 'Unknown', processed: processedBlob.type || 'Unknown', changed: originalBlob.type !== processedBlob.type },
        { label: 'Dimensions', original: originalImage.width + ' × ' + originalImage.height, processed: processedImage.width + ' × ' + processedImage.height, changed: originalImage.width !== processedImage.width || originalImage.height !== processedImage.height }
      ];
      originalImage.close(); processedImage.close();
      const keys = Array.from(new Set([...Object.keys(originalExif), ...Object.keys(processedExif)])).sort();
      for (const key of keys) {
        const before = originalExif[key] || 'Not present';
        const after = processedExif[key] || 'Not present';
        rows.push({ label: key, original: before, processed: after, changed: before !== after });
      }
      setMetadataComparison(rows);
      setNotice('Compared original and processed metadata. ' + rows.filter(row => row.changed).length + ' difference(s) found.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not compare image metadata.');
    } finally { setComparisonLoading(false); }
  }

  async function processSelectedImage() {
    if (!selected || busy) return;
    setBusy(true); setNotice(''); setProcessingId(selected.id); setProgressTotal(1); setCompletedCount(0);
    try { await processOne(selected); setCompletedCount(1); setNotice('DPI metadata set to ' + (Number(targetDpi) || 300) + ' DPI. Pixel dimensions were preserved.'); }
    catch (error) { setNotice(error instanceof Error ? error.message : 'Could not update DPI metadata.'); }
    finally { setProcessingId(null); setBusy(false); }
  }

  function saveItem(item: Item) {
    if (!item.result) return;
    const a = document.createElement('a');
    a.href = item.result;
    a.download = outputFilename(item);
    document.body.appendChild(a); a.click(); a.remove();
  }


  async function saveAll() {
    const ready = items.filter(item => item.result);
    if (!ready.length) return;
    setBusy(true); setNotice('Creating ZIP archive…');
    try {
      const files = ready.map(item => ({
        name: outputFilename(item),
        blob: new Blob([])
      }));
      for (let i = 0; i < ready.length; i++) {
        const response = await fetch(ready[i].result!);
        files[i].blob = await response.blob();
      }
      const zip = await makeZip(files);
      const url = URL.createObjectURL(zip);
      const link = document.createElement('a');
      link.href = url; link.download = 'CompressPNG-images.zip';
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
      setNotice('ZIP archive created with ' + ready.length + ' processed image(s).');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not create ZIP archive.');
    } finally { setBusy(false); }
  }

  const selected = items[current];
  useEffect(() => {
    if (!selected) return;
    let active = true;
    createImageBitmap(selected.sourceBlob || selected.file).then(image => {
      if (active) { setResizeRatio(image.width / image.height); setResizeWidth(String(image.width)); setResizeHeight(String(image.height)); }
      image.close();
    }).catch(() => undefined);
    return () => { active = false; };
  }, [selected?.id]);
  const readyCount = items.filter(item => item.result).length;
  const savingFor = (item: Item) => item.outputSize ? Math.round(Math.abs(1 - item.outputSize / item.file.size) * 100) : 0;

  return <main className="shell">
    <header className="top"><a className="brand" href="#"><span className="brand-icon">C</span>Compress<span>PNG</span></a><div className="top-actions"><button className="theme-toggle" onClick={() => setDarkMode(value => !value)} aria-label={darkMode ? 'Switch to light mode' : 'Switch to dark mode'} aria-pressed={darkMode}><span aria-hidden="true">{darkMode ? '☀' : '☾'}</span><span>{darkMode ? 'LIGHT MODE' : 'DARK MODE'}</span></button><span className="privacy">🔒 Files stay on your device</span></div></header>
    <section className="hero"><div className="eyebrow">FREE ONLINE IMAGE TOOLS</div><h1>Free Online Image Compressor<br/><span>PNG, JPG &amp; WebP</span></h1><p>Compress, resize and convert images in your browser. Your files stay on your device.</p></section>
    <section className="workspace">
      <nav className="tabs workspace-tabs">
        <button className={tab==='converter'?'active':''} onClick={()=>{setTab('converter');setNotice('');}}>Converter</button>
        <button className={tab==='compress'?'active':''} onClick={()=>{setTab('compress');setNotice('');}}>Compressor</button>
        <button className={tab==='resize'?'active':''} onClick={()=>{setTab('resize');setNotice('');}}>Resize</button>
        <button className={tab==='exif'?'active':''} onClick={()=>{setTab('exif');setNotice('');}}>EXIF</button>
        <button className={tab==='metadata'?'active':''} onClick={()=>{setTab('metadata');setNotice('');}}>Metadata</button>
        <button className={tab==='border'?'active':''} onClick={()=>{setTab('border');setNotice('');}}>Border &amp; Padding</button>
        <button className={tab==='dpi'?'active':''} onClick={()=>{setTab('dpi');setNotice('');}}>DPI Editor</button>
        <button className={tab==='compare'?'active':''} onClick={()=>{setTab('compare');setNotice('');setMetadataComparison([]);}}>Metadata Compare</button>
        <button className={tab==='quality'?'active':''} onClick={()=>{setTab('quality');setNotice('');}}>Resolution Check</button>
        <button className={tab==='background'?'active':''} onClick={()=>{setTab('background');setNotice('');}}>BG Remover</button>
      </nav>
      <div className={"panel workspace-panel" + (dragActive ? " drag-active" : "")}
        onDragOver={e=>{e.preventDefault();setDragActive(true);}}
        onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node | null))setDragActive(false);}}
        onDrop={e=>{e.preventDefault();setDragActive(false);if(e.dataTransfer.files.length)addFiles(e.dataTransfer.files);}}>
        {dragActive && <div className="drag-overlay"><span className="upload-icon">↑</span><strong>DROP YOUR IMAGES HERE</strong><span>PNG, JPG, WebP, HEIC and HEIF</span></div>}
        <div className="toolbar">
          <button className="select-files" onClick={()=>inputRef.current?.click()}><span>⊕</span> SELECT FILES</button>
          <button className="clear-files" onClick={clearAll}><span>⊗</span> CLEAR</button>
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp,.heic,.heif,image/heic,image/heif" multiple hidden onChange={e=>{if(e.target.files?.length) addFiles(e.target.files);e.currentTarget.value='';}}/>
        </div>
        <div className="drop-hint">PNG, JPG, WebP and iPhone HEIC/HEIF · Drag, drop or paste images · Files stay on your device</div>
        {items.length === 0 ? <button className="drop" onClick={()=>inputRef.current?.click()}><span className="upload-icon">↑</span><strong>Select images to get started</strong><span>PNG, JPG, WebP, HEIC and HEIF · Multiple files supported</span></button> :
          <>
            <div className="gallery-heading"><span>{items.length} {items.length===1?'IMAGE':'IMAGES'} ADDED</span><span>Tap a card to view details</span></div>
            <div className="queue-controls">
              <span>{selectedIds.length} selected</span>
              <label className="queue-sort-label">SORT
                <select className="queue-sort" value={sortOrder} onChange={e=>sortQueue(e.target.value)} aria-label="Sort images">
                  <option value="name-asc">Name: A–Z</option>
                  <option value="name-desc">Name: Z–A</option>
                  <option value="size-desc">File size: largest</option>
                  <option value="size-asc">File size: smallest</option>
                  <option value="dimensions-desc">Dimensions: largest</option>
                  <option value="dimensions-asc">Dimensions: smallest</option>
                </select>
              </label>
              <div>
                <button className="queue-select-all" onClick={toggleSelectAll}>{selectedIds.length === items.length ? 'CLEAR SELECTION' : 'SELECT ALL'}</button>
                <button className="queue-remove" onClick={removeSelected} disabled={!selectedIds.length}>REMOVE SELECTED</button>
              </div>
            </div>
            <div className="gallery-wrap">
              <button className="gallery-arrow previous" onClick={()=>galleryRef.current?.scrollBy({left:-250,behavior:'smooth'})} aria-label="Scroll images left">‹</button>
              <div className="gallery" ref={galleryRef}>
                {items.map((item,index)=><article className={'preview-card '+(index===current?'selected ':'')+(selectedIds.includes(item.id)?'queue-selected':'')} key={item.id} onClick={()=>setCurrent(index)}>
                  <button className={'queue-check '+(selectedIds.includes(item.id)?'checked':'')} onClick={e=>{e.stopPropagation();toggleSelected(item.id);}} aria-label={selectedIds.includes(item.id)?'Deselect image':'Select image'} aria-pressed={selectedIds.includes(item.id)}>{selectedIds.includes(item.id)?'✓':''}</button>
                  <button className="remove-current" onClick={e=>{e.stopPropagation();removeItem(item.id);}} aria-label="Remove image">×</button>
                  <img src={item.preview} alt={item.file.name}/>
                  <button className="zoom-open" onClick={e=>{e.stopPropagation();setZoomItemId(item.id);setZoomLevel(1);}} aria-label={'Zoom preview of '+item.file.name}>⌕ &nbsp; ZOOM</button>
                  <div className="preview-shade"/>
                  <strong className="preview-name">{item.file.name}</strong>
                  <span className="saving-number">{item.result ? '-' + savingFor(item) + '%' : '—'}</span>
                  <div className="card-file-info">
                    <span>{item.width && item.height ? item.width + ' × ' + item.height : 'Dimensions unavailable'}</span>
                    <span>{extension(item.file.type).toUpperCase()} · {formatBytes(item.file.size)}</span>
                  </div>
                  {processingId === item.id && <div className="image-loading"><span className="loading-spinner"/><strong>COMPRESSING</strong></div>}
                  {item.result && <button className="card-save" onClick={e=>{e.stopPropagation();saveItem(item);}}>↓ &nbsp; SAVE</button>}
                </article>)}
              </div>
              <button className="gallery-arrow next" onClick={()=>galleryRef.current?.scrollBy({left:250,behavior:'smooth'})} aria-label="Scroll images right">›</button>
            </div>
            <div className="action-row">
              {tab !== 'quality' && <button className="process-button" disabled={busy || (tab==='compare' && !selected?.result)} onClick={()=>tab==='compare'?compareMetadata():processAll()}><span>✣</span>{busy?'PROCESSING…':tab==='metadata'?'SAVE METADATA':tab==='exif'?'REMOVE EXIF':tab==='resize'?'RESIZE':tab==='border'?'APPLY BORDER':tab==='dpi'?'SET DPI':tab==='compare'?'COMPARE METADATA':tab==='background'?'REMOVE BACKGROUND':tab==='converter'?'CONVERT':'COMPRESS'}</button>}
              <button className="save-button" disabled={!readyCount || busy} onClick={saveAll}><span>↓</span> SAVE ALL <i>{readyCount}</i></button>
            </div>
            {progressTotal > 0 && <div className="batch-progress" role="status" aria-live="polite">
              <div className="batch-progress-top"><strong>{completedCount === progressTotal ? 'All images are ready!' : busy ? 'Processing your images…' : 'Processing paused'}</strong><span>{completedCount} of {progressTotal} images completed · {Math.round(completedCount / progressTotal * 100)}%</span></div>
              <div className="batch-progress-track"><div className="batch-progress-fill" style={{ width: `${completedCount / progressTotal * 100}%` }}/></div>
            </div>}
          </>
        }
        {(status || notice) && <div className="status-message">{notice || status}</div>}
      </div>
    </section>
    {selected && <section className="details-panel">
      <div className="details-title"><h2>{selected.file.name}</h2><span>{extension(selected.file.type).toUpperCase()} · {selected.file.type.split('/')[1]?.toUpperCase()}</span></div>
      <div className="batch-rename">
        <div className="batch-rename-heading"><strong>Batch image renaming</strong><span>Numbered from 1, 2, 3…</span></div>
        <label htmlFor="batch-prefix">Filename template</label>
        <div className="batch-rename-input"><input id="batch-prefix" type="text" value={batchPrefix} onChange={e=>setBatchPrefix(e.target.value)} placeholder="e.g. product-{index}-{width}x{height}"/><button type="button" disabled={busy || !items.length} onClick={applyBatchRename}>APPLY TO ALL</button></div>
        <div className="batch-rename-preview"><strong>Preview filenames</strong>{items.slice(0,5).map((item,index)=><span key={item.id}>{batchPreviewName(item,index)}</span>)}{items.length>5 && <small>and {items.length-5} more…</small>}</div>
        <small>Tokens: {'{name}'}, {'{index}'}, {'{width}'}, {'{height}'}, {'{date}'}, {'{format}'}. Without tokens, numbering is appended automatically. Original files are unchanged.</small>
      </div>
      <div className="filename-editor"><label htmlFor="output-filename">Output filename</label><div><input id="output-filename" type="text" value={selected.outputName ?? selected.file.name.replace(/\.[^.]+$/, '')} onChange={e=>renameItem(selected.id,e.target.value)} placeholder="Enter a filename"/><span>.{extension(tab === 'background' ? 'image/png' : tab === 'exif' || tab === 'resize' || tab === 'dpi' || tab === 'border' || tab === 'metadata' ? (selected.sourceBlob?.type || selected.file.type) : format)}</span></div><small>The file extension and processing suffix are added automatically when you save.</small></div>
      {tab === 'background' ? <div className="background-remover"><div className="metadata-editor-heading"><strong>Remove a flat or uniform background</strong><span>Click the image to sample its background color, then adjust tolerance. The same sampled color is used for every image in the queue.</span></div><div className="background-sample-wrap"><img className="background-sample-image" src={selected.preview} alt="Click to sample background color" onClick={sampleBackgroundColor}/><span>Tap the background area to sample a color</span></div><div className="background-controls"><label>Sampled background color<input type="color" value={removeBgColor} onChange={e=>setRemoveBgColor(e.target.value)}/></label><label>Tolerance: {removeBgTolerance}<input type="range" min="0" max="150" value={removeBgTolerance} onChange={e=>setRemoveBgTolerance(Number(e.target.value))}/></label></div><div className="background-swatch"><span style={{backgroundColor:removeBgColor}}/> Selected color: {removeBgColor}</div><small>This tool removes only background-colored pixels connected to the image edges. It works best on plain backgrounds; it is not AI subject segmentation. Output is transparent PNG and processing stays on your device. For batch use, choose a color that matches the backgrounds across the queue.</small></div> : tab === 'quality' ? <div className="resolution-check">
<div className="metadata-editor-heading"><strong>Print resolution quality check</strong><span>Estimate effective pixels per inch at your intended print size. This measures pixel resolution, not focus, sharpness, or source-image quality.</span></div>
<div className="resolution-selected"><strong>{selected.width && selected.height ? selected.width + ' × ' + selected.height + ' px' : 'Dimensions unavailable'}</strong><span>{selected.width && selected.height ? (selected.width*selected.height/1000000).toFixed(2) + ' megapixels' : 'Could not read image dimensions'}</span></div>
<div className="resolution-inputs"><label>Target print width (in)<input type="number" min="0.1" max="200" step="0.1" value={printWidth} onChange={e=>setPrintWidth(e.target.value)}/></label><label>Target print height (in)<input type="number" min="0.1" max="200" step="0.1" value={printHeight} onChange={e=>setPrintHeight(e.target.value)}/></label></div>
<div className="resolution-result"><strong>Estimated effective resolution</strong><b>{selected.width && selected.height && Number(printWidth)>0 && Number(printHeight)>0 ? Math.round(Math.min(selected.width/Number(printWidth),selected.height/Number(printHeight))) + ' PPI' : '—'}</b><span>{selected.width && selected.height && Number(printWidth)>0 && Number(printHeight)>0 ? (Math.min(selected.width/Number(printWidth),selected.height/Number(printHeight))>=300?'High detail · 300+ PPI':Math.min(selected.width/Number(printWidth),selected.height/Number(printHeight))>=200?'Good · 200–299 PPI':Math.min(selected.width/Number(printWidth),selected.height/Number(printHeight))>=150?'Basic print · 150–199 PPI':'Low resolution · below 150 PPI') : 'Enter valid print dimensions.'}</span></div>
<div className="resolution-print-sizes"><strong>Maximum print size at common resolutions</strong><span>300 PPI: {(selected.width/300).toFixed(2)} × {(selected.height/300).toFixed(2)} inches</span><span>200 PPI: {(selected.width/200).toFixed(2)} × {(selected.height/200).toFixed(2)} inches</span><span>150 PPI: {(selected.width/150).toFixed(2)} × {(selected.height/150).toFixed(2)} inches</span></div>
<div className="resolution-queue"><strong>Entire queue · {items.length} image(s)</strong>{items.map(item=>{const dpi=item.width&&item.height&&Number(printWidth)>0&&Number(printHeight)>0?Math.min(item.width/Number(printWidth),item.height/Number(printHeight)):0;return <div className="resolution-queue-row" key={item.id}><span>{item.file.name}</span><b>{dpi?Math.round(dpi)+' PPI':'Unavailable'}</b><small>{dpi>=300?'High detail':dpi>=200?'Good':dpi>=150?'Basic':'Low / unavailable'}</small></div>;})}</div>
<small>Estimates assume the full image fits inside the requested print dimensions without cropping. The existing DPI Editor changes resolution metadata; this checker evaluates actual pixel dimensions.</small>
</div> : tab === 'compare' ? <div className="metadata-compare"><div className="metadata-editor-heading"><strong>Original vs processed metadata</strong><span>Compare file properties and readable EXIF fields. Process an image first, then run the comparison.</span></div>{!selected.result ? <p className="metadata-compare-empty">No processed copy yet. Use Compressor, Converter, Resize, or another processing tool first.</p> : <><button type="button" disabled={comparisonLoading} onClick={compareMetadata}>{comparisonLoading?'COMPARING…':'COMPARE ORIGINAL & PROCESSED'}</button>{metadataComparison.length>0 && <div className="metadata-compare-table"><div className="metadata-compare-row metadata-compare-head"><strong>Property</strong><strong>Original</strong><strong>Processed</strong><strong>Change</strong></div>{metadataComparison.map((row,index)=><div className="metadata-compare-row" key={row.label+index}><strong>{row.label}</strong><span>{row.original}</span><span>{row.processed}</span><b className={row.changed?'metadata-changed':'metadata-same'}>{row.changed?'Changed':'Same'}</b></div>)}</div>}<small>Comparison is performed locally. EXIF fields are shown when readable; other metadata formats may not be exposed by the browser.</small></>}</div> : tab === 'dpi' ? <div className="dpi-editor"><div className="metadata-editor-heading"><strong>Print resolution</strong><span>Set DPI metadata without changing the image's pixel dimensions</span></div><label>Target resolution<select value={targetDpi} onChange={e=>setTargetDpi(e.target.value)}><option value="72">72 DPI — screen / draft</option><option value="150">150 DPI — standard print</option><option value="300">300 DPI — high-quality print</option><option value="600">600 DPI — fine detail</option><option value="1200">1200 DPI — specialized print</option></select></label><label>Custom DPI<input type="number" min="1" max="65535" value={targetDpi} onChange={e=>setTargetDpi(e.target.value)}/></label><div className="dpi-size"><strong>Estimated print size at {Math.max(1,Number(targetDpi)||300)} DPI</strong><span>{(selected.width/Math.max(1,Number(targetDpi)||300)).toFixed(2)} × {(selected.height/Math.max(1,Number(targetDpi)||300)).toFixed(2)} inches</span><span>{(selected.width*2.54/Math.max(1,Number(targetDpi)||300)).toFixed(2)} × {(selected.height*2.54/Math.max(1,Number(targetDpi)||300)).toFixed(2)} cm</span></div><button type="button" disabled={busy||!items.length||!Number.isFinite(Number(targetDpi))||Number(targetDpi)<1||Number(targetDpi)>65535} onClick={()=>processSelectedImage()}>APPLY DPI TO SELECTED IMAGE</button><small>Use SET DPI above to apply this setting to every image. PNG and JPEG are supported. Original pixel dimensions are preserved; only resolution metadata changes.</small></div> : tab === 'border' ? <div className="border-editor"><div className="metadata-editor-heading"><strong>Image border &amp; padding</strong><span>Add a frame or breathing room around your image</span></div><label>Padding (px)<input type="number" min="0" max="1000" value={borderPadding} onChange={e=>setBorderPadding(e.target.value)}/></label><label>Border thickness (px)<input type="number" min="0" max="100" value={borderWidth} onChange={e=>setBorderWidth(e.target.value)}/></label><label>Border color<input type="color" value={borderColor} onChange={e=>setBorderColor(e.target.value)}/></label><label>Background color<input type="color" value={backgroundColor} onChange={e=>setBackgroundColor(e.target.value)} disabled={transparentBackground}/></label><label className="border-transparent"><input type="checkbox" checked={transparentBackground} onChange={e=>setTransparentBackground(e.target.checked)}/> Transparent background (PNG/WebP)</label><small>Settings apply to the selected image when you press APPLY BORDER. Original files remain unchanged. Transparent backgrounds are preserved where supported.</small></div> : tab === 'metadata' ? <div className="metadata-editor"><div className="metadata-editor-heading"><strong>Edit image metadata</strong><span>Apply these details to one image or the entire queue</span></div>{(['title','author','copyright','description'] as const).map(key=><label key={key}>{key[0].toUpperCase()+key.slice(1)}{key==='description'?<textarea value={editableMetadata[key]} onChange={e=>setEditableMetadata(prev=>({...prev,[key]:e.target.value}))} placeholder="Describe this image"/>:<input value={editableMetadata[key]} onChange={e=>setEditableMetadata(prev=>({...prev,[key]:e.target.value}))} placeholder={'Enter '+key}/>}</label>)}<button type="button" disabled={busy||!items.length} onClick={()=>processAll()}>APPLY METADATA TO ALL IMAGES</button><small>Choose JPEG or PNG images. Metadata is embedded in the downloaded files; original files remain unchanged.</small></div> : tab !== 'exif' ? <div className="details-content">
        {tab === 'resize' && <div className="resize-controls"><div className="resize-heading"><strong>Resize image</strong><span>Original proportions are locked</span></div><div className="resize-fields"><label>Width (px)<input type="number" min="1" max="12000" value={resizeWidth} onChange={e=>{const v=e.target.value;setResizeWidth(v);if(v && Number(v)>0)setResizeHeight(String(Math.max(1,Math.round(Number(v)/resizeRatio))));}}/></label><span>×</span><label>Height (px)<input type="number" min="1" max="12000" value={resizeHeight} onChange={e=>{const v=e.target.value;setResizeHeight(v);if(v && Number(v)>0)setResizeWidth(String(Math.max(1,Math.round(Number(v)*resizeRatio))));}}/></label></div><p>Choose a width or height, then press RESIZE above. The other dimension updates automatically.</p></div>}
        {tab === 'converter' && <div className="format-control"><label htmlFor="output-format">Convert format</label><select id="output-format" value={format} onChange={e=>setFormat(e.target.value)}><option value="image/webp">WebP</option><option value="image/jpeg">JPG</option><option value="image/png">PNG</option></select><div className="conversion-presets" aria-label="One-click batch conversion presets"><button type="button" disabled={busy || !items.length} onClick={()=>processAll('image/png')}>CONVERT ALL TO PNG</button><button type="button" disabled={busy || !items.length} onClick={()=>processAll('image/jpeg')}>CONVERT ALL TO JPG</button><button type="button" disabled={busy || !items.length} onClick={()=>processAll('image/webp')}>CONVERT ALL TO WEBP</button></div><small>Choose a preset to convert every image in your queue immediately.</small></div>}
        {tab === 'compress' && <div className="format-control"><label htmlFor="compress-output-format">Compressed output format</label><select id="compress-output-format" value={format} onChange={e=>setFormat(e.target.value)}><option value="image/png">PNG</option><option value="image/jpeg">JPG</option><option value="image/webp">WebP</option></select><small>Choose the format for compressed images. PNG keeps transparency; JPG and WebP can usually produce smaller files. JPG does not support transparency.</small></div>}
        <div className="size-comparison">
          <div><span>Before:</span><strong>{formatBytes(selected.file.size)}</strong></div>
          <div><span>After:</span><strong className={selected.outputSize && selected.outputSize < selected.file.size ? 'positive':''}>{selected.outputSize ? formatBytes(selected.outputSize)+' ('+ (selected.outputSize < selected.file.size ? '-' : '+') + Math.abs(savingFor(selected))+'%)' : '—'}</strong></div>
        </div>
        <div className="comparison-section">
          <div className="comparison-heading"><strong>Visual quality comparison</strong><span>{selected.result ? 'Drag the handle to compare' : 'Process this image to compare results'}</span></div>
          {selected.result ? <div className="comparison-slider">
            <img className="comparison-before" src={selected.preview} alt="Original image"/>
            <div className="comparison-after" style={{ clipPath: `inset(0 0 0 ${comparePosition}%)` }}>
              <img src={selected.result} alt="Compressed image"/>
            </div>
            <span className="comparison-label before-label">BEFORE</span>
            <span className="comparison-label after-label">AFTER</span>
            <div className="comparison-divider" style={{ left: `${comparePosition}%` }}><span>↔</span></div>
            <input className="comparison-range" type="range" min="0" max="100" value={comparePosition} onChange={e=>setComparePosition(Number(e.target.value))} aria-label="Drag to compare original and processed image"/>
          </div> : <div className="comparison-empty">
            <div><span>BEFORE</span><img src={selected.preview} alt="Original image"/></div>
            <div className="after-placeholder">Process image to preview the result</div>
          </div>}
        </div>
      </div> : <div className="exif-box"><strong>EXIF metadata {Object.keys(selected.metadata).length ? 'found' : 'not found'}</strong>{Object.keys(selected.metadata).length ? Object.entries(selected.metadata).map(([k,v])=><div key={k}><span>{k}</span><b>{v}</b></div>) : <p>No readable EXIF camera metadata found in this image.</p>}</div>}
      <p className="privacy-note">🔒 Processing happens in your browser — your files never leave your device.</p>
    </section>}
    <section className="seo-content" aria-labelledby="seo-heading">
      <div className="seo-intro">
        <h2 id="seo-heading">Compress images online for free</h2>
        <p>Use CompressPNG as a free online image compressor for everyday image optimization. Add PNG, JPG, WebP, HEIC or HEIF images, choose a tool, and process your files in your browser without sending the image files to an upload server.</p>
        <p><a className="seo-page-link" href="/background-remover/">Explore the free online background remover</a> · <a className="seo-page-link" href="/pdf-compressor/">Try the free PDF compressor</a></p>
      </div>
      <div className="seo-grid">
        <article>
          <h3>Compress PNG, JPG and WebP images</h3>
          <p>Reduce image file sizes for websites, sharing and storage. The amount of compression depends on the original image, its format and the output settings. Check the before-and-after preview and file sizes before saving.</p>
        </article>
        <article>
          <h3>Convert and resize images</h3>
          <p>Convert images between PNG, JPG and WebP, or resize an image while keeping its proportions. Batch tools let you process multiple images in one session and download the finished files together.</p>
        </article>
        <article>
          <h3>Keep image processing on your device</h3>
          <p>Image compression, conversion and editing run in your browser. Your selected image files are not uploaded to a processing server. This helps you work with personal photos and website assets while keeping the originals on your device.</p>
        </article>
        <article>
          <h3>Remove a simple image background</h3>
          <p>Use the background remover to make a uniform background transparent. Select a background color from the image and remove connected areas of that color. It works best on images with clean, solid-color backgrounds; it is not an AI subject-segmentation tool.</p>
        </article>
        <article>
          <h3>Inspect and manage image metadata</h3>
          <p>Use the EXIF viewer to check readable camera details, remove EXIF data, compare metadata, or edit supported image metadata. Metadata availability depends on the image format and the information stored in the original file.</p>
        </article>
      </div>
      <nav className="seo-tool-directory" aria-label="All image tools">
        <h2>Explore all free image tools</h2>
        <p>Open a dedicated guide for each CompressPNG tool:</p>
        <ul>
          <li><a href="/compress-png/">Compress PNG Online</a></li>
          <li><a href="/image-compressor/">Free Image Compressor</a></li>
          <li><a href="/image-converter/">Image Format Converter</a></li>
          <li><a href="/image-resizer/">Image Resizer</a></li>
          <li><a href="/exif-viewer-remover/">EXIF Viewer &amp; Remover</a></li>
          <li><a href="/image-metadata-editor/">Image Metadata Editor</a></li>
          <li><a href="/metadata-comparison/">Image Metadata Comparison</a></li>
          <li><a href="/image-border-padding/">Image Border &amp; Padding</a></li>
          <li><a href="/dpi-editor/">Image DPI Editor</a></li>
          <li><a href="/image-resolution-checker/">Image Resolution Checker</a></li>
          <li><a href="/background-remover/">Background Remover</a></li>
          <li><a href="/pdf-compressor/">PDF Compressor</a></li>
        </ul>
      </nav>
      <div className="seo-howto">
        <h2>How to compress an image</h2>
        <ol>
          <li>Select one or more images from your device, or drag them into the tool.</li>
          <li>Choose Compressor to reduce file size, or select Converter, Resize or another image tool.</li>
          <li>Review the processed preview and compare the original and output file sizes.</li>
          <li>Save an individual image or download all completed images together.</li>
        </ol>
      </div>
      <div className="seo-faq">
        <h2>Frequently asked questions</h2>
        <article>
          <h3>Is CompressPNG free to use?</h3>
          <p>Yes. The image tools are free to use, with no account or subscription required.</p>
        </article>
        <article>
          <h3>Are my images uploaded to a server?</h3>
          <p>No. Image files are processed locally in your browser and are not uploaded to a processing server.</p>
        </article>
        <article>
          <h3>Which image formats are supported?</h3>
          <p>You can open PNG, JPG, WebP, HEIC and HEIF images. Available output formats include PNG, JPG and WebP, depending on the selected tool and your browser.</p>
        </article>
        <article>
          <h3>Will compression always make an image smaller?</h3>
          <p>Not always. Results depend on the source image and output format. Some already-optimized images may show little improvement or may become larger, so check the size comparison before downloading.</p>
        </article>
        <article>
          <h3>Can I process multiple images at once?</h3>
          <p>Yes. Add multiple images to the queue, process them with the selected tool, and use Save All to download the completed files together.</p>
        </article>
        <article>
          <h3>Can I remove an image background?</h3>
          <p>Yes. The background remover can remove a selected background color and make connected matching areas transparent. It works best with plain, uniform backgrounds rather than complex scenes or detailed hair and edges.</p>
        </article>
        <article>
          <h3>Does resizing change the original file?</h3>
          <p>No. The tool creates a processed copy for download. Your original image remains unchanged on your device.</p>
        </article>
      </div>
    </section>
    {zoomItemId && items.some(item=>item.id===zoomItemId) && <div className="zoom-modal" role="dialog" aria-modal="true" aria-label="Image zoom preview" onClick={()=>setZoomItemId(null)}>
      <div className="zoom-dialog" onClick={e=>e.stopPropagation()}>
        <div className="zoom-top"><strong>{items.find(item=>item.id===zoomItemId)?.file.name}</strong><button onClick={()=>setZoomItemId(null)} aria-label="Close image preview">×</button></div>
        <div className="zoom-image-area"><img src={items.find(item=>item.id===zoomItemId)?.preview} alt="Large image preview" style={{transform:`scale(${zoomLevel})`}}/></div>
        <div className="zoom-controls"><button onClick={()=>setZoomLevel(value=>Math.max(1,Number((value-0.25).toFixed(2))))} disabled={zoomLevel<=1} aria-label="Zoom out">−</button><input type="range" min="1" max="3" step="0.25" value={zoomLevel} onChange={e=>setZoomLevel(Number(e.target.value))} aria-label="Image zoom level"/><button onClick={()=>setZoomLevel(value=>Math.min(3,Number((value+0.25).toFixed(2))))} disabled={zoomLevel>=3} aria-label="Zoom in">+</button><span>{Math.round(zoomLevel*100)}%</span></div>
      </div>
    </div>}
    <footer><strong>CompressPNG</strong><span>Your images stay on your device while you convert, compress or remove metadata.</span><small>© {new Date().getFullYear()} CompressPNG</small></footer>
  </main>;
}
