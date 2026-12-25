"use client";
// Adapted from Marketerp/files/app/review/review.tsx and conversation.tsx.
// Slides and reviewers come exclusively from the authorised version and account.
import {useEffect, useRef, useState, type CSSProperties} from "react";
import {useQuery,useMutation} from "@tanstack/react-query";
import {ChevronLeft,Eye,EyeOff,MapPin,Maximize,MessageSquare,Minus,Plus,X} from "lucide-react";
import {api, errMsg, newRequestId} from "@/lib/client/api";
import {useAccount} from "./Shell";
import {CommentField,linkText,MessageBody} from "./CommentField";
import {ComposerTools,dropFiles} from "./comments/Composer";
import {useAttachments} from "./comments/files";
import {When} from "./ui";
import {ThreadView} from "./ThreadView";
import type {Version,Slide,Pin} from "./ReviewTypes";
import "./kit/review.css";
import "./review-board.css";

const CATEGORIES = [["whole_asset", "Whole asset"], ["headline_copy", "Headline / copy"], ["product", "Product"], ["logo", "Logo"], ["offer", "Offer"], ["layout", "Layout"]] as const;

export function PinViewer({ version, slide, choose, url, selectedPin, onSelectPin, onPinned }: { version: Version; slide: Slide; choose:(n:number)=>void; url: (id: string) => string; selectedPin: string | null; onSelectPin: (id: string | null) => void; onPinned: () => void }) {
  const acct = useAccount();
  const img = useRef<HTMLImageElement>(null);
  const [zoom, setZoom] = useState(1);
  const [draft, setDraft] = useState<{ x: number; y: number } | null>(null);
  const [body, setBody] = useState("");
  const [category, setCategory] = useState<string>("whole_asset");
  const [mentions, setMentions] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const rid = useRef(newRequestId());
  const members = useQuery({ queryKey: ["members", acct.accountId], queryFn: () => api<{ items: { id: string; name: string; side: string }[] }>(`/api/portal/clients/${acct.accountId}/members`) });
  const open = version.status === "in_review" || acct.isAgency;
  const isImage = slide.mime.startsWith("image/");
  const pins = version.pins.filter((p) => p.slide_no === slide.slide_no);

  const place = (e: React.MouseEvent<HTMLImageElement>) => {
    if (add.isPending || !open || !img.current) return;
    // Normalised to the displayed image box (zoom included in the rect; no letterboxing because the image sets its own height).
    const r = img.current.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const y = (e.clientY - r.top) / r.height;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    start(x,y);
    setError(null);
  };

  const files = useAttachments(acct.accountId), ready = (!!body.trim() || files.ids.length > 0) && !files.blocked;
  const add = useMutation({
    mutationFn: () => api<{ id: string }>(`/api/portal/clients/${acct.accountId}/versions/${version.id}/pins`, { method: "POST", json: { requestId: rid.current, slideNo: slide.slide_no, x: draft!.x, y: draft!.y, category, body, mentions, ...(files.ids.length ? {attachments: files.ids} : {}) } }),
    onSuccess: (r) => {
      files.clear();
      rid.current = newRequestId();
      setDraft(null);
      setBody("");
      setMentions([]);
      setFilter("All");
      onSelectPin(r.id);
      onPinned();
    },
    onError: (e) => setError(errMsg(e)), // keep the typed text
  });

  const [over,setOver] = useState(false);
  const [hidden,setHidden] = useState(false);
  const [filter,setFilter] = useState("All");
  const [dimensions,setDimensions] = useState<Record<string,number>>({});
  const [broken,setBroken] = useState(false);
  const panel=useRef<HTMLDivElement>(null);
  const canvas=useRef<HTMLDivElement>(null);
  const statusId=useRef(newRequestId());
  const active=pins.find(p=>p.id===selectedPin);
  const resolved=(p:Pin)=>p.status_revision%2===1;
  const shown=pins.filter(p=>filter==="All" || (filter==="Mentions" ? p.mentioned : (filter==="Resolved")===resolved(p)));
  const people=members.data?.items.filter(m=>m.id!==acct.user.id) ?? [];
  const status=useMutation({
    mutationFn:(pin:Pin)=>api(`/api/portal/clients/${acct.accountId}/versions/${version.id}/pins`,{
      method:"PATCH",json:{pinId:pin.id,expectedRevision:pin.status_revision,resolved:!resolved(pin),requestId:statusId.current}
    }),
    onSuccess:()=>{statusId.current=newRequestId();setError(null);setFilter("All");onPinned();},
    onError:(e)=>{setError(errMsg(e));onPinned();},
  });
  const position=({x,y}:{x:number;y:number})=>({left:x*100+"%",top:y*100+"%"});
  const rail = version.slides.length>1;
  const drafts=useRef(new Map<number,{body:string;mentions:string[];category:string}>());
  function changeSlide(n:number){
    if(n===slide.slide_no || add.isPending) return;
    drafts.current.set(slide.slide_no,{body,mentions,category});
    const saved=drafts.current.get(n);
    setBody(saved?.body??"");setMentions(saved?.mentions??[]);setCategory(saved?.category??"whole_asset");
    rid.current=newRequestId();setHidden(false);setZoom(1);setDraft(null);setError(null);setBroken(false);
    canvas.current?.scrollTo(0,0);choose(n);
  }
  function scale(value:number){
    const el=canvas.current!;
    const x=(el.scrollLeft+el.clientWidth/2)/el.scrollWidth;
    const y=(el.scrollTop+el.clientHeight/2)/el.scrollHeight;
    setZoom(value);
    requestAnimationFrame(()=>el.scrollTo(x*el.scrollWidth-el.clientWidth/2,y*el.scrollHeight-el.clientHeight/2));
  }
  function reveal(){
    if(matchMedia("(max-width:900px)").matches)
      requestAnimationFrame(()=>panel.current?.scrollIntoView({block:"nearest"}));
  }
  function start(x:number,y:number){
    onSelectPin(null);setHidden(false);setDraft({x,y});setError(null);reveal();
  }
  function select(id:string|null){
    if(add.isPending)return;
    setError(null);setDraft(null);setHidden(false);onSelectPin(id);
    if(id)reveal();
  }
  useEffect(()=>{
    if(active && zoom>1)canvas.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest",inline:"nearest"});
  },[active,zoom]);

  return (
    <section className="rv review-board" data-rail={rail} aria-label="Image review"
      onKeyDown={e=>{if(e.key==="Escape" && (draft||active)){e.preventDefault();select(null);}}}>
      <div className="rv-grid">
        {rail && <div className="rv-rail" role="group" aria-label="Slides">
          <h2>Slides <span>{version.slides.length}</span></h2>
          <div className="rv-thumbs">
            {version.slides.map(s=><button key={s.file_id} className="rv-thumb" aria-label={"Slide "+s.slide_no}
              aria-pressed={slide.slide_no===s.slide_no} disabled={add.isPending} onClick={()=>changeSlide(s.slide_no)}>
              {s.mime.startsWith("image/") ?
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url(s.file_id)} alt="" loading="lazy"/>:<span>{s.filename}</span>}
              <span className="rv-count"><MessageSquare size={11}/>{version.pins.filter(p=>p.slide_no===s.slide_no).length}</span>
              <span className="rv-filename">Slide {s.slide_no}</span>
            </button>)}
          </div>
        </div>}
        <div className="rv-work">
          <div className="rv-canvas" ref={canvas}>
            <div className="rv-bed">
              {isImage && !broken ? <div className="rv-image" key={slide.file_id}
                style={{"--ratio":dimensions[slide.file_id]??1,"--zoom":zoom} as CSSProperties}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img className="rv-target" alt={version.caption || "Slide "+slide.slide_no} draggable={false} src={url(slide.file_id)} ref={img}
                  onLoad={e=>{const el=e.currentTarget;setDimensions(prev=>({...prev,[slide.file_id]:el.naturalWidth/el.naturalHeight}));}}
                  onError={()=>setBroken(true)} onClick={place} style={{cursor:open?"crosshair":"default"}}/>
                {!hidden && pins.map(p=><button key={p.id} className="rv-pin" style={position(p)}
                  data-resolved={resolved(p)} aria-pressed={active===p} aria-label={"Pin "+p.number+": "+p.body}
                  title={p.body} onClick={()=>select(active===p?null:p.id)}>{p.number}</button>)}
                {draft && <span style={position(draft)} className="rv-pin rv-new" aria-hidden><Plus size={15}/></span>}
              </div> : <div className="stack">{broken && <span role="alert">Preview unavailable.</span>}
                <a className="btn" href={url(slide.file_id)} target="_blank" rel="noreferrer">Open {slide.filename}</a></div>}
            </div>
          </div>
          {isImage && !broken && <div className="rv-line rv-tools">
            {open ? <button className="rv-place" aria-label="Add comment at position" disabled={add.isPending}
              onClick={()=>start(.5,.5)}><MapPin size={15}/> {draft?"Move pin":"Add pin"}</button> :
              <span>V{version.seq} · View only</span>}
            <button className="rv-icon" title={hidden?"Show pins":"Hide pins"} aria-label={hidden?"Show pins":"Hide pins"} onClick={()=>setHidden(!hidden)}>{hidden?<EyeOff size={17}/>:<Eye size={17}/>}</button>
            <button className="rv-icon" aria-label="Zoom out" disabled={zoom<=1} onClick={()=>scale(zoom-.5)}><Minus size={16}/></button>
            <output>{zoom*100}%</output>
            <button className="rv-icon" aria-label="Zoom in" disabled={zoom>=4} onClick={()=>scale(zoom+.5)}><Plus size={16}/></button>
            <button className="rv-icon" aria-label="Fit image" onClick={()=>scale(1)}><Maximize size={16}/></button>
          </div>}
        </div>
        <div className="rv-panel" ref={panel} role="region" aria-label="Image comments">
          {error && <div role="alert" className="rv-error">{error}</div>}
          {draft && open ? <>
            <div className="rv-line rv-panel-head">
              <button className="rv-icon" aria-label="Cancel pin" onClick={()=>select(null)}><X size={18}/></button>
              <h2>New comment</h2>
            </div>
            {acct.isAgency && !version.published_at && <p className="small muted" style={{margin:"0 14px 8px"}}>This version isn’t released, so only the agency sees this comment.</p>}
            <form className="stack rv-history pin-form cm-form" data-over={over||undefined} {...dropFiles(files,setOver)} onSubmit={e=>{e.preventDefault();if(ready&&!add.isPending)add.mutate();}} aria-label="New pinned comment">
              <CommentField body={body} change={setBody} mentions={mentions} tag={setMentions} people={people} label="Comment" focus optional={files.items.length>0} disabled={add.isPending}/>
              <ComposerTools files={files} disabled={add.isPending} addLink={(label,href)=>setBody(b=>`${b}${b&&!/\s$/.test(b)?" ":""}${linkText(label,href)} `)}/>
              <div className="spread">
                <span className="small muted">Slide {slide.slide_no} · V{version.seq}</span>
                <button className="btn primary" disabled={!ready||add.isPending}>{add.isPending?"Saving…":"Add pin"}</button>
              </div>
              <label className="field"><span className="label">About</span>
                <select className="input" value={category} onChange={e=>setCategory(e.target.value)}>{CATEGORIES.map(([k,l])=><option key={k} value={k}>{l}</option>)}</select>
              </label>
              <div className="grid pin-coordinates">
                {(["x","y"] as const).map(axis=><label className="field" key={axis}><span className="label">{axis==="x"?"Across (%)":"Down (%)"}</span>
                  <input className="input" type="number" min={0} max={100} step="any" value={Math.round(draft[axis]*10000)/100}
                    onChange={e=>setDraft({...draft,[axis]:Math.min(1,Math.max(0,Number(e.target.value)/100))})}/>
                </label>)}
              </div>
              <fieldset><legend className="label">Tag colleagues</legend>
                {people.map(m=><label key={m.id}><input type="checkbox" checked={mentions.includes(m.id)}
                  onChange={e=>setMentions(e.target.checked?[...mentions,m.id]:mentions.filter(x=>x!==m.id))}/> {m.name}</label>)}
              </fieldset>
            </form>
          </> : active ? <>
            <div className="rv-line rv-panel-head">
              <button className="rv-icon" aria-label="Back to comments" onClick={()=>select(null)}><ChevronLeft size={18}/></button>
              <h2>Thread #{active.number}{active.internal && <span className="badge agency" style={{marginLeft:8}}>Agency only</span>}</h2>
              <button className="rv-resolve" disabled={status.isPending} onClick={()=>status.mutate(active)}>{resolved(active)?"Reopen":"Resolve"}</button>
            </div>
            <div className="rv-history pin-discussion">
              <ThreadView key={active.id+"-"+active.status_revision} threadId={active.thread_id} compact/>
            </div>
          </> : <>
            <div className="rv-line rv-panel-head">
              <h2>Comments <span>{pins.length}</span></h2>
              <select aria-label="Filter comments" value={filter} onChange={e=>setFilter(e.target.value)}>
                <option>All</option><option>Open</option><option>Resolved</option><option>Mentions</option>
              </select>
            </div>
            <div className="rv-history">
              {!shown.length && <p className="rv-empty">{pins.length?"No matching comments.":open && isImage?
                "Click the image to pin feedback, or choose Add pin to enter a position.":"No pins on this slide."}</p>}
              {shown.map(p=><button className="rv-entry" key={p.id} onClick={()=>select(p.id)}>
                <span className="rv-line"><span className="rv-avatar" data-user={p.number%4} aria-hidden>{p.author.slice(0,1)}</span>
                  <strong>{p.author}</strong><span className="muted small"><When at={p.created_at} tz={acct.timezone}/></span></span>
                <MessageBody text={p.body} people={members.data?.items ?? []}/>
                <span className="rv-meta"><b>#{p.number}</b><MessageSquare size={13}/>
                  {p.message_count>1?p.message_count-1+(p.message_count===2?" reply":" replies"):"Reply"}
                  <span>{resolved(p)?"Resolved":p.category.replaceAll("_"," ")}</span>
                </span>
              </button>)}
            </div>
          </>}
        </div>
      </div>
    </section>
  );
}

