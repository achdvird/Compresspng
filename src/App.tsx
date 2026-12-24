import { useEffect, useRef, useState } from 'react';

type Meta = Record<string, string>;
const formatBytes = (n: number) => n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(2) + ' MB';

function readExif(buffer: ArrayBuffer): Meta {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const result: Meta = {};
  if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return result;
  let offset = 2;
  while (offset + 4 < view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break;
    const marker = view.getUint8(offset + 1);
    const length = view.getUint16(offset + 2);
    if (marker === 0xe1 && length > 8 && String.fromCharCode(...bytes.slice(offset + 4, offset + 10)) === 'Exif\0\0') {
      const tiff = offset + 10;
      const little = view.getUint16(tiff) === 0x4949;
      const u16 = (p: number) => view.getUint16(p, little);
      const u32 = (p: number) => view.getUint32(p, little);
      const types: Record<number, number> = { 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 9: 4, 10: 8 };
      const readIfd = (relative: number, prefix = '') => {
        const start = tiff + relative;
        if (start < tiff || start + 2 > view.byteLength) return;
        const count = Math.min(u16(start), 256);
        for (let i = 0; i < count; i++) {
          const p = start + 2 + i * 12;
          if (p + 12 > view.byteLength) break;
          const tag = u16(p), type = u16(p + 2), n = u32(p + 4), unit = types[type] || 0;
          const size = n * unit;
          const data = size <= 4 ? p + 8 : tiff + u32(p + 8);
          if (data < tiff || data + Math.min(size, 1024) > view.byteLength) continue;
          if ([0x010f,0x0110,0x0132,0x9003,0x9004,0x829a,0x829d,0x8827,0x0112].includes(tag)) {
            let value = '';
            if (type === 2) value = new TextDecoder().decode(bytes.slice(data, data + Math.min(n, 128))).replace(/\0/g, '').trim();
            else if (type === 3) value = String(u16(data));
            else if (type === 4) value = String(u32(data));
            else if (type === 5 && n > 0) value = u32(data) + '/' + (u32(data + 4) || 1);
            const names: Record<number,string> = {0x010f:'Camera make',0x0110:'Camera model',0x0132:'Date modified',0x9003:'Date taken',0x9004:'Date digitized',0x829a:'Exposure time',0x829d:'F-number',0x8827:'ISO',0x0112:'Orientation'};
            if (value) result[names[tag] || prefix + 'Tag ' + tag] = value;
          }
          if (tag === 0x8769 || tag === 0x8825) readIfd(u32(p + 8), tag === 0x8825 ? 'GPS ' : 'EXIF ');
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
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [output, setOutput] = useState('');
  const [outputSize, setOutputSize] = useState(0);
  const [quality, setQuality] = useState(82);
  const [format, setFormat] = useState('image/webp');
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'compress'|'exif'>('compress');
  const [metadata, setMetadata] = useState<Meta>({});
  const [notice, setNotice] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); if (output) URL.revokeObjectURL(output); }, [preview, output]);

  function loadFile(next: File) {
    if (!['image/png','image/jpeg','image/webp'].includes(next.type)) { setNotice('Please choose a PNG, JPG, or WebP image.'); return; }
    setFile(next); setPreview(URL.createObjectURL(next)); setOutput(''); setOutputSize(0); setNotice('');
    next.arrayBuffer().then(b => setMetadata(readExif(b)));
  }
  async function processImage(removeOnly = false) {
    if (!file) return;
    setBusy(true); setNotice('');
    try {
      const image = await createImageBitmap(file);
      const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Your browser could not process this image.');
      if (format === 'image/jpeg') { ctx.fillStyle = '#ffffff'; ctx.fillRect(0,0,canvas.width,canvas.height); }
      ctx.drawImage(image,0,0); image.close();
      const mime = removeOnly ? file.type : format;
      const blob = await new Promise<Blob>((resolve,reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('This output format is not supported by your browser.')), mime, quality / 100));
      if (output) URL.revokeObjectURL(output);
      setOutput(URL.createObjectURL(blob)); setOutputSize(blob.size);
      setNotice(removeOnly ? 'Metadata-free copy ready. Re-encoding may change image quality or file size.' : 'Your compressed image is ready.');
    } catch (e) { setNotice(e instanceof Error ? e.message : 'Something went wrong.'); }
    finally { setBusy(false); }
  }
  const savings = file && outputSize ? Math.max(0, Math.round((1 - outputSize / file.size) * 100)) : 0;
  return <main className="shell">
    <header className="top"><a className="brand" href="#"><span className="brand-icon">C</span>Compress<span>PNG</span></a><span className="privacy">🔒 Files stay on your device</span></header>
    <section className="hero"><div className="eyebrow">FREE ONLINE IMAGE TOOLS</div><h1>Compress images.<br/><span>Keep quality.</span></h1><p>Make images smaller in seconds. View and remove hidden photo metadata, too.</p></section>
    <nav className="tabs"><button className={tab==='compress'?'active':''} onClick={()=>setTab('compress')}>Image Compressor</button><button className={tab==='exif'?'active':''} onClick={()=>setTab('exif')}>EXIF Metadata Tool</button></nav>
    <section className="panel">
      <div className="panel-heading"><div><h2>{tab==='compress'?'Image compressor':'EXIF metadata viewer & remover'}</h2><p>{tab==='compress'?'Optimize PNG, JPG and WebP images locally.':'Inspect photo details and create a metadata-free copy.'}</p></div><span className="step">100% IN-BROWSER</span></div>
      <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={e=>e.target.files?.[0]&&loadFile(e.target.files[0])}/>
      {!file ? <button className="drop" onClick={()=>inputRef.current?.click()}><span className="upload-icon">↑</span><strong>Choose an image</strong><span>or click to browse · PNG, JPG, WebP</span></button> :
      <div className="workspace"><div className="fileline"><div className="filebadge">IMG</div><div className="fileinfo"><strong>{file.name}</strong><span>{formatBytes(file.size)}</span></div><button className="textbutton" onClick={()=>inputRef.current?.click()}>Change image</button></div>
        <div className="image-preview"><img src={preview} alt="Original image preview"/></div>
        {tab==='compress' ? <><div className="control"><label>Output format</label><select value={format} onChange={e=>setFormat(e.target.value)}><option value="image/webp">WebP — smaller files</option><option value="image/jpeg">JPG</option><option value="image/png">PNG — lossless</option></select></div><div className="control"><label>Quality <b>{quality}%</b></label><input type="range" min="10" max="100" value={quality} onChange={e=>setQuality(Number(e.target.value))}/><small>Quality applies to JPG and WebP. PNG export is lossless; this slider does not affect PNG.</small></div><button className="primary" disabled={busy} onClick={()=>processImage()}>{busy?'Processing…':'Compress image'}</button></> :
        <><div className="meta-title">EXIF metadata found</div>{Object.keys(metadata).length ? <div className="metadata">{Object.entries(metadata).map(([k,v])=><div key={k}><span>{k}</span><strong>{v}</strong></div>)}</div> : <p className="empty-meta">No readable EXIF camera metadata found. GPS details may be present in other metadata formats and are not currently displayed.</p>}<button className="primary" disabled={busy} onClick={()=>processImage(true)}>{busy?'Processing…':'Remove metadata & prepare download'}</button><small className="hint">Creates a newly encoded image file in your browser. Animated images are not supported in this first version.</small></>}
        {output && <div className="result"><div><strong>Ready to download</strong><span>{formatBytes(outputSize)}{tab==='compress'&&file?' · '+savings+'% smaller':''}</span></div><a className="download" href={output} download={file.name.replace(/\.[^.]+$/,'')+(tab==='exif'?'-metadata-removed': '-compressed')+(format==='image/jpeg'&&tab==='compress'?'.jpg':format==='image/png'&&tab==='compress'?'.png':'.webp')}>Download image ↓</a></div>}
      </div>}
      {notice && <p className="notice">{notice}</p>}
    </section>
    <footer><strong>CompressPNG</strong><span>Your images are processed locally in your browser. They are not uploaded to our image-processing server.</span><small>© {new Date().getFullYear()} CompressPNG</small></footer>
  </main>;
}