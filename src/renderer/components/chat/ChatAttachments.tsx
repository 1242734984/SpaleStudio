import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, FileText, Maximize2, X } from 'lucide-react';
import { marked } from 'marked';
import type { ChatAttachment, ChatItem } from '../../../shared/chat-types';
import type { ChatApi, ChatDraftAttachment } from '../../stores/chat-store';
import { useChatHost } from '../../lib/chat-host';
import { ChatImagePreview } from './ChatImagePreview';

let previewReads = 0;
const previewQueue: Array<() => void> = [];
function readPreview(api: ChatApi, threadId: string, attachmentId: string, wanted = () => true): Promise<{dataUrl?: string; text?: string}> {
  return new Promise((resolve, reject) => {
    const run = () => {
      if (!wanted()) { reject(new Error('Preview no longer visible.')); drain(); return; }
      previewReads++;
      void api('attachment', {id: threadId, attachmentId}).then(result => resolve({dataUrl: typeof result.dataUrl === 'string' ? result.dataUrl : undefined, text: typeof result.text === 'string' ? result.text : undefined}), reject).finally(() => { previewReads--; drain(); });
    };
    const drain = () => { while (previewReads < 2 && previewQueue.length) previewQueue.shift()?.(); };
    previewQueue.push(run); drain();
  });
}

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
const sizeText = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.ceil(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
const localPath = (path: string) => !!path && !/^(?:https?:|mailto:|#|data:|javascript:|vbscript:|blob:)/i.test(path);

export function withoutSvgSketches(text: string): string {
  let count=0;
  return text.replace(/^```svg[ \t]*\n([\s\S]*?)^```[ \t]*$/gmi, (whole, svg: string) => count < 4 && svg.length <= 256 * 1024 && /<svg[\s>]/i.test(svg) ? (count++, '') : whole);
}

export function AttachmentCard({threadId,attachment,compact=false,message=false,onRemove}: {threadId:string;attachment:ChatDraftAttachment;compact?:boolean;message?:boolean;onRemove?:()=>void}) {
  const { api, saveAttachment } = useChatHost();
  const [preview,setPreview] = useState<{dataUrl?:string;text?:string}>(()=>({dataUrl:attachment.previewUrl}));
  const [open,setOpen] = useState(false);
  const [error,setError] = useState('');
  const [saving,setSaving] = useState(false);
  const card = useRef<HTMLDivElement>(null);
  const [visible,setVisible] = useState(false);
  const generation = useRef(0), mounted = useRef(false);
  const pendingRead = useRef<Promise<{dataUrl?:string;text?:string}> | null>(null);
  const pendingShow = useRef<number | null>(null);
  const visibleNow = useRef(visible), openNow = useRef(open);
  visibleNow.current = visible; openNow.current = open;
  useEffect(() => {
    mounted.current=true; generation.current++;
    setPreview({dataUrl:attachment.previewUrl}); setOpen(false);
    return () => { mounted.current=false; generation.current++; pendingRead.current=null; pendingShow.current=null; };
  },[threadId,attachment.id]);
  const loadPreview = () => {
    if(pendingRead.current) return pendingRead.current;
    const current=generation.current;
    const request=readPreview(api,threadId,attachment.id,()=>mounted.current && generation.current===current
      && (visibleNow.current || openNow.current || pendingShow.current===current))
      .finally(()=>{if(pendingRead.current===request)pendingRead.current=null;});
    pendingRead.current=request;
    return request;
  };
  useEffect(() => {
    const observer=new IntersectionObserver(entries => setVisible(entries.some(e=>e.isIntersecting)), {rootMargin:'150px'});
    if(card.current)observer.observe(card.current);
    return ()=>observer.disconnect();
  },[]);
  const image = attachment.mimeType.startsWith('image/');
  useEffect(() => {
    let active=true;
    if(attachment.previewUrl) {setPreview({dataUrl:attachment.previewUrl});return;}
    if(attachment.uploading || attachment.uploadError || !image || attachment.size>20*1024*1024) return;
    if(!visible && !open) {setPreview({});return;}
    if(preview.dataUrl) return;
    void loadPreview().then(r => {if(active)setPreview(r);}).catch(e => {if(active)setError(errorText(e));});
    return () => {active=false;};
  },[threadId,attachment.id,image,attachment.size,attachment.previewUrl,attachment.uploading,attachment.uploadError,visible,open,preview.dataUrl]);
  const save = async () => {
    if(saving) return;
    setSaving(true);setError('');
    try {
      const path=await window.spalestudio.systemSaveFile({title:'Save attachment',defaultName:attachment.name});
      if(path) await saveAttachment(threadId,attachment,path);
    } catch(e) {setError(errorText(e));} finally {setSaving(false);}
  };
  const show = async () => {
    if(pendingShow.current!==null) return;
    const current=generation.current;
    pendingShow.current=current;
    setError('');
    try {
      let p=preview;
      if(!p.dataUrl && !p.text) p=await loadPreview();
      if(!mounted.current || generation.current!==current || pendingShow.current!==current) return;
      setPreview(p);
      if(p.dataUrl || p.text) setOpen(true); else setError('Preview unavailable. Use Save As to open this file.');
    } catch(e) {if(mounted.current && generation.current===current)setError(errorText(e));}
    finally {if(pendingShow.current===current)pendingShow.current=null;}
  };
  return <div ref={card} className={`chat-file${compact?' chat-file--compact':''}${message && image?' chat-file--message':''}`}>
    {!compact && image && attachment.size <= 20*1024*1024 && <button type="button" className="chat-file-image" onClick={() => {void show();}} aria-label={`Preview ${attachment.name}`}>{preview.dataUrl ? <img src={preview.dataUrl} alt={attachment.name} loading="lazy" /> : <FileText size={22} />}<span><Maximize2 size={14} /></span></button>}
    <div className="chat-file-info">
      <button type="button" className="chat-file-name" title={attachment.name} onClick={() => {void show();}}>
        {compact && preview.dataUrl ? <img src={preview.dataUrl} alt="" /> : <FileText size={17} />}
        <span><strong>{attachment.name}</strong><small>{sizeText(attachment.size)}</small></span>
      </button>
      {onRemove ? <button type="button" className="chat-file-action" onClick={onRemove} aria-label={`Remove ${attachment.name}`} title="Remove attachment"><X size={12} /></button>
        : <button type="button" className="chat-file-action" onClick={() => {void save();}} disabled={saving || attachment.uploading || !!attachment.uploadError} aria-label={`Save ${attachment.name}`} title="Save As"><Download size={13} /></button>}
    </div>
    {compact && attachment.uploading && <p className="chat-file-upload" role="status">Uploading…</p>}
    {(error || attachment.uploadError) && <p className="chat-file-error" role="alert">{error || attachment.uploadError}</p>}
    {open && <ChatImagePreview name={attachment.name} src={preview.dataUrl} text={preview.text} onClose={() => setOpen(false)} onSave={() => {void save();}} />}
  </div>;
}

function LinkedFile({threadId,item,path}: {threadId:string;item:ChatItem;path:string}) {
  const { api } = useChatHost();
  const [attachment,setAttachment]=useState<ChatAttachment|undefined>(()=>item.attachments?.find(a=>a.sourcePath===path));
  const [error,setError]=useState('');
  useEffect(() => {
    if(attachment)return;
    let active=true;
    void api('artifact',{id:threadId,itemId:item.id,path}).then(r=>{if(active)setAttachment(r.attachment as ChatAttachment);}).catch(e=>{if(active)setError(errorText(e));});
    return ()=>{active=false;};
  },[threadId,item.id,path,attachment]);
  if(attachment)return <AttachmentCard threadId={threadId} attachment={attachment} message />;
  return <div className="chat-linked-file"><FileText size={14}/><span>{path.split(/[\\/]/).pop()}<small>{error || 'Loading file…'}</small></span></div>;
}

function SvgSketch({svg,index}: {svg:string;index:number}) {
  const [open,setOpen]=useState(false);
  const [error,setError]=useState('');
  const name=`sketch-${index+1}.svg`;
  const [src,setSrc]=useState('');
  useEffect(()=>{const url=URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));setSrc(url);return ()=>URL.revokeObjectURL(url);},[svg]);
  const save=async()=>{
    try {
      const path=await window.spalestudio.systemSaveFile({title:'Save sketch',defaultName:name});
      if(path) {const result=await window.spalestudio.fsWriteFile(path,svg);if(!result.success)throw Error(result.error || 'Could not save sketch');}
    } catch(e){setError(errorText(e));}
  };
  return <div className="chat-file chat-sketch"><button type="button" className="chat-file-image" onClick={()=>setOpen(true)} aria-label={`Preview ${name}`}><img src={src} alt="Generated sketch"/><span><Maximize2 size={14}/></span></button>
    <div className="chat-file-info"><span className="chat-sketch-name">Sketch <small>SVG</small></span><button type="button" className="chat-file-action" onClick={()=>{void save();}} aria-label={`Save ${name}`} title="Save As"><Download size={13}/></button></div>
    {error && <p className="chat-file-error" role="alert">{error}</p>}
    {open && <ChatImagePreview name={name} src={src} onClose={()=>setOpen(false)} onSave={()=>{void save();}}/>}
  </div>;
}

export function ChatArtifacts({threadId,item,hide}: {threadId:string;item:ChatItem;hide?:ReadonlySet<string>}) {
  const {paths,sketches}=useMemo(()=>{
    const paths:string[]=[];const sketches:string[]=[];
    try {marked.walkTokens(marked.lexer(item.text), token=>{
      if((token.type==='link'||token.type==='image') && localPath(token.href) && paths.length<10) {
        let path=token.href;try{path=decodeURIComponent(path);}catch{}
        if(!paths.includes(path))paths.push(path);
      }
      if(token.type==='code' && token.lang?.trim().toLowerCase()==='svg' && token.text.length<=256*1024 && /<svg[\s>]/i.test(token.text) && sketches.length<4)sketches.push(token.text);
    });}catch{}
    return {paths,sketches};
  },[item.text]);
  if(!paths.length && !sketches.length && !item.attachments?.length)return null;
  return <div className="chat-artifacts">
    {paths.map(path=><LinkedFile key={`${item.id}:${path}`} threadId={threadId} item={item} path={path}/>)}
    {item.attachments?.filter(a=>(!a.sourcePath || !paths.includes(a.sourcePath)) && !hide?.has(a.id)).map(a=><AttachmentCard key={a.id} threadId={threadId} attachment={a} message/>)}
    {sketches.map((svg,index)=><SvgSketch key={index} svg={svg} index={index}/>)}
  </div>;
}
