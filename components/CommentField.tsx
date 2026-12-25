"use client";
// Adapted from Marketerp/files/app/review/conversation.tsx. IDs come from account membership.
import { useRef, useState } from "react";
import { richText, safeHref } from "@/lib/shared/rich-text";

type Member = {id:string; name:string};
export function CommentField({body,change,people,mentions,tag,label,focus,disabled,optional}:{
  body:string; change:(value:string)=>void; people:Member[]; mentions:string[]; tag:(ids:string[])=>void;
  label:string; focus?:boolean; disabled?:boolean; optional?:boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(-1);
  const [index,setIndex] = useState(0);
  const match = cursor<0 ? null : body.slice(0,cursor).match(/(?:^|\s)@([^@\n]{0,48})$/);
  const options = match ? people.filter(p=>p.name.toLowerCase().startsWith(match[1].toLowerCase())).slice(0,5) : [];
  function pick(person:Member) {
    if (!match) return;
    const start = cursor - match[1].length;
    const next = body.slice(0,start)+person.name+" "+body.slice(cursor);
    if (next.length>5000) return;
    change(next);
    tag([...new Set([...mentions,person.id])]);
    setCursor(-1);
    const end = start+person.name.length+1;
    requestAnimationFrame(()=>{field.current?.focus(); field.current?.setSelectionRange(end,end);});
  }
  return <div className="comment-field">
    <textarea ref={field} className="input" autoFocus={focus} required={!optional} disabled={disabled}
      aria-label={label} placeholder={label==="Comment"?"Leave feedback or @mention someone…":"Write a message or @mention someone…"}
      value={body} maxLength={5000} onSelect={e=>{setCursor(e.currentTarget.selectionStart);setIndex(0);}}
      onChange={e=>{
        const text=e.target.value;
        change(text);
        tag(mentions.filter(id=>{
          const name=people.find(p=>p.id===id)?.name;
          return !name || !body.includes("@"+name) || text.includes("@"+name);
        }));
        setCursor(e.target.selectionStart);setIndex(0);
      }}
      onPaste={e=>{
        // An address pasted over selected words turns them into a link.
        const el=e.currentTarget, words=body.slice(el.selectionStart,el.selectionEnd), raw=e.clipboardData.getData("text/plain").trim(), href=/\s/.test(raw)?null:safeHref(raw);
        if(!words.trim() || /[[\]\n]/.test(words) || !href)return;
        e.preventDefault();
        change(body.slice(0,el.selectionStart)+linkText(words,href)+body.slice(el.selectionEnd));
      }}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(options.length && ["ArrowUp","ArrowDown","Enter","Escape"].includes(e.key)){
          e.preventDefault();e.stopPropagation();
          if(e.key==="Escape")setCursor(-1);
          else if(e.key==="Enter")pick(options[index] || options[0]);
          else setIndex((index+(e.key==="ArrowDown"?1:-1)+options.length)%options.length);
        }else if(e.key==="Enter" && (e.ctrlKey||e.metaKey)){e.preventDefault();e.currentTarget.form?.requestSubmit();}
      }}
    />
    {options.length>0 && <div className="mention-picker">
      {options.map((person,i)=><button type="button" key={person.id} data-active={index===i}
        onMouseDown={e=>e.preventDefault()} onClick={()=>pick(person)}>@{person.name}</button>)}
    </div>}
  </div>;
}

export function MessageBody({text,people}: {text:string; people:Member[]}) {
  return <span className="comment-text">{richText(text,people.map(p=>p.name)).map((s,i)=>s.kind==="mention"?<mark key={i}>{s.text}</mark>:s.kind==="link"?<TextLink key={i} text={s.text} href={s.href}/>:s.text)}</span>;
}

/** `[words](address)`, or the bare address when there are no words. */
export const linkText = (words:string, href:string) => {
  const safe = href.replaceAll("(","%28").replaceAll(")","%29");
  return words ? `[${words.replace(/[[\]\n]/g," ")}](${safe})` : safe;
};

function TextLink({text,href}:{text:string; href:string}) {
  // Pages of this portal open here; anything else opens beside it.
  const home = typeof window!=="undefined" && href.startsWith(window.location.origin+"/") ? href.slice(window.location.origin.length) : href.startsWith("/") ? href : null;
  const shown = text!==href ? text : home ? (/[?&]m=/.test(home) ? "Link to a message" : home) : text.replace(/^https?:\/\/(www\.)?/,"").replace(/\/$/,"");
  return <a href={home ?? href} title={home ? undefined : href} {...(home ? {} : {target:"_blank",rel:"noopener noreferrer"})}>{shown.length>70 ? shown.slice(0,69)+"…" : shown}</a>;
}
