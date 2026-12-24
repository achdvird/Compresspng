import { useEffect, useRef, useState } from 'react';

type Meta = Record<string, string>;
type Item = { id: string; file: File; preview: string; result?: string; outputSize?: number; metadata: Meta };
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

export default function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [current, setCurrent] = useState(0);
  const [tab, setTab] = useState<'converter'|'compress'|'exif'>('compress');
  const [format, setFormat] = useState('image/webp');
  const [busy, setBusy] = useState(false);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [status, setStatus] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<Item[]>([]);
  const galleryRef = useRef<HTMLDivElement>(null);
  itemsRef.current = items;
  useEffect(() => () => { itemsRef.current.forEach(item => { URL.revokeObjectURL(item.preview); if (item.result) URL.revokeObjectURL(item.result); }); }, []);

  async function addFiles(list: FileList | File[]) {
    const incoming = Array.from(list), accepted = incoming.filter(f => ['image/png','image/jpeg','image/webp'].includes(f.type));
    const rejected = incoming.length - accepted.length;
    const additions = await Promise.all(accepted.map(async file => {
      const buffer = await file.arrayBuffer();
      return { id: String(Date.now()) + Math.random().toString(16).slice(2), file, preview: URL.createObjectURL(file), metadata: readExif(buffer) } as Item;
    }));
    setItems(prev => [...prev, ...additions]);
    if (additions.length) setCurrent(items.length);
    setStatus('Added ' + additions.length + ' of ' + incoming.length + (rejected ? '. Unsupported files skipped: ' + rejected + '.' : ' file(s).'));
    setNotice('');
  }

  function removeItem(id: string) {
    setItems(prev => {
      const removed = prev.find(item => item.id === id);
      if (removed) { URL.revokeObjectURL(removed.preview); if (removed.result) URL.revokeObjectURL(removed.result); }
      const next = prev.filter(item => item.id !== id);
      setCurrent(i => Math.max(0, Math.min(i, next.length - 1)));
      return next;
    });
  }

  function clearAll() {
    items.forEach(item => { URL.revokeObjectURL(item.preview); if (item.result) URL.revokeObjectURL(item.result); });
    setItems([]); setCurrent(0); setStatus('Workspace cleared.'); setNotice('');
    if (inputRef.current) inputRef.current.value = '';
  }

  async function processOne(item: Item, removeOnly = false) {
    const image = await createImageBitmap(item.file);
    const canvas = document.createElement('canvas');
    canvas.width = image.width; canvas.height = image.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) { image.close(); throw new Error('Your browser could not process this image.'); }
    const mime = removeOnly ? item.file.type : format;
    if (mime === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    ctx.drawImage(image, 0, 0); image.close();
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('This output format is not supported by your browser.')), mime, 0.82));
    if (blob.type !== mime) throw new Error('Your browser does not support ' + extension(mime).toUpperCase() + ' output.');
    const url = URL.createObjectURL(blob);
    setItems(prev => prev.map(x => {
      if (x.id !== item.id) return x;
      if (x.result) URL.revokeObjectURL(x.result);
      return { ...x, result: url, outputSize: blob.size };
    }));
  }

  async function processAll() {
    if (!items.length) return;
    setBusy(true); setNotice('');
    let done = 0;
    try {
      for (const item of items) {
        setProcessingId(item.id);
        await new Promise(resolve => window.setTimeout(resolve, 80));
        await processOne(item, tab === 'exif');
        done++;
      }
      setNotice(tab === 'exif' ? 'Metadata-free copies are ready. Re-encoding can change image quality or file size.' : done + ' image(s) compressed successfully.');
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Something went wrong.'); }
    finally { setProcessingId(null); setBusy(false); }
  }

  function saveItem(item: Item) {
    if (!item.result) return;
    const a = document.createElement('a');
    a.href = item.result;
    a.download = item.file.name.replace(/\.[^.]+$/, '') + (tab === 'exif' ? '-metadata-removed' : tab === 'converter' ? '-converted' : '-compressed') + '.' + extension(tab === 'exif' ? item.file.type : format);
    document.body.appendChild(a); a.click(); a.remove();
  }

  function saveAll() {
    const ready = items.filter(item => item.result);
    ready.forEach((item, index) => window.setTimeout(() => saveItem(item), index * 350));
    if (ready.length) setNotice('Starting ' + ready.length + ' download(s). Your browser may ask you to allow multiple downloads.');
  }

  const selected = items[current];
  const readyCount = items.filter(item => item.result).length;
  const savingFor = (item: Item) => item.outputSize ? Math.max(0, Math.round((1 - item.outputSize / item.file.size) * 100)) : 0;

  return <main className="shell">
    <header className="top"><a className="brand" href="#"><span className="brand-icon">C</span>Compress<span>PNG</span></a><span className="privacy">🔒 Files stay on your device</span></header>
    <section className="hero"><div className="eyebrow">FREE ONLINE IMAGE TOOLS</div><h1>Compress images.<br/><span>Keep quality.</span></h1><p>Convert, compress and clean image metadata — right in your browser.</p></section>
    <section className="workspace">
      <nav className="tabs workspace-tabs">
        <button className={tab==='converter'?'active':''} onClick={()=>{setTab('converter');setNotice('');}}>Converter</button>
        <button className={tab==='compress'?'active':''} onClick={()=>{setTab('compress');setNotice('');}}>Compressor</button>
        <button className={tab==='exif'?'active':''} onClick={()=>{setTab('exif');setNotice('');}}>EXIF</button>
      </nav>
      <div className="panel workspace-panel">
        <div className="toolbar">
          <button className="select-files" onClick={()=>inputRef.current?.click()}><span>⊕</span> SELECT FILES</button>
          <button className="clear-files" onClick={clearAll}><span>⊗</span> CLEAR</button>
          <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={e=>{if(e.target.files?.length) addFiles(e.target.files);e.currentTarget.value='';}}/>
        </div>
        {items.length === 0 ? <button className="drop" onClick={()=>inputRef.current?.click()}><span className="upload-icon">↑</span><strong>Select images to get started</strong><span>PNG, JPG and WebP · Multiple files supported</span></button> :
          <>
            <div className="gallery-heading"><span>{items.length} {items.length===1?'IMAGE':'IMAGES'} ADDED</span><span>Tap a card to view details</span></div>
            <div className="gallery-wrap">
              <button className="gallery-arrow previous" onClick={()=>galleryRef.current?.scrollBy({left:-250,behavior:'smooth'})} aria-label="Scroll images left">‹</button>
              <div className="gallery" ref={galleryRef}>
                {items.map((item,index)=><article className={'preview-card '+(index===current?'selected':'')} key={item.id} onClick={()=>setCurrent(index)}>
                  <button className="remove-current" onClick={e=>{e.stopPropagation();removeItem(item.id);}} aria-label="Remove image">×</button>
                  <img src={item.preview} alt={item.file.name}/>
                  <div className="preview-shade"/>
                  <strong className="preview-name">{item.file.name}</strong>
                  <span className="saving-number">{item.result ? '-' + savingFor(item) + '%' : '—'}</span>
                  {processingId === item.id && <div className="image-loading"><span className="loading-spinner"/><strong>COMPRESSING</strong></div>}
                  {item.result && <><button className="card-save" onClick={e=>{e.stopPropagation();saveItem(item);}}>↓ &nbsp; SAVE</button><span className="ready-label">DONE</span></>}
                </article>)}
              </div>
              <button className="gallery-arrow next" onClick={()=>galleryRef.current?.scrollBy({left:250,behavior:'smooth'})} aria-label="Scroll images right">›</button>
            </div>
            <div className="action-row">
              <button className="process-button" disabled={busy} onClick={processAll}><span>✣</span>{busy?'PROCESSING…':tab==='exif'?'REMOVE EXIF':tab==='converter'?'CONVERT':'COMPRESS'}</button>
              <button className="save-button" disabled={!readyCount || busy} onClick={saveAll}><span>↓</span> SAVE ALL <i>{readyCount}</i></button>
            </div>
          </>
        }
        {(status || notice) && <div className="status-message">{notice || status}</div>}
      </div>
    </section>
    {selected && <section className="details-panel">
      <div className="details-title"><h2>{selected.file.name}</h2><span>{extension(selected.file.type).toUpperCase()} · {selected.file.type.split('/')[1]?.toUpperCase()}</span></div>
      {tab !== 'exif' ? <div className="details-content">
        {tab === 'converter' && <div className="format-control"><label htmlFor="output-format">Convert format</label><select id="output-format" value={format} onChange={e=>setFormat(e.target.value)}><option value="image/webp">WebP</option><option value="image/jpeg">JPG</option><option value="image/png">PNG</option></select></div>}
        <div className="size-comparison">
          <div><span>Before:</span><strong>{formatBytes(selected.file.size)}</strong></div>
          <div><span>After:</span><strong className={selected.outputSize && selected.outputSize < selected.file.size ? 'positive':''}>{selected.outputSize ? formatBytes(selected.outputSize)+' ('+ (selected.outputSize < selected.file.size ? '-' : '+') + Math.abs(savingFor(selected))+'%)' : '—'}</strong></div>
        </div>
        <div className="compare-images">
          <div><span>BEFORE</span><img src={selected.preview} alt="Original image"/></div>
          <div><span>AFTER</span>{selected.result ? <img src={selected.result} alt="Processed image"/> : <div className="after-placeholder">Process image to preview result</div>}</div>
        </div>
      </div> : <div className="exif-box"><strong>EXIF metadata {Object.keys(selected.metadata).length ? 'found' : 'not found'}</strong>{Object.keys(selected.metadata).length ? Object.entries(selected.metadata).map(([k,v])=><div key={k}><span>{k}</span><b>{v}</b></div>) : <p>No readable EXIF camera metadata found in this image.</p>}</div>}
      <p className="privacy-note">🔒 Processing happens in your browser — your files never leave your device.</p>
    </section>}
    <footer><strong>CompressPNG</strong><span>Your images stay on your device while you convert, compress or remove metadata.</span><small>© {new Date().getFullYear()} CompressPNG</small></footer>
  </main>;
}
